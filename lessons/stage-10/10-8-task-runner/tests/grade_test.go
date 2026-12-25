package runner

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"slices"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"
	"unicode/utf8"

	"mll.local/lessonkit"
)

// gradeLimit 是正常情况下毫秒级就会发生的事，最多等多久。
const gradeLimit = 5 * time.Second

// gradeCallLimit 是 Submit、Get 这种马上返回的调用最多等多久。
// 这里死锁的话每条用例都会等满，所以比 gradeLimit 短。
const gradeCallLimit = 3 * time.Second

func gradeConfig(workers int) Config {
	return Config{
		Workers: workers, QueueLimit: 1000, MaxAttempts: 3, AttemptTimeout: time.Minute,
		Backoff: func(int) time.Duration { return time.Millisecond },
	}
}

func newGradeRunner(t *testing.T, config Config, worker Worker) *Runner {
	t.Helper()
	r, err := New(config, worker)
	lessonkit.NoError(t, "配置正确时，New 不应当出错", err)
	if r == nil {
		lessonkit.Fail(t, "New 没有返回执行器", "*Runner", "nil")
	}
	// 用例结束时让执行器停下来，不留下 goroutine。关闭是否正确由专门的用例检查，这里不管结果
	t.Cleanup(func() {
		done := make(chan struct{})
		go func() {
			defer close(done)
			ctx, cancel := context.WithCancel(context.Background())
			cancel()
			_ = r.Shutdown(ctx)
		}()
		patience := 2 * time.Second
		if t.Failed() {
			patience = 100 * time.Millisecond // 多半已经死锁，不必再等
		}
		select {
		case <-done:
		case <-time.After(patience):
		}
	})
	return r
}

func gradeSubmit(t *testing.T, r *Runner, title string) Job {
	t.Helper()
	var job Job
	var err error
	lessonkit.Within(t, gradeCallLimit, "Submit 应当马上返回，不等任务执行", func() {
		job, err = r.Submit(Plan{Title: title, Scenario: "normal"})
	})
	lessonkit.NoError(t, fmt.Sprintf("提交任务「%s」不应当出错", title), err)
	if job.ID == "" {
		lessonkit.Fail(t, "Submit 返回的任务没有 ID", "ID 不是空字符串", "空字符串")
	}
	return job
}

func gradeGet(t *testing.T, r *Runner, id string) Job {
	t.Helper()
	var job Job
	var err error
	lessonkit.Within(t, gradeCallLimit, "Get 应当马上返回", func() { job, err = r.Get(id) })
	lessonkit.NoError(t, fmt.Sprintf("查询提交过的任务 %q 不应当出错", id), err)
	return job
}

// gradeHistory 返回任务依次到过的状态。
func gradeHistory(job Job) []JobStatus {
	var statuses []JobStatus
	for _, event := range job.Events {
		statuses = append(statuses, event.Status)
	}
	return statuses
}

func gradeStatus(t *testing.T, r *Runner, id, note string, want JobStatus) Job {
	t.Helper()
	var job Job
	lessonkit.Eventually(t, gradeLimit, note, "状态是 "+string(want), func() (bool, any) {
		job = gradeGet(t, r, id)
		return job.Status == want, fmt.Sprintf("状态是 %s，经过了 %v", job.Status, gradeHistory(job))
	})
	return job
}

func gradeSucceed(context.Context, Work) Outcome {
	return Outcome{Status: AttemptSucceeded, Message: "好了"}
}

// gradeGate 是由用例控制的 worker：每次尝试先登记，再停下来，等用例给出结果或 ctx 结束。
type gradeGate struct {
	mu      sync.Mutex
	started []string // 按启动顺序记「标题#尝试号」
	active  int
	peak    int
	results map[string]chan Outcome
}

func newGradeGate() *gradeGate { return &gradeGate{results: map[string]chan Outcome{}} }

func gradeKey(title string, attempt int) string { return fmt.Sprintf("%s#%d", title, attempt) }

func (g *gradeGate) result(key string) chan Outcome {
	g.mu.Lock()
	defer g.mu.Unlock()
	if g.results[key] == nil {
		g.results[key] = make(chan Outcome, 1)
	}
	return g.results[key]
}

func (g *gradeGate) work(ctx context.Context, work Work) Outcome {
	key := gradeKey(work.Title, work.Attempt)
	g.mu.Lock()
	g.started = append(g.started, key)
	g.active++
	g.peak = max(g.peak, g.active)
	g.mu.Unlock()
	defer func() {
		g.mu.Lock()
		g.active--
		g.mu.Unlock()
	}()
	select {
	case outcome := <-g.result(key):
		return outcome
	case <-ctx.Done():
		return Outcome{Status: AttemptCancelled, Message: "收到取消信号"}
	}
}

func (g *gradeGate) order() []string {
	g.mu.Lock()
	defer g.mu.Unlock()
	return slices.Clone(g.started)
}

func (g *gradeGate) most() int {
	g.mu.Lock()
	defer g.mu.Unlock()
	return g.peak
}

func (g *gradeGate) finish(title string, attempt int, status AttemptStatus) {
	g.result(gradeKey(title, attempt)) <- Outcome{Status: status, Message: "判题给出的结果"}
}

func (g *gradeGate) waitStarted(t *testing.T, note, title string, attempt int) {
	t.Helper()
	key := gradeKey(title, attempt)
	lessonkit.Eventually(t, gradeLimit, note, "启动了「标题#尝试号」为 "+key+" 的尝试", func() (bool, any) {
		order := g.order()
		return slices.Contains(order, key), fmt.Sprintf("启动过的尝试是 %v", order)
	})
}

func gradeShutdown(t *testing.T, r *Runner) {
	t.Helper()
	var err error
	lessonkit.Within(t, gradeLimit, "没有执行中的任务时，Shutdown 应当马上返回", func() {
		err = r.Shutdown(context.Background())
	})
	lessonkit.NoError(t, "没有执行中的任务时，Shutdown 不应当出错", err)
}

// 第 1 步

func TestConfig(t *testing.T) {
	good := gradeConfig(1)
	r, err := New(good, gradeSucceed)
	lessonkit.NoError(t, "配置正确时，New 不应当出错", err)
	if r == nil {
		lessonkit.Fail(t, "New 没有返回执行器", "*Runner", "nil")
	}
	for _, c := range []struct {
		note   string
		change func(*Config)
	}{
		{"Workers 是 0", func(c *Config) { c.Workers = 0 }},
		{"Workers 是 -1", func(c *Config) { c.Workers = -1 }},
		{"QueueLimit 是 0", func(c *Config) { c.QueueLimit = 0 }},
		{"MaxAttempts 是 0", func(c *Config) { c.MaxAttempts = 0 }},
		{"AttemptTimeout 是 0", func(c *Config) { c.AttemptTimeout = 0 }},
	} {
		config := good
		c.change(&config)
		_, err := New(config, gradeSucceed)
		lessonkit.ErrorIs(t, c.note+" 时，New 应当拒绝", err, ErrConfig)
	}
	_, err = New(good, nil)
	lessonkit.ErrorIs(t, "worker 是 nil 时，New 应当拒绝", err, ErrConfig)
	// 不填 Backoff 和 Logger 是允许的
	good.Backoff = nil
	_, err = New(good, gradeSucceed)
	lessonkit.NoError(t, "不填 Backoff 和 Logger 时，New 应当使用默认值", err)
}

func TestSubmit(t *testing.T) {
	gate := newGradeGate()
	r := newGradeRunner(t, gradeConfig(2), gate.work)
	job := gradeSubmit(t, r, "周报")
	lessonkit.Equal(t, "Submit 返回的任务标题不对", "周报", job.Title)
	other := gradeSubmit(t, r, "月报")
	if same := gradeSubmit(t, r, "周报"); other.ID == job.ID || same.ID == job.ID {
		lessonkit.Fail(t, "两个任务的 ID 相同", "每个任务有自己的 ID，标题一样也不例外", "都是 "+job.ID)
	}
	gate.waitStarted(t, "提交后任务应当在后台开始执行", "周报", 1)
	running := gradeStatus(t, r, job.ID, "任务正在执行时，Get 应当看得到", StatusRunning)
	lessonkit.Equal(t, "执行第一次时，Attempt 应当是 1", 1, running.Attempt)

	gate.finish("周报", 1, AttemptSucceeded)
	done := gradeStatus(t, r, job.ID, "worker 返回成功后，任务应当成功", StatusSucceeded)
	lessonkit.Equal(t, "任务经过的状态不对", []JobStatus{StatusQueued, StatusRunning, StatusSucceeded}, gradeHistory(done))
	for i, event := range done.Events {
		lessonkit.Equal(t, "事件的 Seq 应当从 1 开始连续递增", i+1, event.Seq)
	}
	lessonkit.Equal(t, "先前拿到的快照不应当跟着任务变化", StatusRunning, running.Status)
	lessonkit.Equal(t, "先前拿到的快照里，事件不应当变多", 2, len(running.Events))
	if len(done.Events) > 0 {
		done.Events[0].Message = "外面改的"
		if gradeGet(t, r, job.ID).Events[0].Message == "外面改的" {
			lessonkit.Fail(t, "改动 Get 返回的事件，执行器里的任务跟着变了", "Get 返回独立的快照", "两边共用一份 Events")
		}
	}
	_, err := r.Get("没有这个任务")
	lessonkit.ErrorIs(t, "查询不存在的任务，应当返回 ErrNotFound", err, ErrNotFound)
	gradeBlockedLog(t)
}

