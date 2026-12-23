package worker

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"reflect"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

const gradeGuard = 1200 * time.Millisecond

var gradeUnavailable = errors.New("工单服务不可用")

func gradeExecution(id string) Execution {
	return Execution{RunID: "run-" + id, JobID: "job-" + id, ExecutionID: "exec-" + id, TraceID: strings.Repeat("f", 32)}
}

func gradeRunner() Runner {
	return Runner{
		Limit: 2, AttemptTimeout: 10 * time.Second, MaxAttempts: 1,
		BaseDelay: 7 * time.Millisecond, MaxDelay: 18 * time.Millisecond,
	}
}

func gradeFail(t *testing.T, reason string, expected any, actual any) {
	t.Helper()
	t.Fatalf("%s\n期望：%v\n实际：%v", reason, expected, actual)
}

func gradeReceive[T any](t *testing.T, ch <-chan T, reason string) T {
	t.Helper()
	select {
	case value := <-ch:
		return value
	case <-time.After(gradeGuard):
		gradeFail(t, reason, "收到同步信号", "等待后仍未收到")
		var zero T
		return zero
	}
}

func gradeStart(r Runner, ctx context.Context, executions []Execution, work Work) <-chan []Result {
	done := make(chan []Result, 1)
	go func() { done <- r.Run(ctx, executions, work) }()
	return done
}

func gradeStatuses(result Result) []string {
	values := make([]string, len(result.Attempts))
	for i, attempt := range result.Attempts {
		values[i] = attempt.Status
	}
	return values
}

func TestParallelLimit(t *testing.T) {
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	r := gradeRunner()
	r.Limit = 3
	executions := make([]Execution, 18)
	for i := range executions {
		executions[i] = gradeExecution(fmt.Sprint(i))
	}
	entered := make(chan struct{}, len(executions))
	proceed := make(chan struct{}, len(executions))
	defer close(proceed)
	var active, peak atomic.Int32
	done := gradeStart(r, ctx, executions, func(child context.Context, _ Execution, _ int) error {
		current := active.Add(1)
		for previous := peak.Load(); current > previous && !peak.CompareAndSwap(previous, current); previous = peak.Load() {
		}
		entered <- struct{}{}
		select {
		case <-proceed:
		case <-child.Done():
		}
		active.Add(-1)
		return nil
	})

	for i := 0; i < r.Limit; i++ {
		gradeReceive(t, entered, "已启动的工作还在等待放行，但空闲名额没有启动下一项")
	}
	for i := r.Limit; i < len(executions); i++ {
		proceed <- struct{}{}
		gradeReceive(t, entered, "上一次尝试结束后排队的工作没有开始")
	}
	for i := 0; i < r.Limit; i++ {
		proceed <- struct{}{}
	}
	results := gradeReceive(t, done, "并发执行结束后没有返回结果")
	if peak.Load() != int32(r.Limit) {
		gradeFail(t, "实际同时调用工单服务的数量超出名额", r.Limit, peak.Load())
	}
	if len(results) != len(executions) {
		gradeFail(t, "执行结果缺少输入项", len(executions), len(results))
	}
	for i, result := range results {
		if result.Execution != executions[i] || result.Status != Succeeded {
			gradeFail(t, "并行结果没有和原输入一一对应", executions[i], result)
		}
	}
}

