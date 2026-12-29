package taskqueue

import (
	"errors"
	"fmt"
	"maps"
	"slices"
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

type submission struct {
	scope Scope
	key   string
}

// state 在 channel 里传递：谁取到它，谁就能读写，用完放回去。
type state struct {
	nextID  uint64
	byKey   map[submission]uint64
	done    map[uint64]Job
	waiting []uint64
	open    map[uint64]Job
}

type Queue struct {
	state      chan *state
	maxActive  int
	maxRunning int
	leaseFor   time.Duration
}

func NewQueue(maxActive, maxRunning int, leaseFor time.Duration) *Queue {
	q := &Queue{state: make(chan *state, 1), maxActive: maxActive, maxRunning: maxRunning, leaseFor: leaseFor}
	q.state <- &state{byKey: map[submission]uint64{}, done: map[uint64]Job{}, open: map[uint64]Job{}}
	return q
}

func (q *Queue) Submit(scope Scope, key string, req Request) (Job, error) {
	s := <-q.state
	defer func() { q.state <- s }()
	id := s.byKey[submission{scope, key}]
	if id != 0 {
		job, finished := s.done[id]
		if !finished {
			job = s.open[id]
		}
		if job.Request != req {
			return Job{}, fmt.Errorf("键 %q：%w", key, ErrConflict)
		}
		return job, nil
	}
	if len(s.open) >= q.maxActive {
		return Job{}, fmt.Errorf("已有 %d 个任务：%w", len(s.open), ErrFull)
	}
	s.nextID++
	job := Job{ID: s.nextID, Request: req, Status: Queued}
	s.byKey[submission{scope, key}] = job.ID
	s.open[job.ID] = job
	s.waiting = append(s.waiting, job.ID)
	return job, nil
}

func (q *Queue) Claim(now time.Time) (Job, bool) {
	s := <-q.state
	defer func() { q.state <- s }()
	// 到期的按编号放回等待列表的最前面，它们比还没领过的先提交。
	var expired []uint64
	for _, id := range slices.Sorted(maps.Keys(s.open)) {
		if job := s.open[id]; job.Status == Running && !now.Before(job.LeaseUntil) {
			job.Status, job.LeaseUntil = Queued, time.Time{}
			s.open[id] = job
			expired = append(expired, id)
		}
	}
	s.waiting = append(expired, s.waiting...)
	if len(s.waiting) == 0 || len(s.open)-len(s.waiting) >= q.maxRunning {
		return Job{}, false
	}
	job := s.open[s.waiting[0]]
	s.waiting = s.waiting[1:]
	job.Status, job.LeaseUntil = Running, now.Add(q.leaseFor)
	job.Attempt++
	s.open[job.ID] = job
	return job, true
}

func (q *Queue) Complete(jobID, attempt uint64, now time.Time) error {
	s := <-q.state
	defer func() { q.state <- s }()
	job, found := s.open[jobID]
	if !found || job.Status != Running || job.Attempt != attempt || !now.Before(job.LeaseUntil) {
		return ErrLease
	}
	job.Status, job.LeaseUntil = Succeeded, time.Time{}
	delete(s.open, jobID)
	s.done[jobID] = job
	return nil
}
