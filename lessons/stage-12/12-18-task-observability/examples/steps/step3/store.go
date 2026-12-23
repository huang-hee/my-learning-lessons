package tasklog

import (
	"errors"
	"fmt"
	"sync"
	"time"
)

var (
	ErrNotFound = errors.New("未找到任务")
	ErrConflict = errors.New("任务状态或派发参数冲突")
)

type Scope struct {
	TenantID    string `json:"tenantId"`
	SubjectID   string `json:"subjectId"`
	WorkspaceID string `json:"workspaceId"`
}

type Plan struct {
	RunID       string `json:"runId"`
	TraceID     string `json:"traceId"`
	Title       string `json:"title"`
	Description string `json:"description"`
	Scenario    string `json:"scenario"`
}

type Job struct {
	RunID       string `json:"runId"`
	WorkspaceID string `json:"workspaceId"`
	JobID       string `json:"jobId"`
	ExecutionID string `json:"executionId"`
	TraceID     string `json:"traceId"`
	Status      string `json:"status"`
	TicketID    string `json:"ticketId"`
}

type Event struct {
	Seq         int       `json:"seq"`
	OccurredAt  time.Time `json:"occurredAt"`
	RunID       string    `json:"runId"`
	JobID       string    `json:"jobId"`
	ExecutionID string    `json:"executionId"`
	TraceID     string    `json:"traceId"`
	Attempt     *int      `json:"attempt"`
	Status      string    `json:"status"`
	Message     string    `json:"message"`
}

type jobKey struct {
	scope Scope
	runID string
}

type entry struct {
	plan    Plan
	job     Job
	attempt int // 最近一次开始的尝试
	events  []Event
}

type Store struct {
	mu   sync.Mutex
	jobs map[jobKey]*entry
	now  func() time.Time
}

func NewStore(now func() time.Time) *Store {
	return &Store{jobs: make(map[jobKey]*entry), now: now}
}

// #region 建单
func (s *Store) Create(scope Scope, plan Plan) (Job, bool, error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	key := jobKey{scope: scope, runID: plan.RunID}
	if current, ok := s.jobs[key]; ok {
		if current.plan != plan {
			return Job{}, false, ErrConflict
		}
		return current.job, false, nil
	}

	number := len(s.jobs) + 1
	job := Job{
		RunID:       plan.RunID,
		WorkspaceID: scope.WorkspaceID,
		TraceID:     plan.TraceID,
		JobID:       fmt.Sprintf("job-%d", number),
		ExecutionID: fmt.Sprintf("exec-%d", number),
		Status:      "queued",
	}
	current := &entry{plan: plan, job: job}
	s.appendEvent(current, nil, "任务已入队")
	s.jobs[key] = current
	return job, true, nil
}

// #endregion 建单

// #region 查建单结果
func (s *Store) Lookup(scope Scope, runID string) (Job, error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	current, ok := s.jobs[jobKey{scope: scope, runID: runID}]
	if !ok {
		return Job{}, ErrNotFound
	}
	return current.job, nil
}

// #endregion 查建单结果

// #region 记录进度
func (s *Store) Record(scope Scope, runID, executionID string, attempt int, status, message, ticketID string) error {
	s.mu.Lock()
	defer s.mu.Unlock()

	current, ok := s.jobs[jobKey{scope: scope, runID: runID}]
	if !ok {
		return ErrNotFound
	}
	if current.job.ExecutionID != executionID || current.job.Status == "succeeded" {
		return ErrConflict
	}
	switch status {
	case "running":
		// 新尝试的编号只能比上一次大。
		if attempt <= current.attempt {
			return ErrConflict
		}
		current.attempt = attempt
	case "retry_wait", "succeeded":
		// 只收当前尝试在执行中交回的结果，旧尝试迟到的结果丢弃。
		if current.job.Status != "running" || attempt != current.attempt {
			return ErrConflict
		}
		if status == "succeeded" {
			if ticketID == "" {
				return ErrConflict
			}
			current.job.TicketID = ticketID
		}
	default:
		return ErrConflict
	}
	current.job.Status = status
	s.appendEvent(current, &attempt, message)
	return nil
}

// #endregion 记录进度

// #region 追加事件
// appendEvent 由持有 s.mu 的写入方调用。
func (s *Store) appendEvent(current *entry, attempt *int, message string) {
	job := current.job
	current.events = append(current.events, Event{
		Seq:         len(current.events) + 1,
		OccurredAt:  s.now().UTC(),
		RunID:       job.RunID,
		JobID:       job.JobID,
		ExecutionID: job.ExecutionID,
		TraceID:     job.TraceID,
		Attempt:     attempt,
		Status:      job.Status,
		Message:     message,
	})
}

// #endregion 追加事件

// #region 读取事件
func (s *Store) Events(scope Scope, runID string, after int) ([]Event, error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	current, ok := s.jobs[jobKey{scope: scope, runID: runID}]
	if !ok {
		return nil, ErrNotFound
	}

	out := make([]Event, 0)
	for _, event := range current.events {
		if event.Seq <= after {
			continue
		}
		if event.Attempt != nil {
			attempt := *event.Attempt
			event.Attempt = &attempt
		}
		out = append(out, event)
	}
	return out, nil
}

// #endregion 读取事件
