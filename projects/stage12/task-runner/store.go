package main

import (
	"context"
	"errors"
	"log/slog"
	"maps"
	"os"
	"sync"
	"time"
)

const (
	maxAttempts       = 3
	maxExecutions     = 8
	workerLimit       = 2
	leaseGrace        = 2 * time.Second
	schedulerInterval = 75 * time.Millisecond
)

var (
	errNotFound       = errors.New("任务不存在")
	errKeyConflict    = errors.New("幂等键已用于不同参数")
	errStateConflict  = errors.New("当前任务状态或执行编号不允许此操作")
	errDispatchClosed = errors.New("此工单派发已取消或执行记录已清理")
	errQueueFull      = errors.New("待处理任务已达上限")
	errHistoryFull    = errors.New("任务库已达记录上限")
	errExecutionLimit = errors.New("此任务已达执行次数上限")
)

type jobKey struct {
	Owner scope  `json:"owner"`
	RunID string `json:"runId"`
}

type store struct {
	mu   sync.Mutex
	path string
	lock *os.File
	storedJobs
	active  map[string]context.CancelFunc
	now     func() time.Time
	closed  bool
	pending []logLine
}

func openStore(path string) (*store, error) {
	lock, err := lockSnapshot(path)
	if err != nil {
		return nil, err
	}
	state, err := readSnapshot(path)
	if err != nil {
		_ = lock.Close()
		return nil, err
	}
	s := &store{
		path: path, lock: lock, storedJobs: state, active: make(map[string]context.CancelFunc),
		now: func() time.Time { return time.Now().UTC() },
	}
	if err := s.recoverLeases(s.now(), true); err != nil {
		_ = lock.Close()
		return nil, err
	}
	return s, nil
}

func (s *store) close() error {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.closed = true
	return s.lock.Close()
}

// commit 在副本上修改并写入快照，写入成功后才替换内存里的状态。
func (s *store) commit(change func(*storedJobs) error) error {
	if s.closed {
		return os.ErrClosed
	}
	next := s.storedJobs.clone()
	next.dropExpiredDispatches(s.now())
	if err := change(&next); err != nil {
		return err
	}
	if err := writeSnapshot(s.path, next); err != nil {
		return err
	}
	s.storedJobs = next
	return nil
}

func (s *store) save(key jobKey, next *record) error {
	written := 0
	if previous := s.records[key]; previous != nil {
		written = len(previous.Job.Events)
	}
	if err := s.commit(func(state *storedJobs) error {
		state.records[key] = next
		return nil
	}); err != nil {
		return err
	}
	s.logEvents(next.Job.Events[written:])
	return nil
}

func (s *store) get(owner scope, runID string) (job, error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	r := s.records[jobKey{owner, runID}]
	if r == nil {
		return job{}, errNotFound
	}
	return r.Job, nil
}

func (s *store) create(owner scope, runID string, request plan) (job, bool, error) {
	s.mu.Lock()
	defer s.unlock()

	key := jobKey{owner, runID}
	if s.dispatchClosed(key) {
		return job{}, false, errDispatchClosed
	}
	if existing := s.records[key]; existing != nil {
		if existing.Plan != request {
			return job{}, false, errKeyConflict
		}
		return existing.Job, false, nil
	}
	if err := s.checkQueue(owner); err != nil {
		return job{}, false, err
	}
	id, err := newID("job_")
	if err != nil {
		return job{}, false, err
	}
	execID, err := newID("exec_")
	if err != nil {
		return job{}, false, err
	}
	now := s.now()
	next := &record{
		Scope: owner, Plan: request,
		Job: job{ID: id, RunID: runID, WorkspaceID: owner.WorkspaceID, TraceID: request.TraceID, CreatedAt: now},
	}
	next.newExecution(execID, now, "任务已排队")
	if err := s.commit(func(state *storedJobs) error {
		if err := state.makeRoom(owner.TenantID, now); err != nil {
			return err
		}
		next.TicketNumber = state.nextTicketNumber(owner.TenantID)
		state.records[key] = next
		return nil
	}); err != nil {
		return job{}, false, err
	}
	s.logEvents(next.Job.Events)
	return next.Job, true, nil
}