func TestCancellation(t *testing.T) {
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	r := gradeRunner()
	r.Limit = 1
	jobs := []Execution{gradeExecution("cancel"), gradeExecution("queued"), gradeExecution("queued-again")}
	var calls atomic.Int32
	started := make(chan struct{}, len(jobs))
	sawCancel := make(chan error, len(jobs))
	done := gradeStart(r, ctx, jobs, func(child context.Context, _ Execution, _ int) error {
		calls.Add(1)
		started <- struct{}{}
		<-child.Done()
		sawCancel <- child.Err()
		return nil
	})
	gradeReceive(t, started, "首个尝试没有开始")
	cancel()
	if err := gradeReceive(t, sawCancel, "运行中的尝试没有收到取消"); !errors.Is(err, context.Canceled) {
		gradeFail(t, "尝试没有继承父取消", context.Canceled, err)
	}
	results := gradeReceive(t, done, "取消后没有返回所有执行的结果")
	if calls.Load() != 1 || len(results) != len(jobs) {
		gradeFail(t, "取消后排队任务仍调用了工单服务，或有结果丢失", "调用 1 次，返回 3 项", fmt.Sprintf("调用 %d 次，返回 %d 项", calls.Load(), len(results)))
	}
	var recorded int
	for _, result := range results {
		if result.Status != Cancelled {
			gradeFail(t, "父取消后的执行状态有误", Cancelled, result)
		}
		recorded += len(result.Attempts)
		if len(result.Attempts) > 0 && (result.Attempts[0].Status != Cancelled || !errors.Is(result.Attempts[0].Err, context.Canceled)) {
			gradeFail(t, "运行中的尝试在父取消后返回了错误状态", "cancelled，原因是取消", result.Attempts)
		}
	}
	if recorded != 1 {
		gradeFail(t, "从未开始的任务被记成一次尝试", "仅一条尝试", recorded)
	}

	preCancelled := gradeReceive(t, gradeStart(r, ctx, jobs, func(_ context.Context, _ Execution, _ int) error {
		calls.Add(1)
		return nil
	}), "已取消的任务仍在等待")
	if calls.Load() != 1 || len(preCancelled) != len(jobs) {
		gradeFail(t, "收到已取消的 context 时仍开始执行，或漏掉结果", "仍为 1 次调用，另返回 3 项取消结果", fmt.Sprintf("调用 %d 次，返回 %d 项", calls.Load(), len(preCancelled)))
	}
}

func TestAttemptTimeout(t *testing.T) {
	r := gradeRunner()
	r.AttemptTimeout = 12 * time.Millisecond
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	done := gradeStart(r, ctx, []Execution{gradeExecution("timeout")}, func(child context.Context, _ Execution, _ int) error {
		if _, ok := child.Deadline(); !ok {
			return errors.New("缺少 deadline")
		}
		<-child.Done()
		return nil
	})
	results := gradeReceive(t, done, "单次尝试已到期，执行没有结束")
	if len(results) != 1 || len(results[0].Attempts) != 1 {
		gradeFail(t, "无法找到发生超时的尝试", "1 项执行、1 次尝试", results)
	}
	attempt := results[0].Attempts[0]
	if attempt.Status != TimedOut || !errors.Is(attempt.Err, context.DeadlineExceeded) || ctx.Err() != nil {
		gradeFail(t, "尝试过期后没有标记超时，或连带取消了父任务", "timed_out，父任务仍有效", attempt)
	}
}

func TestBackoff(t *testing.T) {
	var delays []time.Duration
	var numbers []int
	var scopes []Execution
	r := gradeRunner()
	r.MaxAttempts = 7
	r.AttemptTimeout = 12 * time.Millisecond
	r.Wait = func(ctx context.Context, delay time.Duration) error {
		delays = append(delays, delay)
		return ctx.Err()
	}
	job := gradeExecution("flaky")
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	done := gradeStart(r, ctx, []Execution{job}, func(child context.Context, same Execution, n int) error {
		numbers = append(numbers, n)
		scopes = append(scopes, same)
		if n == 1 {
			if _, ok := child.Deadline(); !ok {
				return errors.New("缺少 deadline")
			}
			<-child.Done()
			return child.Err()
		}
		if err := child.Err(); err != nil {
			return err
		}
		if n < 5 {
			return gradeUnavailable
		}
		return nil
	})
	results := gradeReceive(t, done, "重试的工单没有完成")
	wantDelay := []time.Duration{7 * time.Millisecond, 14 * time.Millisecond, 18 * time.Millisecond, 18 * time.Millisecond}
	wantStatuses := []string{TimedOut, Failed, Failed, Failed, Succeeded}
	if len(results) != 1 || results[0].Status != Succeeded || !reflect.DeepEqual(gradeStatuses(results[0]), wantStatuses) {
		gradeFail(t, "首次超时或中间失败后没有继续到成功", wantStatuses, results)
	}
	if !reflect.DeepEqual(numbers, []int{1, 2, 3, 4, 5}) || !reflect.DeepEqual(scopes, []Execution{job, job, job, job, job}) {
		gradeFail(t, "自动重试更换了执行身份或尝试号不连续", "同一执行，尝试号 1 到 5", fmt.Sprintf("%+v，%v", scopes, numbers))
	}
	if !reflect.DeepEqual(delays, wantDelay) {
		gradeFail(t, "退避时长没有加倍或越过了上限", wantDelay, delays)
	}

	// 再走一次默认路径，调用方未提供 Wait 时也要真的等待。
	r.Wait = nil
	r.MaxAttempts = 2
	r.BaseDelay, r.MaxDelay = 25*time.Millisecond, 30*time.Millisecond
	r.AttemptTimeout = gradeRunner().AttemptTimeout
	var failedAt time.Time
	var actualDelay time.Duration
	done = gradeStart(r, ctx, []Execution{job}, func(_ context.Context, _ Execution, n int) error {
		if n == 1 {
			failedAt = time.Now()
			return gradeUnavailable
		}
		actualDelay = time.Since(failedAt)
		return nil
	})
	results = gradeReceive(t, done, "默认退避过后没有取得重试结果")
	if len(results) != 1 || results[0].Status != Succeeded || actualDelay < r.BaseDelay {
		gradeFail(t, "未提供等待回调时直接开始了重试，或重试未成功", fmt.Sprintf("至少等待 %s 并重试成功", r.BaseDelay), fmt.Sprintf("等待 %s，结果 %+v", actualDelay, results))
	}
}

