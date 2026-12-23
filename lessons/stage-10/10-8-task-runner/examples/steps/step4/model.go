// Package runner 是一个小型任务执行器：提交后排队，限制并发，失败重试，可以取消和优雅关闭。
package runner

import (
	"context"
	"errors"
	"log/slog"
	"slices"
	"time"
)

// region status

// JobStatus 是任务的状态。
type JobStatus string

const (
	StatusQueued     JobStatus = "queued"      // 排队，等名额
	StatusRunning    JobStatus = "running"     // 正在执行一次尝试
	StatusRetryWait  JobStatus = "retry_wait"  // 上一次失败了，等一会儿再试
	StatusSucceeded  JobStatus = "succeeded"   // 成功
	StatusCancelled  JobStatus = "cancelled"   // 被取消，或因为服务关闭没有做完
	StatusDeadLetter JobStatus = "dead_letter" // 尝试次数用完仍然失败，等人处理
)

// Finished 说明任务到了终态，不会再变。
func (s JobStatus) Finished() bool {
	return s == StatusSucceeded || s == StatusCancelled || s == StatusDeadLetter
}

// endregion status

// region worker

// AttemptStatus 是一次尝试的结果。
type AttemptStatus string

const (
	AttemptSucceeded AttemptStatus = "succeeded"
	AttemptFailed    AttemptStatus = "failed"
	AttemptTimedOut  AttemptStatus = "timed_out"
	AttemptCancelled AttemptStatus = "cancelled"
)

// Work 是交给 Worker 的一次尝试。
type Work struct {
	JobID    string
	Title    string
	Scenario string
	Attempt  int // 第几次尝试，从 1 开始
}

// MaxMessage 是 Outcome.Message 最多保留多少字节。
const MaxMessage = 1024

// Outcome 是一次尝试的结果。
type Outcome struct {
	Status  AttemptStatus
	Message string // 给调用方看的说明，会出现在查询接口和事件流里
	Cause   error  // 错误原文，只写进日志，没有就不填
}

// Worker 执行一次尝试。它必须在 ctx 结束后尽快返回，否则会一直占着名额。
type Worker func(ctx context.Context, work Work) Outcome

// endregion worker

// region job

// Plan 是提交时要给的内容。
type Plan struct {
	Title     string `json:"title"`
	Scenario  string `json:"scenario"`
	RequestID string `json:"-"` // 哪次请求提交的，由服务端填，只用来查日志
}

// Job 是任务在某一刻的快照，改动它不影响执行器里的任务。
type Job struct {
	ID        string    `json:"jobId"`
	Title     string    `json:"title"`
	Scenario  string    `json:"scenario"`
	RequestID string    `json:"requestId"`
	Status    JobStatus `json:"status"`
	Attempt   int       `json:"attempt"`
	Message   string    `json:"message"`
	Events    []Event   `json:"events"`
}

// Event 记录一次状态变化。Seq 在一个任务里从 1 开始连续递增。
type Event struct {
	Seq        int       `json:"seq"`
	JobID      string    `json:"jobId"`
	OccurredAt time.Time `json:"occurredAt"`
	Status     JobStatus `json:"status"`
	Attempt    int       `json:"attempt"`
	Message    string    `json:"message"`
}

// endregion job

// region config

// Config 是执行器的各项限额。
type Config struct {
	Workers        int                             // 最多同时执行几个任务
	QueueLimit     int                             // 未完成的任务最多几个：排队、执行、等待重试都算
	MaxAttempts    int                             // 一个任务最多尝试几次
	AttemptTimeout time.Duration                   // 一次尝试最长多久
	Backoff        func(attempt int) time.Duration // 第 attempt 次失败后等多久再试，不填用 RetryBackoff
	Logger         *slog.Logger                    // 每次状态变化记一行，不填就不记
}

var (
	ErrConfig    = errors.New("执行器配置不正确")
	ErrQueueFull = errors.New("未完成的任务太多，请稍后再试")
	ErrNotFound  = errors.New("没有这个任务")
	ErrFinished  = errors.New("任务已经结束")
	ErrClosed    = errors.New("执行器正在关闭，不再接收任务")
)

// endregion config

// region record

// record 是执行器内部的任务。所有字段都由 Runner 的锁保护。
type record struct {
	job     Job
	changed chan struct{}      // 下一次状态变化时关闭
	cancel  context.CancelFunc // 取消正在执行的这次尝试
	timer   *time.Timer        // 等待重试的定时器
	started time.Time          // 这次尝试从什么时候开始
}

// transition 换到新状态，同时记下事件、交出日志、通知所有在等的人。只能在持有锁时调用。
func (r *record) transition(log *eventLog, status JobStatus, message string) {
	now := time.Now()
	attrs := []slog.Attr{
		slog.String("job_id", r.job.ID), slog.String("request_id", r.job.RequestID),
		slog.String("status", string(status)), slog.Int("attempt", r.job.Attempt),
	}
	if status == StatusRunning {
		r.started = now
	} else if r.job.Status == StatusRunning { // 一次尝试结束了
		attrs = append(attrs, slog.Duration("duration", now.Sub(r.started)))
	}
	log.add(now, slog.LevelInfo, message, attrs...)

	r.job.Status, r.job.Message = status, message
	r.job.Events = append(r.job.Events, Event{
		Seq: len(r.job.Events) + 1, JobID: r.job.ID, OccurredAt: now.UTC(),
		Status: status, Attempt: r.job.Attempt, Message: message,
	})
	if r.changed != nil {
		close(r.changed)
	}
	r.changed = make(chan struct{})
}

// snapshot 返回一份独立的快照。只能在持有锁时调用。
func (r *record) snapshot() Job {
	job := r.job
	job.Events = slices.Clone(r.job.Events)
	return job
}

// endregion record
