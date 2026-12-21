package taskqueue

import (
	"errors"
	"slices"
	"sync"
	"time"
)

var (
	ErrConflict = errors.New("相同幂等键已经用于另一份请求")
	ErrFull     = errors.New("未完成任务已达到上限")
	ErrLease    = errors.New("没有匹配的有效租约")
)

type Status string

const (
	Queued    Status = "queued"
	Running   Status = "running"
	Succeeded Status = "succeeded"
)

// region model
type Scope struct {
	TenantID    string
	SubjectID   string
	WorkspaceID string
}

type Request struct {
	Title       string
	Description string
	Scenario    string
}

type Job struct {
	ID         uint64
	Request    Request
	Status     Status
	Attempt    uint64
	LeaseUntil time.Time
}

type submissionKey struct {
	Scope Scope
	Key   string
}

// endregion model

// region queue
type Queue struct {
	mu          sync.Mutex
	nextID      uint64
	submissions map[submissionKey]*Job
	active      []*Job
	maxActive   int
	maxRunning  int
	leaseFor    time.Duration
}

func NewQueue(maxActive, maxRunning int, leaseFor time.Duration) *Queue {
	return &Queue{
		submissions: make(map[submissionKey]*Job),
		maxActive:   maxActive,
		maxRunning:  maxRunning,
		leaseFor:    leaseFor,
	}
}

// endregion queue

// region submit
func (q *Queue) Submit(scope Scope, key string, req Request) (Job, error) {
	q.mu.Lock()
	defer q.mu.Unlock()

	index := submissionKey{Scope: scope, Key: key}
	if prior, exists := q.submissions[index]; exists {
		if prior.Request != req {
			return Job{}, ErrConflict
		}
		return *prior, nil
	}

	if len(q.active) >= q.maxActive {
		return Job{}, ErrFull
	}

	q.nextID++
	job := &Job{ID: q.nextID, Request: req, Status: Queued}
	q.submissions[index] = job
	q.active = append(q.active, job)
	return *job, nil
}

// endregion submit

// region claim
func (q *Queue) Claim(now time.Time) (Job, bool) {
	q.mu.Lock()
	defer q.mu.Unlock()

	if q.runningCount(now) >= q.maxRunning {
		return Job{}, false
	}
	for _, job := range q.active {
		if job.Status == Queued {
			job.Status = Running
			job.Attempt++
			job.LeaseUntil = now.Add(q.leaseFor)
			return *job, true
		}
	}
	return Job{}, false
}

// endregion claim

// region reclaim
// runningCount sweeps expired leases. The caller holds the queue mutex.
func (q *Queue) runningCount(now time.Time) int {
	running := 0
	for _, job := range q.active {
		if job.Status != Running {
			continue
		}
		if !now.Before(job.LeaseUntil) {
			job.Status = Queued
			job.LeaseUntil = time.Time{}
			continue
		}
		running++
	}
	return running
}

// endregion reclaim

// region complete
func (q *Queue) Complete(jobID, attempt uint64, now time.Time) error {
	q.mu.Lock()
	defer q.mu.Unlock()

	for index, job := range q.active {
		if job.ID != jobID {
			continue
		}
		if job.Status != Running || job.Attempt != attempt || !now.Before(job.LeaseUntil) {
			return ErrLease
		}

		job.Status = Succeeded
		job.LeaseUntil = time.Time{}
		q.active = slices.Delete(q.active, index, index+1)
		return nil
	}
	return ErrLease
}

// endregion complete
