package runner

import (
	"context"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"slices"
	"sync"
	"time"
)

var errTODO = errors.New("还没有实现")

// region runner

// Runner 接收任务，最多同时执行 Workers 个。方法可以被多个 goroutine 同时调用。
type Runner struct {
	config Config
	worker Worker
	log    *eventLog
	ctx    context.Context // 所有尝试的父 context，强制关闭时取消
	stop   context.CancelFunc
	active sync.WaitGroup // 正在执行的 goroutine

	mu         sync.Mutex // 保护下面的字段和每个 record
	records    map[string]*record
	lastID     int       // 最后一个任务的编号
	queue      []*record // 等名额的任务，先进先出
	running    int       // 被占用的名额
	unfinished int       // 还没到终态的任务
	closing    bool
}

// New 检查配置并创建执行器。
func New(config Config, worker Worker) (*Runner, error) {
	switch {
	case config.Workers < 1:
		return nil, fmt.Errorf("%w：Workers 至少是 1，得到 %d", ErrConfig, config.Workers)
	case config.QueueLimit < 1:
		return nil, fmt.Errorf("%w：QueueLimit 至少是 1，得到 %d", ErrConfig, config.QueueLimit)
	case config.MaxAttempts < 1:
		return nil, fmt.Errorf("%w：MaxAttempts 至少是 1，得到 %d", ErrConfig, config.MaxAttempts)
	case config.AttemptTimeout <= 0:
		return nil, fmt.Errorf("%w：AttemptTimeout 要大于 0，得到 %v", ErrConfig, config.AttemptTimeout)
	case worker == nil:
		return nil, fmt.Errorf("%w：缺少 worker", ErrConfig)
	}
	if config.Backoff == nil {
		config.Backoff = RetryBackoff
	}
	ctx, stop := context.WithCancel(context.Background())
	return &Runner{
		config: config, worker: worker, log: newEventLog(config.Logger),
		ctx: ctx, stop: stop, records: map[string]*record{},
	}, nil
}

// endregion runner

// region submit

// Submit 收下一个任务，马上返回，不等它执行。
func (r *Runner) Submit(plan Plan) (Job, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	if r.closing {
		return Job{}, ErrClosed
	}
	if r.unfinished >= r.config.QueueLimit {
		return Job{}, ErrQueueFull
	}
	r.lastID++
	id := fmt.Sprintf("job-%d", r.lastID)
	rec := &record{job: Job{ID: id, Title: plan.Title, Scenario: plan.Scenario, RequestID: plan.RequestID}}
	r.records[id] = rec
	r.unfinished++
	r.enqueue(rec, "任务已排队")
	return rec.snapshot(), nil
}

// Get 返回任务现在的快照。
func (r *Runner) Get(id string) (Job, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	rec, ok := r.records[id]
	if !ok {
		return Job{}, fmt.Errorf("%w：%q", ErrNotFound, id)
	}
	return rec.snapshot(), nil
}

// endregion submit

// region dispatch

// enqueue、dispatch、settle 和 end 都只能在持有锁时调用。
func (r *Runner) enqueue(rec *record, message string) {
	rec.transition(r.log, StatusQueued, message)
	r.queue = append(r.queue, rec)
	r.dispatch()
}

// dispatch 有空名额、有人排队，就启动一个。判断和启动在同一把锁里，名额不会超发。
func (r *Runner) dispatch() {
	for r.running < r.config.Workers && len(r.queue) > 0 {
		rec := r.queue[0]
		r.queue = r.queue[1:]
		r.running++
		rec.job.Attempt++
		rec.transition(r.log, StatusRunning, fmt.Sprintf("开始第 %d 次尝试", rec.job.Attempt))

		ctx, cancel := context.WithCancel(r.ctx)
		rec.cancel = cancel
		work := Work{JobID: rec.job.ID, Title: rec.job.Title, Scenario: rec.job.Scenario, Attempt: rec.job.Attempt}
		r.active.Add(1)
		go func() {
			defer r.active.Done()
			defer cancel() // 不调用的话，父 ctx 会一直记着这个 ctx
			r.finish(rec, executeAttempt(ctx, r.config.AttemptTimeout, r.worker, work))
		}()
	}
}

// finish 在 worker 返回后调用：先处理结果，再把名额让给下一个。
func (r *Runner) finish(rec *record, outcome Outcome) {
	r.mu.Lock()
	defer r.mu.Unlock()
	if outcome.Cause != nil { // 只进日志，放进 Message 就会发给调用方
		r.log.add(time.Now(), slog.LevelError, "这次尝试出错了",
			slog.String("job_id", rec.job.ID), slog.String("request_id", rec.job.RequestID),
			slog.Int("attempt", rec.job.Attempt), slog.Any("error", outcome.Cause))
	}
	r.running--
	if rec.job.Status == StatusRunning { // 执行期间被取消的任务已经有终态，结果丢弃
		r.settle(rec, outcome)
	}
	r.dispatch()
}