func (s *store) cancel(owner scope, runID string, cancelDispatch bool) (job, error) {
	s.mu.Lock()
	defer s.unlock()

	key := jobKey{owner, runID}
	r := s.records[key]
	if r == nil {
		if !cancelDispatch {
			return job{}, errNotFound
		}
		if s.dispatchClosed(key) {
			return job{}, nil
		}
		// 和创建使用同一把锁，阻止仍在传输中的原请求随后入队。
		return job{}, s.commit(func(state *storedJobs) error {
			state.cancelledDispatches[key] = s.now()
			return nil
		})
	}
	switch r.Job.Status {
	case statusCancelled:
		return r.Job, nil
	case statusQueued, statusRunning, statusRetryWait:
	default:
		return job{}, errStateConflict
	}
	now := s.now()
	next := r.copy()
	var number *int
	if r.Job.Status == statusRunning {
		number = next.finishAttempt(now, Outcome{Status: attemptCancelled, Message: "当前尝试已取消"})
	}
	next.transition(now, statusCancelled, "任务已取消", number)
	if err := s.save(key, next); err != nil {
		return job{}, err
	}
	if r.Lease != nil {
		s.cancelActive(r.Lease.ID)
	}
	return next.Job, nil
}

func (s *store) retry(owner scope, runID, executionID, idempotencyKey string) (job, error) {
	s.mu.Lock()
	defer s.unlock()

	key := jobKey{owner, runID}
	r := s.records[key]
	if r == nil {
		return job{}, errNotFound
	}
	if previous, found := r.RetryKeys[idempotencyKey]; found {
		if previous != executionID {
			return job{}, errKeyConflict
		}
		return r.Job, nil
	}
	if r.Job.Status != statusDeadLetter || r.currentExecution().ID != executionID {
		return job{}, errStateConflict
	}
	if len(r.Job.Executions) >= maxExecutions {
		return job{}, errExecutionLimit
	}
	if err := s.checkQueue(owner); err != nil {
		return job{}, err
	}
	id, err := newID("exec_")
	if err != nil {
		return job{}, err
	}
	next := r.copy()
	next.RetryKeys = maps.Clone(r.RetryKeys)
	if next.RetryKeys == nil {
		next.RetryKeys = make(map[string]string)
	}
	next.RetryKeys[idempotencyKey] = executionID
	next.newExecution(id, s.now(), "手动重新执行已排队")
	if err := s.save(key, next); err != nil {
		return job{}, err
	}
	return next.Job, nil
}

type claim struct {
	key  jobKey
	work Work
	ctx  context.Context
}

func (s *store) claim(ctx context.Context) (*claim, error) {
	s.mu.Lock()
	defer s.unlock()

	if ctx.Err() != nil {
		return nil, nil
	}
	now := s.now()
	selectedKey, selected := s.nextReady(now)
	if selected == nil {
		return nil, nil
	}
	id, err := newID("lease_")
	if err != nil {
		return nil, err
	}
	next := selected.copy()
	exec := next.currentExecution()
	number := len(exec.Attempts) + 1
	work := Work{
		JobID: next.Job.ID, ExecutionID: exec.ID, LeaseID: id, RunID: next.Job.RunID, TraceID: next.Job.TraceID,
		Title: next.Plan.Title, Description: next.Plan.Description, Scenario: next.Plan.Scenario,
		Attempt: number, Execution: len(next.Job.Executions),
	}
	work.LeaseUntil = now.Add(AttemptTimeout(work) + leaseGrace)
	next.Lease = &lease{ID: id, Until: work.LeaseUntil}
	const message = "执行器已领取任务"
	exec.Attempts = append(exec.Attempts, attempt{
		Number: number, Status: attemptRunning, StartedAt: now, Message: message,
	})
	next.transition(now, statusRunning, message, &number)
	if err := s.save(selectedKey, next); err != nil {
		return nil, err
	}
	workCtx, cancel := context.WithCancel(ctx)
	s.active[id] = cancel
	return &claim{selectedKey, work, workCtx}, nil
}

