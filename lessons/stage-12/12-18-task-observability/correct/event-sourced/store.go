package tasklog

import (
	"errors"
	"slices"
	"strconv"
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

// Store 只保存计划和事件，任务的当前状态每次从事件算出来。
type Store struct {
	mu   sync.RWMutex
	runs map[jobKey]*history
	now  func() time.Time
}

type history struct {
	plan    Plan
	created Job
	tickets map[int]string // 事件序号对应的工单编号
	events  []Event
}

func NewStore(now func() time.Time) *Store {
	return &Store{runs: map[jobKey]*history{}, now: now}
}

func (h *history) job() Job {
	job := h.created
	last := h.events[len(h.events)-1]
	job.Status, job.TicketID = last.Status, h.tickets[last.Seq]
	return job
}

func (h *history) attempt() int {
	for _, event := range slices.Backward(h.events) {
		if event.Attempt != nil {
			return *event.Attempt
		}
	}
	return 0
}

func (h *history) add(at time.Time, attempt int, status, message string) {
	event := Event{
		Seq: len(h.events) + 1, OccurredAt: at.UTC(), RunID: h.created.RunID, JobID: h.created.JobID,
		ExecutionID: h.created.ExecutionID, TraceID: h.created.TraceID, Status: status, Message: message,
	}
	if attempt > 0 {
		event.Attempt = &attempt
	}
	h.events = append(h.events, event)
}

func (s *Store) Create(scope Scope, plan Plan) (Job, bool, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	key := jobKey{scope, plan.RunID}
	if h := s.runs[key]; h != nil {
		if h.plan == plan {
			return h.job(), false, nil
		}
		return Job{}, false, ErrConflict
	}
	number := strconv.Itoa(1000 + len(s.runs))
	h := &history{plan: plan, tickets: map[int]string{}, created: Job{
		RunID: plan.RunID, TraceID: plan.TraceID, WorkspaceID: scope.WorkspaceID,
		JobID: "job_" + number, ExecutionID: "execution_" + number,
	}}
	h.add(s.now(), 0, "queued", "已接收")
	s.runs[key] = h
	return h.job(), true, nil
}

func (s *Store) Lookup(scope Scope, runID string) (Job, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	if h := s.runs[jobKey{scope, runID}]; h != nil {
		return h.job(), nil
	}
	return Job{}, ErrNotFound
}

// allowed 列出每个状态之后能到哪里，终态没有下一步。
var allowed = map[string][]string{
	"queued":     {"running", "cancelled"},
	"running":    {"running", "retry_wait", "succeeded", "dead_letter", "cancelled"},
	"retry_wait": {"running", "cancelled"},
}

func (s *Store) Record(scope Scope, runID, executionID string, attempt int, status, message, ticketID string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	h := s.runs[jobKey{scope, runID}]
	if h == nil {
		return ErrNotFound
	}
	current := h.attempt()
	switch {
	case executionID != h.created.ExecutionID, !slices.Contains(allowed[h.job().Status], status):
		return ErrConflict
	case status == "running" && attempt <= current, status != "running" && attempt != current:
		return ErrConflict
	case status == "succeeded" && ticketID == "":
		return ErrConflict
	}
	h.add(s.now(), attempt, status, message)
	if status == "succeeded" {
		h.tickets[len(h.events)] = ticketID
	}
	return nil
}

func (s *Store) Events(scope Scope, runID string, after int) ([]Event, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	h := s.runs[jobKey{scope, runID}]
	if h == nil {
		return nil, ErrNotFound
	}
	out := slices.Clone(h.events[min(max(after, 0), len(h.events)):])
	for i, event := range out {
		if event.Attempt != nil {
			number := *event.Attempt
			out[i].Attempt = &number
		}
	}
	return out, nil
}