// gradeStuckWriter 冒充没有人读的日志管道：放行之前，写日志的人一直卡住。
type gradeStuckWriter struct{ release chan struct{} }

func (w gradeStuckWriter) Write(p []byte) (int, error) {
	<-w.release
	return len(p), nil
}

// gradeBlockedLog 检查日志写不出去时，提交和查询照常工作。
func gradeBlockedLog(t *testing.T) {
	t.Helper()
	stuck := gradeStuckWriter{make(chan struct{})}
	defer close(stuck.release)
	gate := newGradeGate()
	config := gradeConfig(1)
	config.Logger = slog.New(slog.NewTextHandler(stuck, nil))
	r := newGradeRunner(t, config, gate.work)
	const note = "日志写不出去时（没有人读日志管道），"
	var job Job
	var err error
	lessonkit.Within(t, gradeCallLimit, note+"Submit 也应当马上返回", func() {
		job, err = r.Submit(Plan{Title: "周报", Scenario: "normal"})
	})
	lessonkit.NoError(t, note+"Submit 不应当出错", err)
	gate.finish("周报", 1, AttemptSucceeded)
	lessonkit.Within(t, gradeCallLimit, note+"Get 也应当马上返回", func() { _, err = r.Get(job.ID) })
	lessonkit.NoError(t, note+"Get 不应当出错", err)
	gradeStatus(t, r, job.ID, note+"任务也应当照常做完", StatusSucceeded)
}

func TestLimit(t *testing.T) {
	gate := newGradeGate()
	const workers, total = 3, 9
	r := newGradeRunner(t, gradeConfig(workers), gate.work)
	var ids []string
	for i := range total {
		ids = append(ids, gradeSubmit(t, r, strconv.Itoa(i)).ID)
	}
	for i := range workers {
		gate.waitStarted(t, "名额够的时候，任务应当同时开始", strconv.Itoa(i), 1)
	}
	for next := workers; next <= total; next++ {
		running, queued := 0, 0
		for _, id := range ids {
			switch gradeGet(t, r, id).Status {
			case StatusRunning:
				running++
			case StatusQueued:
				queued++
			}
		}
		if running > workers {
			lessonkit.Fail(t, "同时执行的任务超过了 Workers", "最多 3 个", fmt.Sprintf("%d 个是 running，%d 个是 queued", running, queued))
		}
		if next == total {
			break
		}
		time.Sleep(10 * time.Millisecond) // 超发的话，给它一点时间露出来
		want := make([]string, 0, next)
		for i := range next {
			want = append(want, gradeKey(strconv.Itoa(i), 1))
		}
		got := gate.order()
		slices.Sort(got)
		lessonkit.Equal(t, "启动过的任务应当正好是最早提交的这些", want, got)
		gate.finish(strconv.Itoa(next-workers), 1, AttemptSucceeded)
		gate.waitStarted(t, "有任务结束后，应当按提交顺序补上下一个", strconv.Itoa(next), 1)
	}
	if peak := gate.most(); peak > workers {
		lessonkit.Fail(t, "同时执行的任务超过了 Workers", "最多 3 个", fmt.Sprintf("最多时有 %d 个", peak))
	}
	for i := total - workers; i < total; i++ {
		gate.finish(strconv.Itoa(i), 1, AttemptSucceeded)
	}
	for _, id := range ids {
		gradeStatus(t, r, id, "放行之后，每个任务都应当成功", StatusSucceeded)
	}
}

func TestQueueLimit(t *testing.T) {
	gate := newGradeGate()
	config := gradeConfig(1)
	config.QueueLimit = 3
	r := newGradeRunner(t, config, gate.work)
	first := gradeSubmit(t, r, "0")
	gradeSubmit(t, r, "1")
	gradeSubmit(t, r, "2")
	gate.waitStarted(t, "第一个任务应当开始执行", "0", 1)

	_, err := r.Submit(Plan{Title: "3", Scenario: "normal"})
	lessonkit.ErrorIs(t, "1 个执行、2 个排队，已经有 3 个未完成的任务，第 4 个应当被拒绝", err, ErrQueueFull)

	gate.finish("0", 1, AttemptSucceeded)
	gradeStatus(t, r, first.ID, "worker 返回成功后，任务应当成功", StatusSucceeded)
	gradeSubmit(t, r, "3")
	_, err = r.Submit(Plan{Title: "4", Scenario: "normal"})
	lessonkit.ErrorIs(t, "又有 3 个未完成的任务了，应当再次拒绝", err, ErrQueueFull)
}

// 第 2 步

func TestTimeout(t *testing.T) {
	config := gradeConfig(1)
	config.MaxAttempts, config.AttemptTimeout = 1, 50*time.Millisecond
	seen := make(chan error, 2)
	r := newGradeRunner(t, config, func(ctx context.Context, work Work) Outcome {
		select {
		case <-ctx.Done():
			seen <- ctx.Err()
		case <-time.After(gradeLimit):
			seen <- nil
		}
		return Outcome{Status: AttemptSucceeded, Message: "其实已经超时了"}
	})
	job := gradeSubmit(t, r, "慢任务")
	var err error
	lessonkit.Within(t, 2*gradeLimit, "worker 一直没有返回", func() { err = <-seen })
	lessonkit.ErrorIs(t, "AttemptTimeout 是 50 毫秒，到时间后 worker 的 ctx 应当因为到期而结束", err, context.DeadlineExceeded)
	gradeStatus(t, r, job.ID, "超时之后才返回的成功不算数：MaxAttempts 是 1，任务应当进入 dead_letter", StatusDeadLetter)

	outcome := executeAttempt(context.Background(), 20*time.Millisecond, func(ctx context.Context, _ Work) Outcome {
		<-ctx.Done()
		return Outcome{Status: AttemptFailed}
	}, Work{Attempt: 1})
	lessonkit.Equal(t, "超过 timeout 时，executeAttempt 的 Status 不对", AttemptTimedOut, outcome.Status)

	parent, cancel := context.WithCancel(context.Background())
	outcome = executeAttempt(parent, time.Minute, func(ctx context.Context, _ Work) Outcome {
		cancel()
		<-ctx.Done()
		return Outcome{Status: AttemptSucceeded}
	}, Work{Attempt: 1})
	lessonkit.Equal(t, "parent 被取消时，executeAttempt 的 Status 不对", AttemptCancelled, outcome.Status)

	outcome = executeAttempt(context.Background(), time.Minute, gradeSucceed, Work{Attempt: 1})
	lessonkit.Equal(t, "没有超时也没有取消时，应当原样返回 worker 的结果", Outcome{Status: AttemptSucceeded, Message: "好了"}, outcome)
}

// gradePanicText 是 worker panic 时带的内容，只能出现在日志里。
const gradePanicText = "grade-secret-42 at 10.0.0.7:5432"

// gradePanicWorker 遇到「坏任务」就 panic，其他的直接成功。
func gradePanicWorker(_ context.Context, work Work) Outcome {
	if work.Title == "坏任务" {
		panic(errors.New(gradePanicText))
	}
	return Outcome{Status: AttemptSucceeded}
}

// gradeNoPanicText 检查调用方拿到的内容里没有 panic 的原文和调用栈。
func gradeNoPanicText(t *testing.T, where, text string) {
	t.Helper()
	for _, secret := range []string{"grade-secret-42", "10.0.0.7", "gradePanicWorker", ".go:", "goroutine "} {
		if strings.Contains(text, secret) {
			lessonkit.Fail(t, where+"出现了「"+secret+"」：panic 的原文和调用栈发给了调用方",
				"一句固定的说明，原文和调用栈只写进日志", fmt.Sprintf("%.300s", text))
		}
	}
}

func TestPanic(t *testing.T) {
	output := &gradeOutput{}
	config := gradeConfig(1)
	config.MaxAttempts = 2 // 重试一次，再进死信，两种事件都有
	config.Logger = slog.New(slog.NewJSONHandler(output, nil))
	r := newGradeRunner(t, config, gradePanicWorker)
	bad := gradeSubmit(t, r, "坏任务")
	good := gradeSubmit(t, r, "好任务")
	job := gradeStatus(t, r, bad.ID, "worker panic 应当算这一次尝试失败", StatusDeadLetter)
	gradeNoPanicText(t, "worker panic 之后，任务的 Message 里", job.Message)
	for _, event := range job.Events {
		gradeNoPanicText(t, "worker panic 之后，"+string(event.Status)+" 事件的 Message 里", event.Message)
	}
	gradeStatus(t, r, good.ID, "一个任务 panic 之后，名额应当让给下一个任务", StatusSucceeded)

	gradePanicLog(t, output, bad.ID)

	long := "xx" + strings.Repeat("长", 100_000) // 开头多两个字节，按字节硬切会切坏汉字
	for _, c := range []struct {
		note   string
		worker Worker
	}{
		{"worker 返回了 30 万字节的 Message", func(context.Context, Work) Outcome {
			return Outcome{Status: AttemptSucceeded, Message: long}
		}},
		{"worker 失败时返回了 30 万字节的 Message", func(context.Context, Work) Outcome {
			return Outcome{Status: AttemptFailed, Message: long}
		}},
	} {
		message := executeAttempt(context.Background(), time.Minute, c.worker, Work{Attempt: 1}).Message
		if len(message) > MaxMessage || len(message) < MaxMessage/2 {
			lessonkit.Fail(t, c.note+"，executeAttempt 应当截短它", fmt.Sprintf("留下开头，最多 %d 字节", MaxMessage), fmt.Sprintf("%d 字节", len(message)))
		}
		if !utf8.ValidString(message) {
			lessonkit.Fail(t, c.note+"，截短时切坏了一个汉字", "在两个字之间切开", fmt.Sprintf("结尾是 %q", message[len(message)-4:]))
		}
	}
}