// endregion dispatch

// region settle

// settle 按一次尝试的结果决定任务的下一个状态。
func (r *Runner) settle(rec *record, outcome Outcome) {
	switch {
	case outcome.Status == AttemptSucceeded:
		r.end(rec, StatusSucceeded, outcome.Message)
	case outcome.Status == AttemptCancelled: // 到了关闭的期限，不是它自己失败，不看还剩几次
		r.end(rec, StatusCancelled, outcome.Message)
	case rec.job.Attempt >= r.config.MaxAttempts:
		r.end(rec, StatusDeadLetter, fmt.Sprintf("%s，已经尝试 %d 次", outcome.Message, rec.job.Attempt))
	case r.closing:
		r.end(rec, StatusCancelled, outcome.Message+"，服务正在关闭，不再重试")
	default:
		wait := r.config.Backoff(rec.job.Attempt)
		rec.transition(r.log, StatusRetryWait, fmt.Sprintf("%s，%v 后重试", outcome.Message, wait))
		rec.timer = time.AfterFunc(wait, func() { r.requeue(rec) })
	}
}

// requeue 在等待结束后把任务放回队尾。等待期间可能已经被取消，所以要再看一眼状态。
func (r *Runner) requeue(rec *record) {
	r.mu.Lock()
	defer r.mu.Unlock()
	if rec.job.Status == StatusRetryWait {
		r.enqueue(rec, "等待结束，重新排队")
	}
}

// end 把任务送到终态。
func (r *Runner) end(rec *record, status JobStatus, message string) {
	rec.transition(r.log, status, message)
	r.unfinished--
}

// endregion settle

// region cancel

// Cancel 取消一个没有结束的任务。它返回之后，这个任务不会再启动新的尝试。
func (r *Runner) Cancel(id string) (Job, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	rec, ok := r.records[id]
	switch {
	case !ok:
		return Job{}, fmt.Errorf("%w：%q", ErrNotFound, id)
	case rec.job.Status == StatusCancelled:
		return rec.snapshot(), nil // 重复取消，结果一样
	case rec.job.Status.Finished():
		return Job{}, fmt.Errorf("%w：%s 是 %s", ErrFinished, id, rec.job.Status)
	}
	r.abandon(rec, "任务已取消")
	return rec.snapshot(), nil
}

// abandon 按任务现在所处的状态收拾干净，再送到 cancelled。只能在持有锁时调用。
func (r *Runner) abandon(rec *record, message string) {
	switch rec.job.Status {
	case StatusQueued:
		r.queue = slices.DeleteFunc(r.queue, func(waiting *record) bool { return waiting == rec })
	case StatusRetryWait:
		rec.timer.Stop()
	case StatusRunning:
		rec.cancel() // 名额要等 worker 返回才空出来
	}
	r.end(rec, StatusCancelled, message)
}

// endregion cancel

// region shutdown

// Shutdown 停止接收，放弃还没开始的任务，等执行中的做完，再等日志写完。
// ctx 先结束时，取消执行中的任务，等它们返回，再返回 ctx 的错误。
func (r *Runner) Shutdown(ctx context.Context) error {
	r.mu.Lock()
	r.closing = true
	for _, rec := range r.records {
		if rec.job.Status == StatusQueued || rec.job.Status == StatusRetryWait {
			r.abandon(rec, "服务正在关闭，任务没有执行")
		}
	}
	r.mu.Unlock()
	defer r.log.flush(time.Second) // 日志写不出去也不能一直等
	defer r.stop()

	done := make(chan struct{})
	go func() {
		r.active.Wait()
		close(done)
	}()
	select {
	case <-done:
		return nil
	case <-ctx.Done():
		r.stop()
		<-done
		return fmt.Errorf("到了期限，执行中的任务已取消：%w", ctx.Err())
	}
}

// endregion shutdown

// region events

// NextEvents 返回序号大于 after 的事件。还没有就一直等，直到有新事件或 ctx 结束。
// 任务已经结束、也没有更多事件时，返回 io.EOF。
func (r *Runner) NextEvents(ctx context.Context, id string, after int) ([]Event, error) {
	for {
		events, changed, err := r.eventsAfter(id, after)
		if err != nil || len(events) > 0 {
			return events, err
		}
		select {
		case <-changed:
		case <-ctx.Done():
			return nil, ctx.Err()
		}
	}
}

func (r *Runner) eventsAfter(id string, after int) ([]Event, <-chan struct{}, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	rec, ok := r.records[id]
	if !ok {
		return nil, nil, fmt.Errorf("%w：%q", ErrNotFound, id)
	}
	events := rec.job.Events
	after = min(max(after, 0), len(events))
	if after == len(events) && rec.job.Status.Finished() {
		return nil, nil, io.EOF
	}
	return slices.Clone(events[after:]), rec.changed, nil
}

// endregion events
