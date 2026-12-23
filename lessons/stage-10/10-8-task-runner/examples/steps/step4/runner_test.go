package runner

import (
	"context"
	"sync/atomic"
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

// region test-cancel

// TestCancel 在三种没有结束的状态下取消，之后任务都不该再有动静。
func TestCancel(t *testing.T) {
	for _, tc := range []struct {
		name     string
		workers  int // 名额只有 1 个时，被取消的任务在排队
		from     JobStatus
		attempts int // 取消之前启动过几次
	}{
		{"排队中", 1, StatusQueued, 0},
		{"执行中", 2, StatusRunning, 1},
		{"等待重试", 2, StatusRetryWait, 1},
	} {
		t.Run(tc.name, func(t *testing.T) {
			release := make(chan struct{})
			entered, stopped := make(chan struct{}, 8), make(chan struct{}, 8)
			var attempts atomic.Int32
			worker := func(ctx context.Context, work Work) Outcome {
				if work.Title == "占名额" {
					<-release
					return Outcome{Status: AttemptSucceeded}
				}
				attempts.Add(1)
				entered <- struct{}{}
				if tc.from == StatusRunning {
					select {
					case <-ctx.Done():
						stopped <- struct{}{}
					case <-time.After(time.Second):
					}
				}
				return Outcome{Status: AttemptFailed}
			}
			r, err := New(Config{
				Workers: tc.workers, QueueLimit: 10, MaxAttempts: 3, AttemptTimeout: time.Minute,
				Backoff: func(int) time.Duration { return 50 * time.Millisecond },
			}, worker)
			if err != nil {
				t.Fatalf("New 返回了错误：%v", err)
			}

			holder := submit(t, r, "占名额")
			victim := submit(t, r, "被取消")
			waitStatus(t, r, victim.ID, tc.from)
			if tc.from == StatusRunning {
				<-entered // 状态先变成 running，worker 过一会儿才真的开始
			}
			job, err := r.Cancel(victim.ID)
			if err != nil || job.Status != StatusCancelled {
				t.Fatalf("Cancel 返回 %s、%v，期望 cancelled、没有错误", job.Status, err)
			}
			if tc.from == StatusRunning {
				select {
				case <-stopped:
				case <-time.After(500 * time.Millisecond):
					t.Error("worker 的 ctx 没有被取消")
				}
			}

			close(release)
			waitStatus(t, r, holder.ID, StatusSucceeded)
			time.Sleep(100 * time.Millisecond) // 比 Backoff 长：不该启动的，这时已经露出来了
			got, err := r.Get(victim.ID)
			if err != nil || got.Status != StatusCancelled || len(got.Events) != len(job.Events) {
				t.Errorf("取消之后任务又变化了：%v，错误是 %v", got.Events, err)
			}
			if n := int(attempts.Load()); n != tc.attempts {
				t.Errorf("启动了 %d 次，期望 %d 次", n, tc.attempts)
			}
		})
	}
}

// endregion test-cancel

func submit(t *testing.T, r *Runner, title string) Job {
	t.Helper()
	job, err := r.Submit(Plan{Title: title, Scenario: "normal"})
	if err != nil {
		t.Fatalf("Submit 返回了错误：%v", err)
	}
	return job
}
