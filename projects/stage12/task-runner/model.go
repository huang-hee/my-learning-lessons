package main

import (
	"crypto/rand"
	"encoding/hex"
	"slices"
	"time"
)

type Scenario string

const (
	scenarioNormal      Scenario = "normal"
	scenarioTimeoutOnce Scenario = "timeout_once"
	scenarioAlwaysFail  Scenario = "always_fail"
	scenarioSlow        Scenario = "slow"
)

type JobStatus string

const (
	statusQueued     JobStatus = "queued"
	statusRunning    JobStatus = "running"
	statusRetryWait  JobStatus = "retry_wait"
	statusSucceeded  JobStatus = "succeeded"
	statusCancelled  JobStatus = "cancelled"
	statusDeadLetter JobStatus = "dead_letter"
)

type AttemptStatus string

const (
	attemptRunning   AttemptStatus = "running"
	attemptSucceeded AttemptStatus = "succeeded"
	attemptFailed    AttemptStatus = "failed"
	attemptTimedOut  AttemptStatus = "timed_out"
	attemptCancelled AttemptStatus = "cancelled"
)

type Work struct {
	JobID, ExecutionID, LeaseID, RunID, TraceID, Title, Description string
	Scenario                                                        Scenario
	Attempt, Execution                                              int
	LeaseUntil                                                      time.Time
}

type Outcome struct {
	Status  AttemptStatus
	Message string
}

type scope struct {
	TenantID    string `json:"tenantId"`
	SubjectID   string `json:"subjectId"`
	WorkspaceID string `json:"workspaceId"`
}

type plan struct {
	TraceID     string   `json:"traceId"`
	Title       string   `json:"title"`
	Description string   `json:"description"`
	Scenario    Scenario `json:"scenario"`
}

type job struct {
	RunID       string      `json:"runId"`
	WorkspaceID string      `json:"workspaceId"`
	TraceID     string      `json:"traceId"`
	ID          string      `json:"jobId"`
	Status      JobStatus   `json:"status"`
	CreatedAt   time.Time   `json:"createdAt"`
	UpdatedAt   time.Time   `json:"updatedAt"`
	Executions  []execution `json:"executions"`
	TicketID    *string     `json:"ticketId"`
	Message     string      `json:"message"`
	Events      []event     `json:"events"`
}

type execution struct {
	ID        string    `json:"executionId"`
	Status    JobStatus `json:"status"`
	CreatedAt time.Time `json:"createdAt"`
	Attempts  []attempt `json:"attempts"`
}

type attempt struct {
	Number     int           `json:"attempt"`
	Status     AttemptStatus `json:"status"`
	StartedAt  time.Time     `json:"startedAt"`
	FinishedAt *time.Time    `json:"finishedAt"`
	Message    string        `json:"message"`
}

type event struct {
	Seq         int       `json:"seq"`
	OccurredAt  time.Time `json:"occurredAt"`
	Status      JobStatus `json:"status"`
	Message     string    `json:"message"`
	RunID       string    `json:"runId"`
	JobID       string    `json:"jobId"`
	ExecutionID string    `json:"executionId"`
	Attempt     *int      `json:"attempt"`
	TraceID     string    `json:"traceId"`
}

type ticket struct {
	ID          string    `json:"id"`
	Number      string    `json:"ticketId"`
	Title       string    `json:"title"`
	Description string    `json:"description"`
	CreatedAt   time.Time `json:"createdAt"`
}

type lease struct {
	ID    string    `json:"leaseId"`
	Until time.Time `json:"until"`
}

type record struct {
	Scope        scope             `json:"scope"`
	Plan         plan              `json:"plan"`
	Job          job               `json:"job"`
	ReadyAt      time.Time         `json:"readyAt"`
	Lease        *lease            `json:"lease,omitempty"`
	TicketNumber string            `json:"ticketNumber"`
	Ticket       *ticket           `json:"ticket,omitempty"`
	RetryKeys    map[string]string `json:"retryKeys,omitempty"`
	// 当前执行里因停机归还的尝试数，不计入失败上限。
	Released int `json:"released,omitempty"`
}

func (r *record) currentExecution() *execution {
	return &r.Job.Executions[len(r.Job.Executions)-1]
}

func (r *record) copy() *record {
	next := *r
	next.Job.Events = slices.Clone(r.Job.Events)
	next.Job.Executions = slices.Clone(r.Job.Executions)
	next.currentExecution().Attempts = slices.Clone(r.currentExecution().Attempts)
	return &next
}

func (r *record) transition(now time.Time, status JobStatus, message string, attemptNumber *int) {
	r.Job.Status = status
	r.Job.Message = message
	r.Job.UpdatedAt = now
	exec := r.currentExecution()
	exec.Status = status
	r.Job.Events = append(r.Job.Events, event{
		Seq: len(r.Job.Events) + 1, OccurredAt: now, Status: status, Message: message,
		RunID: r.Job.RunID, JobID: r.Job.ID, ExecutionID: exec.ID,
		Attempt: attemptNumber, TraceID: r.Job.TraceID,
	})
}

func (r *record) newExecution(id string, now time.Time, message string) {
	r.ReadyAt = now
	r.Released = 0
	r.Job.Executions = append(r.Job.Executions, execution{
		ID: id, CreatedAt: now, Attempts: make([]attempt, 0),
	})
	r.transition(now, statusQueued, message, nil)
}

func newID(prefix string) (string, error) {
	var bytes [16]byte
	if _, err := rand.Read(bytes[:]); err != nil {
		return "", err
	}
	return prefix + hex.EncodeToString(bytes[:]), nil
}