func (s *store) finish(c *claim, result Outcome) error {
	s.mu.Lock()
	defer s.unlock()
	defer s.cancelActive(c.work.LeaseID)

	now := s.now()
	r := s.leased(c, now)
	if r == nil {
		return nil
	}

	next := r.copy()
	if result.Status == attemptSucceeded {
		next.Ticket = &ticket{
			ID: "ticket_" + next.Job.ID, Number: next.TicketNumber, Title: next.Plan.Title,
			Description: next.Plan.Description, CreatedAt: now,
		}
		next.Job.TicketID = &next.TicketNumber
		number := next.finishAttempt(now, result)
		next.transition(now, statusSucceeded, result.Message, number)
	} else {
		next.finishFailure(now, result)
	}
	return s.save(c.key, next)
}

// release 把停机打断的尝试放回队列。尝试记录保留，但不计入失败上限。
func (s *store) release(c *claim) error {
	s.mu.Lock()
	defer s.unlock()
	defer s.cancelActive(c.work.LeaseID)

	now := s.now()
	r := s.leased(c, now)
	if r == nil {
		return nil
	}
	next := r.copy()
	number := next.finishAttempt(now, Outcome{Status: attemptCancelled, Message: "执行器停机，本次尝试已归还"})
	next.Released++
	next.ReadyAt = now
	next.transition(now, statusQueued, "执行器停机，任务已放回队列", number)
	return s.save(c.key, next)
}

// leased 返回 c 仍然有效持有的任务，租约已过期或已换手时返回 nil。
func (s *store) leased(c *claim, now time.Time) *record {
	r := s.records[c.key]
	if r == nil || r.Job.Status != statusRunning || r.Lease == nil || r.Lease.ID != c.work.LeaseID ||
		!now.Before(r.Lease.Until) {
		return nil
	}
	return r
}

func (s *store) cancelActive(id string) {
	if cancel := s.active[id]; cancel != nil {
		cancel()
		delete(s.active, id)
	}
}

func (r *record) finishAttempt(now time.Time, result Outcome) *int {
	exec := r.currentExecution()
	a := &exec.Attempts[len(exec.Attempts)-1]
	a.Status, a.FinishedAt, a.Message = result.Status, &now, result.Message
	r.Lease = nil
	number := a.Number
	return &number
}

func (r *record) finishFailure(now time.Time, result Outcome) {
	number := r.finishAttempt(now, result)
	failures := *number - r.Released
	if failures >= maxAttempts {
		r.transition(now, statusDeadLetter, result.Message+"，已进入死信", number)
		return
	}
	r.ReadyAt = now.Add(RetryBackoff(failures))
	r.transition(now, statusRetryWait, result.Message+"，等待自动重试", number)
}

func (s *store) recoverLeases(now time.Time, restarted bool) error {
	s.mu.Lock()
	defer s.unlock()

	result := Outcome{Status: attemptTimedOut, Message: "执行租约已过期"}
	if restarted {
		result = Outcome{Status: attemptFailed, Message: "执行器重启，当前尝试中断"}
	}
	for key, r := range s.records {
		if r.Lease == nil || (!restarted && now.Before(r.Lease.Until)) {
			continue
		}
		next := r.copy()
		next.finishFailure(now, result)
		if err := s.save(key, next); err != nil {
			return err
		}
		s.cancelActive(r.Lease.ID)
	}
	return nil
}

func runWorkers(ctx context.Context, s *store, worker Worker, limit int) {
	if limit < 1 {
		return
	}
	slots := make(chan struct{}, limit)
	var active sync.WaitGroup
	defer active.Wait()

	ticker := time.NewTicker(schedulerInterval)
	defer ticker.Stop()

	reported := false
	for ctx.Err() == nil {
		err := s.recoverLeases(s.now(), false)
		for err == nil && len(slots) < limit {
			var claimed *claim
			claimed, err = s.claim(ctx)
			if claimed == nil {
				break
			}
			slots <- struct{}{}
			active.Add(1)
			go func(c *claim) {
				defer active.Done()
				defer func() { <-slots }()
				result := executeAttempt(c.ctx, worker, c.work)
				var err error
				if ctx.Err() != nil && result.Status == attemptCancelled {
					err = s.release(c)
				} else {
					err = s.finish(c, result)
				}
				if err != nil {
					slog.Error("无法保存任务结果", append(c.work.logAttrs(), "reason", err.Error())...)
				}
			}(claimed)
		}
		if err != nil && !reported {
			slog.Error("任务调度暂不可用", "reason", err.Error())
		}
		reported = err != nil

		select {
		case <-ctx.Done():
		case <-ticker.C:
		}
	}
}
