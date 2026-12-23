package tasklog

import (
	"errors"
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
	return Job{Status: "pending"}, false, nil
}

// #endregion 建单

// #region 查建单结果
func (s *Store) Lookup(scope Scope, runID string) (Job, error) {
	return Job{}, ErrNotFound
}

// #endregion 查建单结果

// #region 记录进度
func (s *Store) Record(scope Scope, runID, executionID string, attempt int, status, message, ticketID string) error {
	return ErrNotFound
}

// #endregion 记录进度

// #region 读取事件
func (s *Store) Events(scope Scope, runID string, after int) ([]Event, error) {
	return []Event{}, nil
}

// #endregion 读取事件
