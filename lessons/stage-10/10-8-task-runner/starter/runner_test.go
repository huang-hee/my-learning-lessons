package runner

import (
	"context"
	"testing"
	"time"
)

// newTestRunner 创建测试用的执行器，等待时间都很短。
func newTestRunner(t *testing.T, workers int, worker Worker) *Runner {
	t.Helper()
	r, err := New(Config{
		Workers: workers, QueueLimit: 100, MaxAttempts: 3, AttemptTimeout: time.Second,
		Backoff: func(int) time.Duration { return time.Millisecond },
	}, worker)
	if err != nil {
		t.Fatalf("New 返回了错误：%v", err)
	}
	return r
}

// waitStatus 等任务到达某个状态，最多等 2 秒。
func waitStatus(t *testing.T, r *Runner, id string, want JobStatus) Job {
	t.Helper()
	for deadline := time.Now().Add(2 * time.Second); ; time.Sleep(time.Millisecond) {
		job, err := r.Get(id)
		if err != nil {
			t.Fatalf("Get(%q) 返回了错误：%v", id, err)
		}
		if job.Status == want {
			return job
		}
		if time.Now().After(deadline) {
			t.Fatalf("%s 一直是 %s，没有变成 %s", id, job.Status, want)
		}
	}
}

func TestSubmitRunsJob(t *testing.T) {
	r := newTestRunner(t, 1, func(context.Context, Work) Outcome {
		return Outcome{Status: AttemptSucceeded, Message: "好了"}
	})
	job, err := r.Submit(Plan{Title: "第一个任务"})
	if err != nil {
		t.Fatalf("Submit 返回了错误：%v", err)
	}
	waitStatus(t, r, job.ID, StatusSucceeded)
}