// gradeOutput 收下日志，可以一边写一边读。
type gradeOutput struct {
	mu   sync.Mutex
	text strings.Builder
}

func (o *gradeOutput) Write(p []byte) (int, error) {
	o.mu.Lock()
	defer o.mu.Unlock()
	return o.text.Write(p)
}

func (o *gradeOutput) String() string {
	o.mu.Lock()
	defer o.mu.Unlock()
	return o.text.String()
}

// gradePanicLog 检查日志里查得到 panic 的原文、调用栈和是哪个任务。
func gradePanicLog(t *testing.T, output *gradeOutput, id string) {
	t.Helper()
	lessonkit.Eventually(t, gradeCallLimit, "worker panic 之后，日志里查不到原因", "有一行同时带着任务 ID "+id+" 和 panic 的原文", func() (bool, any) {
		log := output.String()
		for _, line := range strings.Split(log, "\n") {
			if strings.Contains(line, "grade-secret-42") && strings.Contains(line, `"`+id+`"`) {
				return true, ""
			}
		}
		return false, fmt.Sprintf("日志是 %.600s", log)
	})
	lessonkit.Eventually(t, gradeCallLimit, "日志里没有 panic 的调用栈，不知道是哪一行出的错", "有 debug.Stack() 的内容，里面有出错的函数名 gradePanicWorker", func() (bool, any) {
		log := output.String()
		return strings.Contains(log, "gradePanicWorker"), fmt.Sprintf("日志是 %.600s", log)
	})
}

// 第 3 步

func TestRetry(t *testing.T) {
	gate := newGradeGate()
	r := newGradeRunner(t, gradeConfig(1), gate.work)
	lucky, unlucky := gradeSubmit(t, r, "第二次成功"), gradeSubmit(t, r, "总是失败")
	gate.finish("第二次成功", 1, AttemptFailed)
	gate.finish("第二次成功", 2, AttemptSucceeded)
	for attempt := range 3 {
		gate.finish("总是失败", attempt+1, AttemptFailed)
	}
	job := gradeStatus(t, r, lucky.ID, "第一次失败、第二次成功的任务应当成功", StatusSucceeded)
	lessonkit.Equal(t, "第二次才成功的任务，Attempt 应当是 2", 2, job.Attempt)
	statuses := gradeHistory(job)
	if !slices.Contains(statuses, StatusRetryWait) {
		lessonkit.Fail(t, "两次尝试之间应当经过 retry_wait", "状态里有 retry_wait", fmt.Sprint(statuses))
	}
	job = gradeStatus(t, r, unlucky.ID, "MaxAttempts 是 3，三次都失败的任务应当进入 dead_letter", StatusDeadLetter)
	lessonkit.Equal(t, "做满三次后，Attempt 应当是 3", 3, job.Attempt)
	var attempts []string
	for _, key := range gate.order() {
		if strings.HasPrefix(key, "总是失败") {
			attempts = append(attempts, key)
		}
	}
	lessonkit.Equal(t, "worker 收到的尝试号不对", []string{"总是失败#1", "总是失败#2", "总是失败#3"}, attempts)
}

func TestBackoff(t *testing.T) {
	const wait = 200 * time.Millisecond
	var mu sync.Mutex
	var asked []int
	var firstEnd, secondStart time.Time
	config := gradeConfig(1)
	config.Backoff = func(attempt int) time.Duration {
		mu.Lock()
		defer mu.Unlock()
		asked = append(asked, attempt)
		return wait
	}
	r := newGradeRunner(t, config, func(_ context.Context, work Work) Outcome {
		mu.Lock()
		defer mu.Unlock()
		if work.Attempt == 1 {
			firstEnd = time.Now()
			return Outcome{Status: AttemptFailed}
		}
		secondStart = time.Now()
		return Outcome{Status: AttemptSucceeded}
	})
	job := gradeSubmit(t, r, "会失败")
	gradeStatus(t, r, job.ID, "第二次成功的任务应当成功", StatusSucceeded)
	mu.Lock()
	lessonkit.Equal(t, "第 1 次失败后，应当用 Backoff(1) 问要等多久", []int{1}, slices.Compact(asked))
	if gap := secondStart.Sub(firstEnd); gap < wait {
		lessonkit.Fail(t, "没有等够 Backoff 返回的时间就重试了", "两次尝试之间至少隔 200 毫秒", fmt.Sprintf("只隔了 %v", gap.Round(time.Millisecond)))
	}
	mu.Unlock()

	// 等待时间长到用例里等不完：占着名额等的写法，后面的任务永远轮不到
	config = gradeConfig(1)
	config.Backoff = func(int) time.Duration { return time.Hour }
	gate := newGradeGate()
	r = newGradeRunner(t, config, gate.work)
	waiting := gradeSubmit(t, r, "要等很久")
	gate.finish("要等很久", 1, AttemptFailed)
	other := gradeSubmit(t, r, "别的任务")
	gate.finish("别的任务", 1, AttemptSucceeded)
	gradeStatus(t, r, other.ID, "Workers 是 1，前一个任务等待重试时，应当把名额让给后面的任务", StatusSucceeded)
	gradeStatus(t, r, waiting.ID, "失败之后、下一次开始之前，状态应当是 retry_wait", StatusRetryWait)
	gradeRetryBackoff(t)
}

func gradeRetryBackoff(t *testing.T) {
	t.Helper()
	for _, c := range []struct {
		attempt int
		want    time.Duration
	}{
		{1, 500 * time.Millisecond}, {2, time.Second}, {3, 2 * time.Second}, {4, 4 * time.Second},
		{5, 8 * time.Second}, {6, 8 * time.Second}, {40, 8 * time.Second}, {200, 8 * time.Second},
	} {
		lessonkit.Equal(t, fmt.Sprintf("RetryBackoff(%d) 不对", c.attempt), c.want, RetryBackoff(c.attempt))
	}
}

// 第 4 步

func gradeCancel(t *testing.T, r *Runner, id string) Job {
	t.Helper()
	var job Job
	var err error
	lessonkit.Within(t, gradeLimit, "Cancel 应当马上返回，不等 worker", func() { job, err = r.Cancel(id) })
	lessonkit.NoError(t, "取消没有结束的任务不应当出错", err)
	return job
}

func TestCancelWaiting(t *testing.T) {
	// 排队中：名额空出来和取消几乎同时发生，跑很多轮，漏掉检查的写法一定会露出来
	for round := range 40 {
		gate := newGradeGate()
		r := newGradeRunner(t, gradeConfig(1), gate.work)
		gradeSubmit(t, r, "占名额")
		victim := gradeSubmit(t, r, "被取消")
		gate.waitStarted(t, "第一个任务应当开始执行", "占名额", 1)
		job := gradeCancel(t, r, victim.ID)
		lessonkit.Equal(t, "取消排队中的任务，返回的状态应当是 cancelled", StatusCancelled, job.Status)
		gate.finish("被取消", 1, AttemptSucceeded) // 万一启动了，也不要堵住后面的任务
		gate.finish("占名额", 1, AttemptSucceeded)
		last := gradeSubmit(t, r, "后来的")
		gate.finish("后来的", 1, AttemptSucceeded)
		gradeStatus(t, r, last.ID, "取消一个任务之后，后面的任务应当照常执行", StatusSucceeded)
		if order := gate.order(); slices.Contains(order, gradeKey("被取消", 1)) {
			lessonkit.Fail(t, "Cancel 已经返回，排队中的任务还是启动了",
				"只启动「占名额」和「后来的」", fmt.Sprintf("第 %d 轮启动了 %v", round+1, order))
		}
	}

	// 等待重试：机器很慢时，可能还没来得及取消，等待就结束了，那就加长等待再来一次。加到好几秒仍然赶不上，说明没有等
	for wait := 30 * time.Millisecond; !gradeCancelRetry(t, wait); wait *= 3 {
		if wait > gradeLimit {
			lessonkit.Fail(t, "Backoff 返回了好几秒，用例还是没赶上在等待重试时取消", "等够时间再重试", "任务马上开始了下一次")
		}
	}
	gradeCancelAtTimer(t)
}

// gradeHeld 返回一个 Backoff：第 1 次给出 first，第 2 次停住，直到用例放行。
// 执行器多半拿着锁调用 Backoff，停住期间别人都在等锁，用例就能排好它们拿到锁的先后。
// 不拿着锁调用的写法不受影响，用例照样成立。
func gradeHeld(first time.Duration) (backoff func(int) time.Duration, entered, release chan struct{}) {
	entered, release = make(chan struct{}), make(chan struct{})
	var mu sync.Mutex
	calls := 0
	return func(int) time.Duration {
		mu.Lock()
		calls++
		call := calls
		mu.Unlock()
		switch call {
		case 1:
			return first
		case 2:
			close(entered)
			<-release
		}
		return time.Millisecond
	}, entered, release
}