func TestCancelableBackoff(t *testing.T) {
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	r := gradeRunner()
	r.Limit = 1
	r.MaxAttempts = 5
	waiting := make(chan struct{}, 5)
	var failures atomic.Int32
	failing, other := gradeExecution("wait"), gradeExecution("ready")
	r.Wait = func(ctx context.Context, _ time.Duration) error {
		waiting <- struct{}{}
		<-ctx.Done()
		return ctx.Err()
	}
	done := gradeStart(r, ctx, []Execution{failing, other}, func(_ context.Context, job Execution, _ int) error {
		if job == failing {
			failures.Add(1)
			return gradeUnavailable
		}
		return nil
	})
	gradeReceive(t, waiting, "持续失败的工作没有进入退避")
	cancel()
	results := gradeReceive(t, done, "取消没有唤醒退避")
	if len(results) != 2 || results[0].Status != Cancelled || len(results[0].Attempts) != 1 || failures.Load() != 1 {
		gradeFail(t, "退避取消后仍尝试执行或状态有误", "取消，仅一次尝试", results)
	}

	// 已处于退避的执行让出唯一名额，供接下来可运行的尝试使用。
	ctx, cancelWait := context.WithCancel(context.Background())
	defer cancelWait()
	r.Wait = func(ctx context.Context, _ time.Duration) error {
		waiting <- struct{}{}
		<-ctx.Done()
		return ctx.Err()
	}
	var first atomic.Bool
	otherStarted := make(chan struct{}, 2)
	done = gradeStart(r, ctx, []Execution{failing, other}, func(_ context.Context, _ Execution, _ int) error {
		if first.CompareAndSwap(false, true) {
			return gradeUnavailable
		}
		otherStarted <- struct{}{}
		return nil
	})
	gradeReceive(t, waiting, "首个尝试失败后没有进入退避")
	gradeReceive(t, otherStarted, "退避中的执行仍占用唯一并发名额")
	cancelWait()
	gradeReceive(t, done, "取消退避后没有返回")
}

func TestDeadLetter(t *testing.T) {
	r := gradeRunner()
	r.MaxAttempts = 3
	var waits int
	r.Wait = func(_ context.Context, _ time.Duration) error {
		waits++
		return nil
	}
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	done := gradeStart(r, ctx, []Execution{gradeExecution("dead")}, func(_ context.Context, _ Execution, _ int) error {
		return gradeUnavailable
	})
	results := gradeReceive(t, done, "尝试耗尽后执行没有结束")
	if len(results) != 1 || results[0].Status != DeadLetter || !reflect.DeepEqual(gradeStatuses(results[0]), []string{Failed, Failed, Failed}) || waits != 2 {
		gradeFail(t, "持续失败耗尽次数后没有保留历史，或仍在退避", "三次失败，两次等待，终态 dead_letter", fmt.Sprintf("%+v，等待 %d 次", results, waits))
	}
	for i, attempt := range results[0].Attempts {
		if attempt.Number != i+1 || !errors.Is(attempt.Err, gradeUnavailable) {
			gradeFail(t, "失败记录丢失了尝试号或下游原因", fmt.Sprintf("第 %d 次，工单服务不可用", i+1), attempt)
		}
	}
}

