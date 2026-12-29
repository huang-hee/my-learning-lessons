package taskqueue

import (
	"errors"
	"strconv"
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

// Queue 不搬动记录，全部任务按编号顺序留在一个切片里，要不要重新领取在读的时候判断。
type Queue struct {
	mu         sync.RWMutex
	jobs       []Job
	keys       map[string]int
	maxActive  int
	maxRunning int
	leaseFor   time.Duration
}

func NewQueue(maxActive, maxRunning int, leaseFor time.Duration) *Queue {
	return &Queue{keys: map[string]int{}, maxActive: maxActive, maxRunning: maxRunning, leaseFor: leaseFor}
}

// indexKey 给每一段加引号，段里有分隔符也不会混淆。
func indexKey(scope Scope, key string) string {
	return strconv.Quote(scope.TenantID) + strconv.Quote(scope.SubjectID) +
		strconv.Quote(scope.WorkspaceID) + strconv.Quote(key)
}

func (j Job) leased(now time.Time) bool {
	return j.Status == Running && now.Before(j.LeaseUntil)
}

func (q *Queue) Submit(scope Scope, key string, req Request) (Job, error) {
	q.mu.Lock()
	defer q.mu.Unlock()
	index := indexKey(scope, key)
	if at, found := q.keys[index]; found {
		if q.jobs[at].Request != req {
			return Job{}, ErrConflict
		}
		return q.jobs[at], nil
	}
	unfinished := 0
	for _, job := range q.jobs {
		if job.Status != Succeeded {
			unfinished++
		}
	}
	if unfinished >= q.maxActive {
		return Job{}, ErrFull
	}
	job := Job{ID: uint64(len(q.jobs)) + 1, Request: req, Status: Queued}
	q.keys[index] = len(q.jobs)
	q.jobs = append(q.jobs, job)
	return job, nil
}

func (q *Queue) Claim(now time.Time) (Job, bool) {
	q.mu.Lock()
	defer q.mu.Unlock()
	next, running := -1, 0
	for i, job := range q.jobs {
		switch {
		case job.leased(now):
			running++
		case job.Status != Succeeded && next < 0:
			next = i
		}
	}
	if next < 0 || running >= q.maxRunning {
		return Job{}, false
	}
	job := &q.jobs[next]
	job.Status = Running
	job.Attempt++
	job.LeaseUntil = now.Add(q.leaseFor)
	return *job, true
}

func (q *Queue) Complete(jobID, attempt uint64, now time.Time) error {
	q.mu.Lock()
	defer q.mu.Unlock()
	if jobID == 0 || jobID > uint64(len(q.jobs)) {
		return ErrLease
	}
	job := &q.jobs[jobID-1]
	if !job.leased(now) || job.Attempt != attempt {
		return ErrLease
	}
	job.Status, job.LeaseUntil = Succeeded, time.Time{}
	return nil
}