// gradeCancelAtTimer 让 Cancel 先等锁，定时器随后到点：Stop 已经拦不住，只能靠拿到锁之后再看状态。
func gradeCancelAtTimer(t *testing.T) {
	t.Helper()
	const wait = 200 * time.Millisecond
	config := gradeConfig(2)
	backoff, entered, release := gradeHeld(wait)
	config.Backoff = backoff
	gate := newGradeGate()
	r := newGradeRunner(t, config, gate.work)
	victim, holder := gradeSubmit(t, r, "被取消"), gradeSubmit(t, r, "占着锁")
	gate.waitStarted(t, "两个任务应当开始执行", "占着锁", 1)
	gate.finish("被取消", 1, AttemptFailed)
	lessonkit.Eventually(t, gradeLimit, "第一次失败后应当等待重试", "经过 retry_wait", func() (bool, any) {
		history := gradeHistory(gradeGet(t, r, victim.ID))
		return slices.Contains(history, StatusRetryWait), fmt.Sprintf("经过了 %v", history)
	})
	gate.finish("占着锁", 1, AttemptFailed)
	gate.finish("占着锁", 2, AttemptSucceeded)
	lessonkit.Within(t, gradeLimit, "失败之后，应当用 Backoff 问要等多久", func() { <-entered })
	var cancelled Job
	var err error
	done := make(chan struct{})
	go func() {
		defer close(done)
		cancelled, err = r.Cancel(victim.ID)
	}()
	time.Sleep(wait + 50*time.Millisecond) // 定时器在这期间到点，它的函数排在 Cancel 后面等锁
	close(release)
	lessonkit.Within(t, gradeLimit, "Cancel 应当马上返回，不等 worker", func() { <-done })
	lessonkit.NoError(t, "取消没有结束的任务不应当出错", err)
	gradeStatus(t, r, holder.ID, "取消一个任务之后，后面的任务应当照常重试", StatusSucceeded)
	time.Sleep(20 * time.Millisecond)
	lessonkit.Equal(t, "取消和定时器到点同时发生：Cancel 返回之后，任务又变化了",
		gradeHistory(cancelled), gradeHistory(gradeGet(t, r, victim.ID)))
}

// gradeCancelRetry 在等待重试时取消任务，检查等待结束后它不再启动。没赶上取消时返回 false。
func gradeCancelRetry(t *testing.T, wait time.Duration) bool {
	t.Helper()
	config := gradeConfig(1)
	config.Backoff = func(int) time.Duration { return wait }
	gate := newGradeGate()
	r := newGradeRunner(t, config, gate.work)
	victim := gradeSubmit(t, r, "被取消")
	gate.finish("被取消", 1, AttemptFailed)
	lessonkit.Eventually(t, gradeLimit, "第一次失败后应当等待重试", "经过 retry_wait", func() (bool, any) {
		history := gradeHistory(gradeGet(t, r, victim.ID))
		return slices.Contains(history, StatusRetryWait), fmt.Sprintf("经过了 %v", history)
	})
	job := gradeCancel(t, r, victim.ID)
	if history := gradeHistory(job); len(history) != 4 || history[2] != StatusRetryWait {
		return false
	}
	// 后来的任务也失败一次：它的等待一样长、开始得更晚，它第二次启动时，前一个任务的等待早就结束了
	gate.finish("被取消", 2, AttemptSucceeded)
	last := gradeSubmit(t, r, "后来的")
	gate.finish("后来的", 1, AttemptFailed)
	gate.finish("后来的", 2, AttemptSucceeded)
	gradeStatus(t, r, last.ID, "取消一个任务之后，后面的任务应当照常重试", StatusSucceeded)
	if order := gate.order(); slices.Contains(order, gradeKey("被取消", 2)) {
		lessonkit.Fail(t, "Cancel 已经返回，等待重试的任务还是启动了下一次", "「被取消」只启动过一次", fmt.Sprintf("启动了 %v", order))
	}
	lessonkit.Equal(t, "等待重试的任务被取消后，状态应当一直是 cancelled", StatusCancelled, gradeGet(t, r, victim.ID).Status)
	return true
}

func TestCancelRunning(t *testing.T) {
	stopped := make(chan error, 1)
	entered := make(chan struct{}, 1)
	r := newGradeRunner(t, gradeConfig(2), func(ctx context.Context, work Work) Outcome {
		if work.Title == "别的任务" {
			time.Sleep(20 * time.Millisecond)
			if ctx.Err() != nil {
				return Outcome{Status: AttemptFailed, Message: "别的任务也被取消了"}
			}
			return Outcome{Status: AttemptSucceeded}
		}
		entered <- struct{}{}
		select {
		case <-ctx.Done():
			stopped <- ctx.Err()
		case <-time.After(gradeLimit):
			stopped <- nil
		}
		return Outcome{Status: AttemptFailed, Message: "被打断了"}
	})
	victim := gradeSubmit(t, r, "被取消")
	lessonkit.Within(t, gradeLimit, "任务没有开始执行", func() { <-entered })
	other := gradeSubmit(t, r, "别的任务")
	gradeCancel(t, r, victim.ID)
	var err error
	lessonkit.Within(t, 2*gradeLimit, "worker 一直没有返回", func() { err = <-stopped })
	lessonkit.ErrorIs(t, "取消执行中的任务，它的 ctx 应当被取消", err, context.Canceled)
	gradeStatus(t, r, victim.ID, "取消执行中的任务，状态应当变成 cancelled", StatusCancelled)
	gradeStatus(t, r, other.ID, "取消一个任务，不应当影响另一个", StatusSucceeded)
	time.Sleep(30 * time.Millisecond)
	job := gradeGet(t, r, victim.ID)
	lessonkit.Equal(t, "被取消的任务不应当再变化，也不重试",
		[]JobStatus{StatusQueued, StatusRunning, StatusCancelled}, gradeHistory(job))

	gradeCancel(t, r, victim.ID) // 重复取消不算错误
	_, err = r.Cancel(other.ID)
	lessonkit.ErrorIs(t, "取消已经成功的任务，应当返回 ErrFinished", err, ErrFinished)
	_, err = r.Cancel("没有这个任务")
	lessonkit.ErrorIs(t, "取消不存在的任务，应当返回 ErrNotFound", err, ErrNotFound)
	gradeCancelKeepsSlot(t)
}

// gradeCancelKeepsSlot 检查 worker 收尾期间，名额没有提前给别人。
func gradeCancelKeepsSlot(t *testing.T) {
	t.Helper()
	var mu sync.Mutex
	active, peak := 0, 0
	entered := make(chan struct{}, 1)
	release := make(chan struct{})
	r := newGradeRunner(t, gradeConfig(1), func(_ context.Context, work Work) Outcome {
		mu.Lock()
		active++
		peak = max(peak, active)
		mu.Unlock()
		if work.Title == "收尾很慢" { // 不理会 ctx，直到用例放行
			entered <- struct{}{}
			<-release
		}
		mu.Lock()
		defer mu.Unlock()
		active--
		return Outcome{Status: AttemptSucceeded}
	})
	victim := gradeSubmit(t, r, "收尾很慢")
	lessonkit.Within(t, gradeLimit, "任务没有开始执行", func() { <-entered })
	next := gradeSubmit(t, r, "下一个")
	gradeCancel(t, r, victim.ID)
	time.Sleep(30 * time.Millisecond) // 提前让出名额的话，给它一点时间露出来
	early := gradeGet(t, r, next.ID).Status
	close(release)
	gradeStatus(t, r, next.ID, "worker 返回后，应当把名额让给下一个任务", StatusSucceeded)
	mu.Lock()
	defer mu.Unlock()
	if early != StatusQueued || peak > 1 {
		lessonkit.Fail(t, "被取消的 worker 还没有返回，它的名额就给了别人", "Workers 是 1，同一时刻只有一个 worker 在执行",
			fmt.Sprintf("下一个任务已经是 %s，最多时有 %d 个 worker 在执行", early, peak))
	}
	lessonkit.Equal(t, "取消之后才返回的成功不算数", StatusCancelled, gradeGet(t, r, victim.ID).Status)
}

func TestConcurrent(t *testing.T) {
	const workers, clients, each = 4, 8, 25
	var mu sync.Mutex
	active, peak := 0, 0
	r := newGradeRunner(t, gradeConfig(workers), func(ctx context.Context, work Work) Outcome {
		mu.Lock()
		active++
		peak = max(peak, active)
		mu.Unlock()
		defer func() {
			mu.Lock()
			active--
			mu.Unlock()
		}()
		select {
		case <-ctx.Done():
		case <-time.After(500 * time.Microsecond):
		}
		if strings.HasSuffix(work.Title, "3") && work.Attempt < 3 {
			return Outcome{Status: AttemptFailed}
		}
		return Outcome{Status: AttemptSucceeded}
	})
	ids := make(chan string, clients*each)
	problems := make(chan error, clients*each)
	lessonkit.Within(t, gradeLimit, "8 个 goroutine 同时提交、查询、取消，一直没有做完", func() {
		var wg sync.WaitGroup
		for client := range clients {
			wg.Add(1)
			go func() {
				defer wg.Done()
				for i := range each {
					job, err := r.Submit(Plan{Title: fmt.Sprintf("%d-%d", client, i), Scenario: "normal"})
					if err != nil {
						continue
					}
					ids <- job.ID
					if _, err := r.Get(job.ID); err != nil {
						continue
					}
					if i%3 == 0 {
						// 可能已经结束，返回 ErrFinished 是对的
						if _, err := r.Cancel(job.ID); err != nil && !errors.Is(err, ErrFinished) {
							problems <- err
						}
					}
				}
			}()
		}
		wg.Wait()
	})
	close(ids)
	select {
	case err := <-problems:
		lessonkit.Fail(t, "取消提交过的任务时出错了", "没有错误，或 ErrFinished", err)
	default:
	}
	seen := map[string]bool{}
	for id := range ids {
		if seen[id] {
			lessonkit.Fail(t, "同时提交时，两个任务拿到了同一个 ID", "ID 不重复", "重复的 ID："+id)
		}
		seen[id] = true
	}
	lessonkit.Equal(t, "提交成功的任务数不对", clients*each, len(seen))
	for id := range seen {
		lessonkit.Eventually(t, gradeLimit, "每个任务最后都应当到达终态", "succeeded、cancelled 或 dead_letter", func() (bool, any) {
			job := gradeGet(t, r, id)
			return job.Status.Finished(), fmt.Sprintf("%s 是 %s，经过了 %v", id, job.Status, gradeHistory(job))
		})
	}
	for id := range seen {
		job := gradeGet(t, r, id)
		for i, event := range job.Events {
			if event.Status.Finished() != (i == len(job.Events)-1) {
				lessonkit.Fail(t, "终态之后任务还在变化", "终态只出现一次，而且是最后一个", fmt.Sprintf("%s 经过了 %v", id, gradeHistory(job)))
			}
		}
	}
	mu.Lock()
	defer mu.Unlock()
	if peak > workers {
		lessonkit.Fail(t, "同时执行的任务超过了 Workers", "最多 4 个", fmt.Sprintf("最多时有 %d 个", peak))
	}
	gradeBusyGet(t)
}

