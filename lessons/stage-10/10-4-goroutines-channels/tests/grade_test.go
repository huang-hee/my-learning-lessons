package fetcher

import (
	"context"
	"errors"
	"sync"
	"testing"
	"time"
)

func TestEmptyInputReturnsImmediately(t *testing.T) {
	called := false
	results, err := FetchAll(context.Background(), nil, func(context.Context, Job) (string, error) {
		called = true
		return "", nil
	})
	if err != nil || len(results) != 0 || called {
		t.Fatalf("空输入应立即返回空结果，实际 results=%v err=%v called=%v", results, err, called)
	}
}

func TestResultsKeepInputOrder(t *testing.T) {
	jobs := []Job{{ID: "slow", Delay: 30 * time.Millisecond}, {ID: "fast", Delay: 1 * time.Millisecond}}
	results, err := FetchAll(context.Background(), jobs, func(ctx context.Context, job Job) (string, error) {
		select {
		case <-time.After(job.Delay):
			return "value-" + job.ID, nil
		case <-ctx.Done():
			return "", ctx.Err()
		}
	})
	if err != nil || len(results) != 2 || results[0].ID != "slow" || results[1].ID != "fast" {
		t.Fatalf("结果应按输入顺序返回，实际 results=%v err=%v", results, err)
	}
}

func TestWorkersRunConcurrently(t *testing.T) {
	jobs := []Job{{ID: "a"}, {ID: "b"}}
	started := make(chan string, 2)
	release := make(chan struct{})
	var once sync.Once
	resultsCh := make(chan []Result, 1)
	go func() {
		results, err := FetchAll(context.Background(), jobs, func(ctx context.Context, job Job) (string, error) {
			started <- job.ID
			<-release
			return job.ID, nil
		})
		if err != nil {
			t.Errorf("并发抓取不应失败：%v", err)
		}
		resultsCh <- results
	}()
	select {
	case <-started:
	case <-time.After(100 * time.Millisecond):
		t.Fatal("第一项任务没有启动")
	}
	select {
	case <-started:
		once.Do(func() { close(release) })
	case <-time.After(100 * time.Millisecond):
		close(release)
		t.Fatal("第二项任务没有在第一项释放前启动")
	}
	select {
	case <-resultsCh:
	case <-time.After(500 * time.Millisecond):
		t.Fatal("并发抓取没有结束")
	}
}

func TestWorkerErrorIsKeptWithItsJob(t *testing.T) {
	wantErr := errors.New("上游拒绝")
	_, err := FetchAll(context.Background(), []Job{{ID: "ok"}, {ID: "bad"}}, func(_ context.Context, job Job) (string, error) {
		if job.ID == "bad" {
			return "", wantErr
		}
		return "done", nil
	})
	if !errors.Is(err, wantErr) {
		t.Fatalf("工作错误应作为批次错误返回，实际 err=%v", err)
	}
}

func TestCancellationStopsScheduling(t *testing.T) {
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	_, err := FetchAll(ctx, []Job{{ID: "a"}}, func(ctx context.Context, _ Job) (string, error) {
		return "", ctx.Err()
	})
	if !errors.Is(err, context.Canceled) {
		t.Fatalf("已取消的上下文应返回 context.Canceled，实际 err=%v", err)
	}
}

func TestAllJobsCompleteBeforeReturn(t *testing.T) {
	var mu sync.Mutex
	completed := 0
	jobs := []Job{{ID: "a"}, {ID: "b"}, {ID: "c"}}
	results, err := FetchAll(context.Background(), jobs, func(_ context.Context, job Job) (string, error) {
		mu.Lock()
		completed++
		mu.Unlock()
		return job.ID, nil
	})
	if err != nil || len(results) != len(jobs) || completed != len(jobs) {
		t.Fatalf("返回前应完成所有任务，实际 results=%v completed=%d err=%v", results, completed, err)
	}
}

func TestWorkerFailureCancelsBatch(t *testing.T) {
	wantErr := errors.New("抓取失败")
	_, err := FetchAll(context.Background(), []Job{{ID: "bad"}}, func(_ context.Context, _ Job) (string, error) {
		return "", wantErr
	})
	if !errors.Is(err, wantErr) {
		t.Fatalf("工作错误应作为批次错误返回，实际 err=%v", err)
	}
}