func TestManualRetry(t *testing.T) {
	old := Result{
		Execution: gradeExecution("old"), Status: DeadLetter,
		Attempts: []Attempt{{Number: 1, Status: Failed, Err: gradeUnavailable}},
	}
	restarted, ok := RetryDeadLetter(old, "exec-new")
	want := old.Execution
	want.ExecutionID = "exec-new"
	if !ok || restarted != want {
		gradeFail(t, "人工重试错误更换了执行归属，或没有新建执行", want, restarted)
	}
	for _, id := range []string{"", old.Execution.ExecutionID} {
		if _, ok := RetryDeadLetter(old, id); ok {
			gradeFail(t, "人工重试接受了不合法的执行标识", "拒绝空标识和原 executionId", fmt.Sprintf("接受 %q", id))
		}
	}
	for _, status := range []string{Succeeded, Cancelled, "queued", "running", "retry_wait"} {
		nonDead := old
		nonDead.Status = status
		if _, ok := RetryDeadLetter(nonDead, "another"); ok {
			gradeFail(t, "人工重试接受了非死信状态", "只允许 dead_letter", status)
		}
	}
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	done := gradeStart(gradeRunner(), ctx, []Execution{restarted}, func(_ context.Context, _ Execution, _ int) error {
		return nil
	})
	results := gradeReceive(t, done, "人工开启的执行没有结束")
	if len(results) != 1 || len(results[0].Attempts) != 1 || results[0].Attempts[0].Number != 1 || old.Status != DeadLetter || len(old.Attempts) != 1 || old.Attempts[0].Status != Failed {
		gradeFail(t, "新执行继续了旧编号，或覆盖了旧历史", "新执行从 1 开始，旧执行仍是死信", fmt.Sprintf("旧 %+v，新 %+v", old, results))
	}
}

func TestLog(t *testing.T) {
	job := gradeExecution("logged")
	r := gradeRunner()
	r.MaxAttempts = 2
	var output bytes.Buffer
	r.Logger = slog.New(slog.NewJSONHandler(&output, nil))
	r.Wait = func(ctx context.Context, _ time.Duration) error { return ctx.Err() }
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	gradeReceive(t, gradeStart(r, ctx, []Execution{job}, func(_ context.Context, _ Execution, _ int) error {
		return gradeUnavailable
	}), "记录日志的执行没有结束")

	want := []string{"running", Failed, "retry_wait", "running", Failed, DeadLetter}
	numbers := []float64{1, 1, 1, 2, 2, 2}
	lifecycle := make([]map[string]any, 0, len(want))
	for _, line := range strings.Split(strings.TrimSpace(output.String()), "\n") {
		var event map[string]any
		if err := json.Unmarshal([]byte(line), &event); err != nil {
			gradeFail(t, "这行无法按 JSON 字段读取", "结构化日志", line)
		}
		status, _ := event["status"].(string)
		switch status {
		case "running", Failed, "retry_wait", DeadLetter:
			lifecycle = append(lifecycle, event)
		}
	}
	if len(lifecycle) != len(want) {
		gradeFail(t, "日志缺少状态记录或重复记录了状态", want, lifecycle)
	}
	for i, event := range lifecycle {
		if event["status"] != want[i] || event["attempt"] != numbers[i] {
			gradeFail(t, "日志的状态与尝试号对不上", fmt.Sprintf("第 %.0f 次，%s", numbers[i], want[i]), event)
		}
		if event["runId"] != job.RunID || event["jobId"] != job.JobID || event["executionId"] != job.ExecutionID || event["traceId"] != job.TraceID {
			gradeFail(t, "日志无法按运行、工单任务、执行轮次和追踪标识关联", job, event)
		}
		if want[i] != "running" && event["reason"] != gradeUnavailable.Error() {
			gradeFail(t, "失败有关的日志缺少原因", gradeUnavailable.Error(), event)
		}
	}
}