// gradeBusyGet 一边不停地查询，一边提交。查询不加锁的话，Go 发现同时读写 map 会直接退出，
// 所以没有竞态检测时也判得出来。
func gradeBusyGet(t *testing.T) {
	t.Helper()
	const jobs = 3000
	config := gradeConfig(4)
	config.QueueLimit = jobs + 1
	r := newGradeRunner(t, config, gradeSucceed)
	first := gradeSubmit(t, r, "一直被查询的")
	stop := make(chan struct{})
	var readers sync.WaitGroup
	for range 4 {
		readers.Add(1)
		go func() {
			defer readers.Done()
			for {
				select {
				case <-stop:
					return
				default:
					_, _ = r.Get(first.ID)
				}
			}
		}()
	}
	var err error
	lessonkit.Within(t, 2*gradeLimit, "4 个 goroutine 不停查询时，提交 3000 个任务一直没有做完", func() {
		for i := 0; i < jobs && err == nil; i++ {
			_, err = r.Submit(Plan{Title: "x", Scenario: "normal"})
		}
	})
	close(stop)
	readers.Wait()
	lessonkit.NoError(t, "一边查询一边提交，Submit 不应当出错", err)
}

// gradeTestLimit 是学习者的测试每一次最多运行多久。
const gradeTestLimit = 25 * time.Second

type gradeEdit struct{ file, old, replacement string }

// gradeReference 返回换进练习副本的参考实现，edits 把它改成有错的实现。
// 学习者可能多建了几个文件，里面的声明会和参考实现重复，所以换成空文件。
func gradeReference(t *testing.T, edits ...gradeEdit) map[string]string {
	t.Helper()
	dir := t.TempDir()
	files := map[string]string{}
	write := func(name, text string) {
		files[name] = filepath.Join(dir, name)
		if err := os.WriteFile(files[name], []byte(text), 0o644); err != nil {
			t.Fatalf("判题环境不能写临时文件：%v", err)
		}
	}
	own, err := filepath.Glob(filepath.Join(os.Getenv("LESSON_TARGET"), "*.go"))
	if err != nil {
		t.Fatalf("判题环境不能列出练习目录：%v", err)
	}
	for _, path := range own {
		if name := filepath.Base(path); !strings.HasSuffix(name, "_test.go") {
			write(name, "package runner\n")
		}
	}
	for _, name := range []string{"http.go", "log.go", "model.go", "runner.go", "scenario.go", "worker.go"} {
		data, err := os.ReadFile(filepath.Join("reference", name+".txt"))
		if err != nil {
			t.Fatalf("判题环境缺少参考实现：%v", err)
		}
		text := string(data)
		for _, edit := range edits {
			if edit.file != name {
				continue
			}
			if strings.Count(text, edit.old) != 1 {
				t.Fatalf("判题环境的参考实现里应当恰好有一处 %q", edit.old)
			}
			text = strings.Replace(text, edit.old, edit.replacement, 1)
		}
		write(name, text)
	}
	return files
}

// gradeCompiles 找出这种情况：学习者的测试在自己的目录里能编译，换上参考实现就不能，
// 多半是用了自己写的辅助函数或字段。自己的目录里也编译不过时，留给 LearnerTestsPass 说明。
func gradeCompiles(t *testing.T) {
	t.Helper()
	own := os.Getenv("LESSON_TARGET")
	dir := filepath.Join(t.TempDir(), "swapped")
	if err := os.CopyFS(dir, os.DirFS(own)); err != nil {
		t.Fatalf("判题环境不能复制练习目录：%v", err)
	}
	for name, source := range gradeReference(t) {
		data, err := os.ReadFile(source)
		if err == nil {
			err = os.WriteFile(filepath.Join(dir, name), data, 0o644)
		}
		if err != nil {
			t.Fatalf("判题环境不能替换 %s：%v", name, err)
		}
	}
	// 只做类型检查，不链接，比 go test 快。late 是到时还没有跑完，这时说不出能不能编译
	check := func(dir string) (report string, late bool, err error) {
		ctx, cancel := context.WithTimeout(context.Background(), gradeTestLimit)
		defer cancel()
		cmd := exec.CommandContext(ctx, "go", "vet", "-framepointer", ".")
		cmd.Dir = dir
		cmd.Env = append(os.Environ(), "GOWORK=off")
		out, err := lessonkit.RunCommand(cmd)
		return strings.TrimSpace(string(out)), err != nil && ctx.Err() != nil, err
	}
	swapped, swappedLate, err := check(dir)
	if err == nil {
		return
	}
	_, ownLate, err := check(own)
	switch {
	case swappedLate && ownLate:
		// 两次都没跑完，什么也没查出来，由 LearnerTestsPass 判断
	case swappedLate && err == nil, ownLate:
		// 只有一次跑完，比不出是不是换上参考实现才编译不过，不能说成测试写得不对
		actual := "到时还没有结果，已强制结束。可能是电脑正忙，等一会儿再判一次"
		if swapped != "" {
			actual += "\n换上判题的实现之后，go vet 已经报告的问题：\n" + swapped
		}
		lessonkit.Fail(t, "判题先用 go vet 检查你的测试能不能编译，它没有在限时内跑完",
			fmt.Sprintf("%g 秒内跑完", gradeTestLimit.Seconds()), actual)
	case err == nil:
		lessonkit.Fail(t, "判题会把 runner.go、worker.go、http.go 换成自己的实现再运行你的测试，换上之后编译没通过，多半是测试用了你自己加的函数或字段",
			"测试里只用规格里的名字，和测试文件里自己写的函数", swapped)
	}
}

func gradePass(t *testing.T) {
	t.Helper()
	flags := os.Getenv("GOFLAGS") + " -trimpath -vet=off"
	if gradeRace {
		flags += " -race"
	}
	t.Setenv("GOFLAGS", strings.TrimSpace(flags)) // 和判题用同样的选项，依赖不用再编译一遍
	gradeCompiles(t)
	lessonkit.LearnerTestsPass(t, gradeTestLimit, gradeReference(t))
}

func gradeCatch(t *testing.T, bug string, edits ...gradeEdit) {
	t.Helper()
	lessonkit.LearnerTestsCatch(t, gradeTestLimit, bug, gradeReference(t, edits...))
}

func TestLearnerCancel(t *testing.T) {
	gradePass(t)
	gradeCatch(t, "取消排队中的任务，状态是改了，名额空出来时它还是启动了",
		gradeEdit{"runner.go", "r.queue = slices.DeleteFunc(r.queue, func(waiting *record) bool { return waiting == rec })", ""})
	gradeCatch(t, "取消等待重试的任务，等待结束后它又去排队了",
		gradeEdit{"runner.go", "rec.timer.Stop()", ""},
		gradeEdit{"runner.go", "if rec.job.Status == StatusRetryWait {", "{"})
	gradeCatch(t, "取消执行中的任务，worker 的 ctx 没有被取消",
		gradeEdit{"runner.go", "rec.cancel() // 名额要等 worker 返回才空出来", ""})
}

// 第 5 步

