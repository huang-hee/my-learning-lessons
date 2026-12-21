package main

import (
	"context"
	"errors"
	"runtime"
	"testing"
	"time"
)

func TestDeadlineStopsWork(t *testing.T) {
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Millisecond)
	defer cancel()
	started := time.Now()
	_, err := doWork(ctx, Task{Name: "slow", Delay: 200 * time.Millisecond})
	if !errors.Is(err, context.DeadlineExceeded) {
		t.Fatalf("期望：返回 context.DeadlineExceeded\n实际：%v", err)
	}
	if time.Since(started) > 100*time.Millisecond {
		t.Fatalf("期望：截止后及时返回\n实际：耗时 %s", time.Since(started))
	}
}

func TestCancellationPropagates(t *testing.T) {
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	_, err := doWork(ctx, Task{Name: "cancelled", Delay: time.Second})
	if !errors.Is(err, context.Canceled) {
		t.Fatalf("期望：返回 context.Canceled\n实际：%v", err)
	}
}

func TestSuccessfulWorkReturnsValue(t *testing.T) {
	value, err := doWork(context.Background(), Task{Name: "ready", Delay: time.Millisecond})
	if err != nil || value != "READY" {
		t.Fatalf("期望：返回 READY 且没有错误\n实际：%q，%v", value, err)
	}
}

func TestPipelineReturnsAllResults(t *testing.T) {
	values, err := runTasks(context.Background(), []Task{{Name: "one", Delay: time.Millisecond}, {Name: "two", Delay: time.Millisecond}})
	if err != nil || len(values) != 2 {
		t.Fatalf("期望：返回两个结果且没有错误\n实际：%v，%v", values, err)
	}
}

func TestPipelineStopsOnCancellation(t *testing.T) {
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Millisecond)
	defer cancel()
	started := time.Now()
	_, err := runTasks(ctx, []Task{{Name: "slow", Delay: 200 * time.Millisecond}, {Name: "also-slow", Delay: 200 * time.Millisecond}})
	if !errors.Is(err, context.DeadlineExceeded) {
		t.Fatalf("期望：编排返回截止错误\n实际：%v", err)
	}
	if time.Since(started) > 100*time.Millisecond {
		t.Fatalf("期望：取消后及时停止\n实际：耗时 %s", time.Since(started))
	}
}

func TestCancellationDoesNotLeakWorkers(t *testing.T) {
	before := runtime.NumGoroutine()
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	tasks := []Task{{Name: "one"}, {Name: "two"}}
	// 重复取消，避免少量发送泄漏被运行时计数的容差掩盖。
	for range 8 {
		_, _ = runTasks(ctx, tasks)
	}

	deadline := time.Now().Add(time.Second)
	for {
		after := runtime.NumGoroutine()
		if after <= before+2 {
			return
		}
		if time.Now().After(deadline) {
			t.Fatalf("取消一组任务后仍有 goroutine 留在后台\n期望：被取消的工作 goroutine 退出\n实际：取消前 %d 个，等待结束后 %d 个", before, after)
		}
		time.Sleep(5 * time.Millisecond)
	}
}