func TestShutdownWaits(t *testing.T) {
	lessonkit.NoLeaks(t)
	gate := newGradeGate()
	config := gradeConfig(2)
	config.Backoff = func(int) time.Duration { return time.Hour } // 用例里等不到它结束
	r := newGradeRunner(t, config, gate.work)
	waiting := gradeSubmit(t, r, "等待重试")
	gate.finish("等待重试", 1, AttemptFailed)
	gradeStatus(t, r, waiting.ID, "第一次失败后应当等待重试", StatusRetryWait)
	first, second := gradeSubmit(t, r, "甲"), gradeSubmit(t, r, "乙")
	gate.waitStarted(t, "两个任务应当开始执行", "甲", 1)
	gate.waitStarted(t, "两个任务应当开始执行", "乙", 1)
	queued := gradeSubmit(t, r, "排队的")

	returned := make(chan error, 1)
	go func() { returned <- r.Shutdown(context.Background()) }()
	lessonkit.Eventually(t, gradeLimit, "Shutdown 开始后，Submit 应当返回 ErrClosed", "ErrClosed", func() (bool, any) {
		_, err := r.Submit(Plan{Title: "太晚了", Scenario: "normal"})
		return errors.Is(err, ErrClosed), err
	})
	gradeStatus(t, r, queued.ID, "Shutdown 之后，排队中的任务应当变成 cancelled", StatusCancelled)
	gradeStatus(t, r, waiting.ID, "Shutdown 之后，等待重试的任务应当变成 cancelled", StatusCancelled)
	select {
	case err := <-returned:
		lessonkit.Fail(t, "还有两个任务在执行，Shutdown 就返回了", "等它们做完", fmt.Sprintf("返回了 %v", err))
	case <-time.After(30 * time.Millisecond):
	}
	lessonkit.Equal(t, "Shutdown 还在等的时候，执行中的任务不应当被打断", StatusRunning, gradeGet(t, r, first.ID).Status)

	gate.finish("甲", 1, AttemptSucceeded)
	gate.finish("乙", 1, AttemptFailed)
	var err error
	lessonkit.Within(t, gradeLimit, "执行中的任务都结束了，Shutdown 应当返回", func() { err = <-returned })
	lessonkit.NoError(t, "任务都在期限内做完了，Shutdown 不应当出错", err)
	lessonkit.Equal(t, "关闭期间做完的任务应当成功", StatusSucceeded, gradeGet(t, r, first.ID).Status)
	lessonkit.Equal(t, "关闭期间失败的任务不再重试，应当变成 cancelled", StatusCancelled, gradeGet(t, r, second.ID).Status)
	time.Sleep(20 * time.Millisecond)
	for _, key := range gate.order() {
		if !slices.Contains([]string{"等待重试#1", "甲#1", "乙#1"}, key) {
			lessonkit.Fail(t, "Shutdown 之后又启动了任务", "只启动过「等待重试」「甲」「乙」各一次", fmt.Sprintf("启动了 %v", gate.order()))
		}
	}
	gradeShutdown(t, r) // 再关一次也应当正常返回
	gradeShutdownAtOnce(t)
}

// gradeShutdownAtOnce 提交之后立刻关闭。只用一个处理器时，执行任务的 goroutine 这时还没有机会运行，
// 在它里面才调用 WaitGroup.Add 的写法，会让 Shutdown 以为没有人在执行。
func gradeShutdownAtOnce(t *testing.T) {
	t.Helper()
	defer runtime.GOMAXPROCS(runtime.GOMAXPROCS(1))
	for range 50 {
		r := newGradeRunner(t, gradeConfig(1), gradeSucceed)
		job, err := r.Submit(Plan{Title: "刚提交", Scenario: "normal"})
		lessonkit.NoError(t, "提交任务不应当出错", err)
		// 直接调用，不借别的 goroutine：多切换一次，任务就可能趁机做完，看不出 Shutdown 没有等
		err = r.Shutdown(context.Background())
		after, getErr := r.Get(job.ID)
		lessonkit.NoError(t, "没有期限时，Shutdown 不应当出错", err)
		lessonkit.NoError(t, "关闭之后也应当能查询", getErr)
		if !after.Status.Finished() {
			lessonkit.Fail(t, "任务刚开始执行就关闭，Shutdown 没有等它", "Shutdown 返回时，任务已经到了终态", "状态是 "+string(after.Status))
		}
	}
}

func TestShutdownDeadline(t *testing.T) {
	lessonkit.NoLeaks(t)
	gradeInterrupted(t, 3, "还可以再试两次")
	gradeInterrupted(t, 1, "已经是最后一次尝试")
}

// gradeInterrupted 让 Shutdown 到了期限才取消执行中的任务。被打断不是任务自己失败，不管还能试几次，结局都一样。
func gradeInterrupted(t *testing.T, maxAttempts int, when string) {
	t.Helper()
	var mu sync.Mutex
	entered := make(chan struct{}, 1)
	exited := false
	config := gradeConfig(1)
	config.MaxAttempts = maxAttempts
	r := newGradeRunner(t, config, func(ctx context.Context, _ Work) Outcome {
		entered <- struct{}{}
		select {
		case <-ctx.Done():
		case <-time.After(2 * gradeLimit):
		}
		time.Sleep(30 * time.Millisecond) // 收尾也要一点时间
		mu.Lock()
		defer mu.Unlock()
		exited = true
		return Outcome{Status: AttemptFailed}
	})
	job := gradeSubmit(t, r, "停不下来的任务")
	lessonkit.Within(t, gradeLimit, "任务没有开始执行", func() { <-entered })
	ctx, cancel := context.WithTimeout(context.Background(), 50*time.Millisecond)
	defer cancel()
	var err error
	lessonkit.Within(t, gradeLimit, "期限是 50 毫秒，到了期限应当取消执行中的任务", func() { err = r.Shutdown(ctx) })
	lessonkit.ErrorIs(t, "到了期限还有任务没做完，Shutdown 应当返回期限的错误", err, context.DeadlineExceeded)
	mu.Lock()
	defer mu.Unlock()
	if !exited {
		lessonkit.Fail(t, "Shutdown 返回时，worker 还没有退出", "取消之后等 worker 收尾，再返回", "Shutdown 先返回了")
	}
	lessonkit.Equal(t, "因为关闭而中断的任务（"+when+"），状态应当是 cancelled", StatusCancelled, gradeGet(t, r, job.ID).Status)
}

// 第 6～8 步

func TestNextEvents(t *testing.T) {
	lessonkit.NoLeaks(t)
	gate := newGradeGate()
	r := newGradeRunner(t, gradeConfig(1), gate.work)
	job := gradeSubmit(t, r, "周报")
	gradeStatus(t, r, job.ID, "任务应当开始执行", StatusRunning)

	next := func(note string, after int) ([]Event, error) {
		t.Helper()
		var events []Event
		var err error
		lessonkit.Within(t, gradeLimit, note, func() { events, err = r.NextEvents(context.Background(), job.ID, after) })
		return events, err
	}
	history := func(events []Event) []JobStatus { return gradeHistory(Job{Events: events}) }

	events, err := next("已经有两个事件，NextEvents 应当马上返回", 0)
	lessonkit.NoError(t, "NextEvents 不应当出错", err)
	lessonkit.Equal(t, "after 是 0 时，应当从第一个事件开始给", []JobStatus{StatusQueued, StatusRunning}, history(events))
	events, err = next("第 2 个事件已经发生，NextEvents 应当马上返回", 1)
	lessonkit.NoError(t, "NextEvents 不应当出错", err)
	lessonkit.Equal(t, "after 是 1 时，应当只给第 2 个事件", []JobStatus{StatusRunning}, history(events))

	// 两个订阅者同时等，都应当等到
	type result struct {
		events []Event
		err    error
	}
	results := make(chan result, 2)
	for range 2 {
		go func() {
			events, err := r.NextEvents(context.Background(), job.ID, 2)
			results <- result{events, err}
		}()
	}
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Millisecond)
	defer cancel()
	lessonkit.Within(t, gradeLimit, "ctx 到期后，NextEvents 应当返回", func() {
		_, err = r.NextEvents(ctx, job.ID, 2)
	})
	lessonkit.ErrorIs(t, "没有新事件时应当一直等，直到 ctx 结束，返回 ctx 的错误", err, context.DeadlineExceeded)
	gate.finish("周报", 1, AttemptSucceeded)
	for range 2 {
		var got result
		lessonkit.Within(t, gradeLimit, "有了新事件，正在等的每个订阅者都应当收到", func() { got = <-results })
		lessonkit.NoError(t, "NextEvents 不应当出错", got.err)
		lessonkit.Equal(t, "等到的应当是新发生的事件", []JobStatus{StatusSucceeded}, history(got.events))
	}

	_, err = next("任务已经结束，NextEvents 不应当再等", 3)
	lessonkit.ErrorIs(t, "任务结束、事件也都给过了，应当返回 io.EOF", err, io.EOF)
	events, err = next("任务已经结束，NextEvents 不应当再等", 2)
	lessonkit.NoError(t, "任务虽然结束了，还有没给过的事件，不应当返回错误", err)
	lessonkit.Equal(t, "任务结束后，仍然能补上 after 之后的事件", []JobStatus{StatusSucceeded}, history(events))
	_, err = r.NextEvents(context.Background(), "没有这个任务", 0)
	lessonkit.ErrorIs(t, "任务不存在时，应当返回 ErrNotFound", err, ErrNotFound)
	for range 3 {
		gradeNoMissedEvent(t) // 锁的交接次序偶尔还是会乱，多来几次
	}
}

// gradeNoMissedEvent 让订阅者先等锁，取消随后等锁。分两次加锁的写法，第二次加锁会排到取消后面，
// 拿到的是换过之后的 changed，最后一个事件就错过了。
func gradeNoMissedEvent(t *testing.T) {
	t.Helper()
	const watched = 200
	config := gradeConfig(watched + 2)
	backoff, entered, release := gradeHeld(time.Hour)
	config.Backoff = backoff
	gate := newGradeGate()
	r := newGradeRunner(t, config, gate.work)
	asker := gradeSubmit(t, r, "第一次询问")
	gate.finish("第一次询问", 1, AttemptFailed)
	lessonkit.Eventually(t, gradeLimit, "第一次失败后应当等待重试", "经过 retry_wait", func() (bool, any) {
		history := gradeHistory(gradeGet(t, r, asker.ID))
		return slices.Contains(history, StatusRetryWait), fmt.Sprintf("经过了 %v", history)
	})
	ids := make([]string, watched)
	for i := range ids {
		ids[i] = gradeSubmit(t, r, fmt.Sprintf("被订阅 %d", i)).ID
	}
	gradeSubmit(t, r, "占着锁")
	gate.finish("占着锁", 1, AttemptFailed)
	gate.finish("占着锁", 2, AttemptSucceeded)
	lessonkit.Within(t, gradeLimit, "失败之后，应当用 Backoff 问要等多久", func() { <-entered })

	ctx, cancel := context.WithTimeout(context.Background(), gradeCallLimit)
	// 两个不停抢锁的 goroutine：有人等锁超过 1 毫秒又没抢到，Go 的锁就改成严格按先后交接
	var busy sync.WaitGroup
	defer busy.Wait()
	defer cancel()
	for range 2 {
		busy.Add(1)
		go func() {
			defer busy.Done()
			for ctx.Err() == nil {
				_, _ = r.Get(asker.ID)
			}
		}()
	}
	time.Sleep(10 * time.Millisecond) // 让它们先排上队
	missed := make(chan bool, watched)
	for _, id := range ids {
		go func() {
			events, err := r.NextEvents(ctx, id, 2)
			missed <- err != nil || len(events) == 0
		}()
	}
	time.Sleep(30 * time.Millisecond) // 等订阅者都排上队
	var cancels sync.WaitGroup
	for _, id := range ids {
		cancels.Add(1)
		go func() {
			defer cancels.Done()
			_, _ = r.Cancel(id)
		}()
	}
	time.Sleep(30 * time.Millisecond)
	close(release)
	count := 0
	for range ids {
		if <-missed {
			count++
		}
	}
	cancels.Wait()
	if count > 0 {
		lessonkit.Fail(t, "订阅者刚看完没有新事件，任务就结束了：最后一个事件没有通知到它",
			"200 个订阅者都收到 cancelled", fmt.Sprintf("有 %d 个等了 %v 也没有收到", count, gradeCallLimit))
	}
}

type gradeReply struct {
	Job   Job `json:"job"`
	Error struct {
		Code    string `json:"code"`
		Message string `json:"message"`
	} `json:"error"`
}

var gradeCodes = map[int]string{
	400: "invalid_request", 408: "request_timeout", 413: "payload_too_large", 404: "not_found",
	409: "invalid_request", 429: "rate_limited", 503: "service_unavailable",
}

func gradeRequest(t *testing.T, server *httptest.Server, method, path, body string, want int) gradeReply {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), gradeLimit)
	defer cancel()
	what := strings.TrimSpace(fmt.Sprintf("%s %s %.60s", method, path, body))
	req, err := http.NewRequestWithContext(ctx, method, server.URL+path, strings.NewReader(body))
	if err != nil {
		t.Fatalf("判题环境不能创建请求：%v", err)
	}
	res, err := server.Client().Do(req)
	lessonkit.NoError(t, "请求 "+what+" 没有得到响应", err)
	defer res.Body.Close()
	data, err := io.ReadAll(res.Body)
	lessonkit.NoError(t, "请求 "+what+" 的响应没有收完", err)
	if res.StatusCode != want {
		lessonkit.Fail(t, "请求 "+what+" 的状态码不对", want, fmt.Sprintf("%d，响应是 %.200s", res.StatusCode, data))
	}
	var reply gradeReply
	if len(data) > 0 {
		if err := json.Unmarshal(data, &reply); err != nil {
			lessonkit.Fail(t, "请求 "+what+" 的响应不是 JSON", `{"job": …} 或 {"error": …}`, fmt.Sprintf("%.200s", data))
		}
	}
	if res.Header.Get("X-Request-ID") == "" {
		lessonkit.Fail(t, "请求 "+what+" 的响应头里没有请求 ID", "每个响应都带 X-Request-ID", "没有这个响应头")
	}
	gradeNoInternals(t, "请求 "+what, reply.Error.Message)
	if code := gradeCodes[want]; reply.Error.Code != code {
		lessonkit.Fail(t, "请求 "+what+" 出错时，响应里的错误码不对", `{"error": {"code": "`+code+`", "message": …}}`, fmt.Sprintf("%.200s", data))
	}
	return reply
}

// gradeNoInternals 检查给客户端的说明里没有 Go 的错误原文。
func gradeNoInternals(t *testing.T, what, message string) {
	t.Helper()
	for _, text := range []string{
		"json: ", "cannot unmarshal", "Go struct field", "Go value", "invalid character", "unexpected EOF", "http: ", "read tcp", "i/o timeout", "127.0.0.1", "[::1]", ".go:",
	} {
		if strings.Contains(message, text) {
			lessonkit.Fail(t, what+" 出错时，把 Go 的错误原文发给了客户端", "用自己的话说明错在哪里，不带地址、路径和错误原文", message)
		}
	}
}

// gradeSlowBody 只发一半正文，等服务自己超时。
func gradeSlowBody(t *testing.T) {
	t.Helper()
	const what = "正文只发了一半，超过 ReadTimeout 之后，"
	r := newGradeRunner(t, gradeConfig(1), gradeSucceed)
	server := httptest.NewUnstartedServer(NewHandler(r))
	server.Config.ReadTimeout = 200 * time.Millisecond
	server.Start()
	t.Cleanup(server.Close)
	conn, err := net.Dial("tcp", server.Listener.Addr().String())
	if err != nil {
		t.Fatalf("判题环境不能连接本机的服务：%v", err)
	}
	defer conn.Close()
	_ = conn.SetDeadline(time.Now().Add(gradeLimit))
	if _, err := io.WriteString(conn, "POST /v1/jobs HTTP/1.1\r\nHost: grade\r\nContent-Length: 100\r\n\r\n{\"title\":"); err != nil {
		t.Fatalf("判题环境不能发送请求：%v", err)
	}
	res, err := http.ReadResponse(bufio.NewReader(conn), nil)
	lessonkit.NoError(t, what+"应当得到响应", err)
	defer res.Body.Close()
	var reply gradeReply
	data, _ := io.ReadAll(res.Body)
	if err := json.Unmarshal(data, &reply); err != nil {
		lessonkit.Fail(t, what+"响应不是 JSON", `{"error": …}`, fmt.Sprintf("%.200s", data))
	}
	gradeNoInternals(t, what, reply.Error.Message)
	lessonkit.Equal(t, what+"状态码不对", http.StatusRequestTimeout, res.StatusCode)
	lessonkit.Equal(t, what+"错误码不对", gradeCodes[408], reply.Error.Code)
}

func newGradeServer(t *testing.T, r *Runner) *httptest.Server {
	t.Helper()
	server := httptest.NewServer(NewHandler(r))
	t.Cleanup(func() {
		server.CloseClientConnections()
		done := make(chan struct{})
		go func() {
			defer close(done)
			server.Close() // 会等处理函数返回，它死锁时永远等不到
		}()
		select {
		case <-done:
		case <-time.After(time.Second):
		}
	})
	return server
}

func TestHTTPJobs(t *testing.T) {
	gate := newGradeGate()
	config := gradeConfig(1)
	config.QueueLimit = 2
	r := newGradeRunner(t, config, gate.work)
	server := newGradeServer(t, r)

	first := gradeRequest(t, server, "POST", "/v1/jobs", `{"title":"周报","scenario":"normal"}`, 201).Job
	lessonkit.Equal(t, "提交后返回的标题不对", "周报", first.Title)
	gate.waitStarted(t, "提交的任务应当在后台执行", "周报", 1)
	for _, body := range []string{
		`{"title":"","scenario":"normal"}`,
		`{"title":"  ","scenario":"normal"}`,
		`{"title":"周报","scenario":"rm -rf"}`,
		`{"title":"周报"`,
		`{"title":5,"scenario":"normal"}`,
		`[]`,
		``,
		`{"title":"周报","scenario":"normal","command":"ls"}`,
		`{"title":"周报","scenario":"normal"}{}`,
		`{"title":"周报","scenario":"normal"}}`,
		`{"title":"周报","scenario":"normal"}]`,
	} {
		gradeRequest(t, server, "POST", "/v1/jobs", body, 400)
	}
	gradeRequest(t, server, "POST", "/v1/jobs", `{"title":"`+strings.Repeat("长", 20<<10)+`","scenario":"normal"}`, 413)

	second := gradeRequest(t, server, "POST", "/v1/jobs", `{"title":"月报","scenario":"normal"}`, 201).Job
	gradeRequest(t, server, "POST", "/v1/jobs", `{"title":"季报","scenario":"normal"}`, 429)

	lessonkit.Equal(t, "查询到的状态不对", StatusQueued, gradeRequest(t, server, "GET", "/v1/jobs/"+second.ID, "", 200).Job.Status)
	lessonkit.Equal(t, "取消后返回的状态不对", StatusCancelled, gradeRequest(t, server, "POST", "/v1/jobs/"+second.ID+"/cancel", "", 200).Job.Status)
	gradeRequest(t, server, "GET", "/v1/jobs/none", "", 404)
	gradeRequest(t, server, "POST", "/v1/jobs/none/cancel", "", 404)

	gate.finish("周报", 1, AttemptSucceeded)
	gradeStatus(t, r, first.ID, "worker 返回成功后，任务应当成功", StatusSucceeded)
	gradeRequest(t, server, "POST", "/v1/jobs/"+first.ID+"/cancel", "", 409)
	gradeShutdown(t, r)
	gradeRequest(t, server, "POST", "/v1/jobs", `{"title":"太晚了","scenario":"normal"}`, 503)
	gradeRequestID(t)
	gradeSlowBody(t)
}

// gradeRequestID 检查一次请求的 ID 从响应头、任务一直带到日志，做完一次尝试的日志里有耗时。
func gradeRequestID(t *testing.T) {
	t.Helper()
	var output bytes.Buffer // 关闭之后才读，那时已经没有人在写
	config := gradeConfig(1)
	config.Logger = slog.New(slog.NewJSONHandler(&output, nil))
	r := newGradeRunner(t, config, gradeSucceed)
	server := newGradeServer(t, r)
	ctx, cancel := context.WithTimeout(context.Background(), gradeLimit)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, "POST", server.URL+"/v1/jobs", strings.NewReader(`{"title":"周报","scenario":"normal"}`))
	if err != nil {
		t.Fatalf("判题环境不能创建请求：%v", err)
	}
	req.Header.Set("X-Request-ID", "grade-42")
	res, err := server.Client().Do(req)
	lessonkit.NoError(t, "提交任务没有得到响应", err)
	defer res.Body.Close()
	lessonkit.Equal(t, "请求带了 X-Request-ID: grade-42，响应头里应当有同一个", "grade-42", res.Header.Get("X-Request-ID"))
	var reply gradeReply
	if err := json.NewDecoder(res.Body).Decode(&reply); err != nil {
		lessonkit.Fail(t, "提交任务的响应不是 JSON", `{"job": …}`, err)
	}
	lessonkit.Equal(t, "任务的 requestId 应当是提交它的那次请求的 ID", "grade-42", reply.Job.RequestID)
	gradeStatus(t, r, reply.Job.ID, "任务应当成功", StatusSucceeded)
	gradeShutdown(t, r)

	timed := false
	for _, line := range strings.Split(strings.TrimSpace(output.String()), "\n") {
		var fields map[string]any
		if err := json.Unmarshal([]byte(line), &fields); err != nil {
			lessonkit.Fail(t, "Shutdown 返回时，日志应当都写完了", "每次状态变化一行 JSON", fmt.Sprintf("%.200q", line))
		}
		if fields["job_id"] != reply.Job.ID || fields["request_id"] != "grade-42" {
			lessonkit.Fail(t, "这行日志对不上是哪个任务、哪次请求", "job_id 和 request_id 都有", line)
		}
		timed = timed || fields["status"] == string(StatusSucceeded) && fields["duration"] != nil
	}
	if !timed {
		lessonkit.Fail(t, "任务做完的那行日志里没有耗时", "status 是 succeeded 的一行带 duration", output.String())
	}
}

// gradeStream 打开事件流。返回的 next 读下一条事件，流正常结束时 ok 是 false。
func gradeStream(t *testing.T, server *httptest.Server, id, lastEventID string) (next func(note string) (Event, bool), leave func()) {
	t.Helper()
	ctx, cancel := context.WithCancel(context.Background())
	t.Cleanup(cancel)
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, server.URL+"/v1/jobs/"+id+"/events", nil)
	if err != nil {
		t.Fatalf("判题环境不能创建请求：%v", err)
	}
	if lastEventID != "" {
		req.Header.Set("Last-Event-ID", lastEventID)
	}
	var res *http.Response
	lessonkit.Within(t, gradeLimit, "打开事件流后，应当马上发出响应头", func() { res, err = server.Client().Do(req) })
	lessonkit.NoError(t, "打开事件流没有得到响应", err)
	t.Cleanup(func() { _ = res.Body.Close() })
	lessonkit.Equal(t, "事件流的状态码不对", http.StatusOK, res.StatusCode)
	if kind := res.Header.Get("Content-Type"); !strings.HasPrefix(kind, "text/event-stream") {
		lessonkit.Fail(t, "事件流的 Content-Type 不对", "text/event-stream", kind)
	}
	lines := bufio.NewScanner(res.Body)
	return func(note string) (Event, bool) {
		t.Helper()
		var event Event
		found := false
		lessonkit.Within(t, gradeLimit, note, func() {
			eventID, data := "", ""
			for lines.Scan() {
				line := lines.Text()
				if value, ok := strings.CutPrefix(line, "id:"); ok {
					eventID = strings.TrimSpace(value)
				}
				if value, ok := strings.CutPrefix(line, "data:"); ok {
					data += strings.TrimSpace(value)
				}
				if line == "" && data != "" {
					if err := json.Unmarshal([]byte(data), &event); err != nil {
						lessonkit.Fail(t, "事件流里的 data 不是 Event 的 JSON", `{"seq": 1, "status": "queued", …}`, data)
					}
					lessonkit.Equal(t, "事件的 id 应当是 Seq", strconv.Itoa(event.Seq), eventID)
					found = true
					return
				}
			}
		})
		return event, found
	}, cancel
}

func TestHTTPEvents(t *testing.T) {
	lessonkit.NoLeaks(t)
	gate := newGradeGate()
	r := newGradeRunner(t, gradeConfig(1), gate.work)
	server := newGradeServer(t, r)
	job := gradeSubmit(t, r, "周报")
	gradeStatus(t, r, job.ID, "任务应当开始执行", StatusRunning)

	gradeRequest(t, server, "GET", "/v1/jobs/none/events", "", 404)

	want := func(next func(string) (Event, bool), note string, status JobStatus) {
		t.Helper()
		event, ok := next(note)
		if !ok {
			lessonkit.Fail(t, "事件流提前结束了", "收到 "+string(status), "流已经关闭")
		}
		lessonkit.Equal(t, "收到的事件不对", status, event.Status)
	}
	next, _ := gradeStream(t, server, job.ID, "")
	want(next, "任务还在执行，已经发生的事件也应当马上收到", StatusQueued)
	want(next, "任务还在执行，已经发生的事件也应当马上收到", StatusRunning)
	resumed, _ := gradeStream(t, server, job.ID, "1")
	want(resumed, "带 Last-Event-ID: 1 重连，应当从第 2 个事件开始", StatusRunning)
	_, leave := gradeStream(t, server, job.ID, "2") // 等不到新事件的客户端，中途离开
	leave()

	gate.finish("周报", 1, AttemptSucceeded)
	want(next, "任务结束时，应当马上收到最后一个事件", StatusSucceeded)
	want(resumed, "任务结束时，应当马上收到最后一个事件", StatusSucceeded)
	if event, ok := next("任务结束后，事件流应当关闭"); ok {
		lessonkit.Fail(t, "任务结束后又收到了事件", "流关闭", event.Status)
	}
	req, err := http.NewRequest(http.MethodGet, server.URL+"/v1/jobs/"+job.ID+"/events", nil)
	if err != nil {
		t.Fatalf("判题环境不能创建请求：%v", err)
	}
	req.Header.Set("Last-Event-ID", "3")
	var res *http.Response
	lessonkit.Within(t, gradeLimit, "任务结束、事件也都收过了，应当马上返回", func() { res, err = server.Client().Do(req) })
	lessonkit.NoError(t, "重连已经结束的任务没有得到响应", err)
	defer res.Body.Close()
	lessonkit.Equal(t, "任务结束、事件也都收过了，应当返回 204，让 EventSource 不再重连", http.StatusNoContent, res.StatusCode)
	gradePanicOverHTTP(t)
}

// gradePanicOverHTTP 检查 worker panic 之后，查询接口和事件流发出的内容里没有 panic 的原文。
func gradePanicOverHTTP(t *testing.T) {
	t.Helper()
	config := gradeConfig(1)
	config.MaxAttempts = 2
	r := newGradeRunner(t, config, gradePanicWorker)
	server := newGradeServer(t, r)
	id := gradeSubmit(t, r, "坏任务").ID
	gradeStatus(t, r, id, "worker panic 应当算这一次尝试失败", StatusDeadLetter)
	for path, where := range map[string]string{"/v1/jobs/" + id: "查询接口的响应里", "/v1/jobs/" + id + "/events": "事件流里"} {
		ctx, cancel := context.WithTimeout(context.Background(), gradeLimit)
		defer cancel()
		req, err := http.NewRequestWithContext(ctx, http.MethodGet, server.URL+path, nil)
		if err != nil {
			t.Fatalf("判题环境不能创建请求：%v", err)
		}
		res, err := server.Client().Do(req)
		lessonkit.NoError(t, "请求 GET "+path+" 没有得到响应", err)
		defer res.Body.Close()
		data, err := io.ReadAll(res.Body)
		lessonkit.NoError(t, "请求 GET "+path+" 的响应没有收完", err)
		gradeNoPanicText(t, "worker panic 之后，"+where, string(data))
	}
}

func TestLearnerHTTP(t *testing.T) {
	gradePass(t)
	gradeCatch(t, "事件写了却没有发出去，任务做完之后才一次收到",
		gradeEdit{"http.go", "if err := stream.Flush(); err != nil {", "if err := stream.SetReadDeadline(time.Time{}); err != nil {"})
	gradeCatch(t, "不看 Last-Event-ID，重连之后又从第一个事件发起",
		gradeEdit{"http.go", `req.Header.Get("Last-Event-ID")`, `""`})
	gradeCatch(t, "任务不存在时，事件流返回 200",
		gradeEdit{"http.go", "	if err != nil {\n		writeRunnerError(w, err)\n		return\n	}\n	after, _", "	_ = err\n	after, _"})
}
