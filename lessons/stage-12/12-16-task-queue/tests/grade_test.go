package taskqueue

import (
	"errors"
	"fmt"
	"sync"
	"testing"
	"time"

	"mll.local/lessonkit"
)

var gradeScope = Scope{TenantID: "t1", SubjectID: "u1", WorkspaceID: "w1"}
var gradeRequest = Request{Title: "上海住宿超标复核", Description: "请补充说明。", Scenario: "normal"}
var gradeNow = time.Date(2026, 1, 1, 10, 0, 0, 0, time.UTC)

// gradeRun 给整条用例限时。方法里漏了解锁、持着锁又去拿同一把锁时，说明会指出停在哪一行。
func gradeRun(t *testing.T, body func()) {
	t.Helper()
	lessonkit.Within(t, 3*time.Second, "队列的方法没有返回，多半是锁没有放开，或者持着锁又去拿同一把锁", body)
}

// gradeRace 让几个 goroutine 同时开始调用，全部返回后才返回。
// 检查和写入分两次加锁时，竞态检测看不出问题，只有两次调用正好交错才会出错，所以要配合 gradeRounds 使用。
func gradeRace(workers int, call func(worker int)) {
	ready := make(chan struct{})
	var group sync.WaitGroup
	for worker := range workers {
		group.Add(1)
		go func() {
			defer group.Done()
			<-ready
			call(worker)
		}()
	}
	close(ready)
	group.Wait()
}

// gradeRounds 反复运行 round：跑满 400 毫秒，不到 500 轮就继续，最多 1 秒。
// 两次调用交错的机会很小，没有竞态检测或机器很忙时更小，按时间跑才能在各种机器上都碰得到。
func gradeRounds(round func()) {
	started := time.Now()
	for n := 0; ; n++ {
		spent := time.Since(started)
		if spent >= time.Second || spent >= 400*time.Millisecond && n >= 500 {
			return
		}
		round()
	}
}

func gradeFail(t *testing.T, note, expected string, actual any) {
	t.Helper()
	lessonkit.Fail(t, note, expected, fmt.Sprint(actual))
}

func gradeSubmit(t *testing.T, q *Queue, scope Scope, key string) Job {
	t.Helper()
	job, err := q.Submit(scope, key, gradeRequest)
	if err != nil || job.ID == 0 {
		gradeFail(t, "提交未得到有效任务，请检查是否建立并返回了入队记录", "无错误且任务编号大于零", fmt.Sprintf("任务编号=%d，错误=%v", job.ID, err))
	}
	return job
}

func TestReplay(t *testing.T) {
	gradeRun(t, func() {
		const workers, keys = 16, 4
		gradeRounds(func() {
			q := NewQueue(workers*keys, 1, time.Minute)
			var jobs [workers][keys]Job
			var errs [workers][keys]error
			gradeRace(workers, func(worker int) {
				for key := range keys {
					jobs[worker][key], errs[worker][key] = q.Submit(gradeScope, fmt.Sprintf("replay-%d", key), gradeRequest)
				}
			})
			for key := range keys {
				seen := make(map[uint64]bool)
				for worker := range workers {
					job, err := jobs[worker][key], errs[worker][key]
					if err != nil || job.ID == 0 || job.Status != Queued || job.Attempt != 0 || job.Request != gradeRequest {
						gradeFail(t, "同键重发出现了错误或入队初始状态不正确", "返回带原请求的非零编号，状态为 queued 且尝试号为 0", fmt.Sprintf("任务编号=%d，状态=%q，尝试号=%d，输入一致=%t，错误=%v",
							job.ID, job.Status, job.Attempt, job.Request == gradeRequest, err))
					}
					seen[job.ID] = true
				}
				if len(seen) != 1 {
					gradeFail(t, "并发的同键同参请求得到了多个任务编号。查找已有记录和写入新记录要在同一次加锁里完成", "所有请求返回同一个编号", seen)
				}
			}
		})
	})
}

func TestConflict(t *testing.T) {
	gradeRun(t, func() {
		q := NewQueue(6, 1, time.Minute)
		original := gradeSubmit(t, q, gradeScope, "same")
		changed := []Request{
			{Title: "北京住宿复核", Description: gradeRequest.Description, Scenario: gradeRequest.Scenario},
			{Title: gradeRequest.Title, Description: "请发发票。", Scenario: gradeRequest.Scenario},
			{Title: gradeRequest.Title, Description: gradeRequest.Description, Scenario: "slow"},
		}
		for _, req := range changed {
			if _, err := q.Submit(gradeScope, "same", req); !errors.Is(err, ErrConflict) {
				gradeFail(t, "更换一个请求字段后仍然复用了同一幂等键", "返回 ErrConflict", err)
			}
		}
		replay := gradeSubmit(t, q, gradeScope, "same")
		if replay.ID != original.ID || replay.Request != gradeRequest {
			gradeFail(t, "冲突请求改变了原来的任务记录", "重放仍返回原编号与原请求", replay)
		}
	})
}

func TestScope(t *testing.T) {
	gradeRun(t, func() {
		q := NewQueue(8, 2, time.Minute)
		ids := make(map[uint64]bool)
		scopes := []Scope{
			gradeScope,
			{TenantID: "t2", SubjectID: "u1", WorkspaceID: "w1"},
			{TenantID: "t1", SubjectID: "u2", WorkspaceID: "w1"},
			{TenantID: "t1", SubjectID: "u1", WorkspaceID: "w2"},
			{TenantID: "t|1", SubjectID: "u1", WorkspaceID: "w1"},
			{TenantID: "t", SubjectID: "1|u1", WorkspaceID: "w1"},
		}
		for _, scope := range scopes {
			job := gradeSubmit(t, q, scope, "task-1")
			if ids[job.ID] {
				gradeFail(t, "不同身份范围的提交混用了已有任务", "每个身份范围都有独立编号", fmt.Sprintf("范围=%+v，重复编号=%d", scope, job.ID))
			}
			ids[job.ID] = true
		}
	})
}

func TestFIFO(t *testing.T) {
	gradeRun(t, func() {
		q := NewQueue(6, 6, time.Minute)
		if _, ok := q.Claim(gradeNow); ok {
			gradeFail(t, "空队列仍能领取任务", "空队列领取标记为 false", ok)
		}
		var want []uint64
		for _, key := range []string{"ticket-9", "ticket-1", "ticket-4"} {
			want = append(want, gradeSubmit(t, q, gradeScope, key).ID)
			gradeSubmit(t, q, gradeScope, key)
		}
		for _, id := range want {
			job, ok := q.Claim(gradeNow)
			if !ok || job.ID != id || job.Status != Running || job.Attempt != 1 {
				gradeFail(t, "领取没有按提交次序取到任务并进入运行状态", fmt.Sprintf("领取编号 %d，状态为 running 且尝试号为 1", id), fmt.Sprintf("领取成功=%t，任务=%+v", ok, job))
			}
		}
		if job, ok := q.Claim(gradeNow); ok {
			gradeFail(t, "三条独立任务已经按序领完，仍领到了重放产生的重复任务", "没有第四个可领取的任务", job)
		}
	})
}

func TestActiveLimit(t *testing.T) {
	gradeRun(t, func() {
		q := NewQueue(2, 2, time.Minute)
		first := gradeSubmit(t, q, gradeScope, "first")
		gradeSubmit(t, q, gradeScope, "second")

		if _, err := q.Submit(gradeScope, "third", gradeRequest); !errors.Is(err, ErrFull) {
			gradeFail(t, "两条排队任务已经占满容量，新的任务仍然入队", "返回 ErrFull", err)
		}
		if _, ok := q.Claim(gradeNow); !ok {
			gradeFail(t, "限额内的排队任务无法领取", "至少一个任务可以领取", ok)
		}
		other := gradeScope
		other.SubjectID = "u2"
		if _, err := q.Submit(other, "third", gradeRequest); !errors.Is(err, ErrFull) {
			gradeFail(t, "领取任务或更换身份后绕过了未完成任务上限", "全队列仍有两条未完成任务，返回 ErrFull", err)
		}
		replayed, err := q.Submit(gradeScope, "first", gradeRequest)
		if err != nil || replayed.ID != first.ID {
			gradeFail(t, "队列已满时拒绝了不会增加任务数量的重放", fmt.Sprintf("无错误，且返回原编号 %d", first.ID), fmt.Sprintf("编号=%d，错误=%v", replayed.ID, err))
		}
		gradeCapacityRace(t)
	})
}

// 几个新任务同时到达，只剩两个名额。每轮准备几份队列，让每个 goroutine 依次提交，多一些交错的机会。
func gradeCapacityRace(t *testing.T) {
	t.Helper()
	const workers, copies, capacity = 16, 16, 2
	gradeRounds(func() {
		var queues [copies]*Queue
		for i := range queues {
			queues[i] = NewQueue(capacity, 1, time.Minute)
		}
		var errs [workers][copies]error
		gradeRace(workers, func(worker int) {
			for i, q := range queues {
				_, errs[worker][i] = q.Submit(gradeScope, fmt.Sprintf("new-%d", worker), gradeRequest)
			}
		})
		for i := range queues {
			accepted := 0
			for worker := range workers {
				if errs[worker][i] == nil {
					accepted++
				}
			}
			if accepted != capacity {
				gradeFail(t, "几个新任务同时提交，接收的数量和上限不符。检查容量和写入任务要在同一次加锁里完成", fmt.Sprintf("上限为 %d，恰好接收 %d 个", capacity, capacity), accepted)
			}
		}
	})
}

func TestRunningLimit(t *testing.T) {
	gradeRun(t, func() {
		const workers, copies, backlog, limit = 16, 16, 5, 2
		gradeRounds(func() {
			var queues [copies]*Queue
			for i := range queues {
				queues[i] = NewQueue(backlog, limit, time.Minute)
				for number := range backlog {
					gradeSubmit(t, queues[i], gradeScope, fmt.Sprintf("ticket-%d", number))
				}
			}
			var jobs [workers][copies]Job
			var claimed [workers][copies]bool
			gradeRace(workers, func(worker int) {
				for i, q := range queues {
					jobs[worker][i], claimed[worker][i] = q.Claim(gradeNow)
				}
			})
			for i := range queues {
				successes := 0
				ids := make(map[uint64]bool)
				for worker := range workers {
					if claimed[worker][i] {
						successes++
						ids[jobs[worker][i].ID] = true
					}
				}
				if successes != limit || len(ids) != limit {
					gradeFail(t, "并发领取产生了重复分配，或没有遵守执行槽位上限。检查名额和写入运行状态要在同一次加锁里完成", fmt.Sprintf("恰好 %d 次成功且得到 %d 个不同编号", limit, limit), fmt.Sprintf("成功=%d，编号=%v", successes, ids))
				}
			}
		})
	})
}

func TestLeaseExpiry(t *testing.T) {
	gradeRun(t, func() {
		const ttl = 17 * time.Second
		q := NewQueue(1, 1, ttl)
		submitted := gradeSubmit(t, q, gradeScope, "lease")
		first, ok := q.Claim(gradeNow)
		if !ok || first.ID != submitted.ID || !first.LeaseUntil.Equal(gradeNow.Add(ttl)) {
			gradeFail(t, "首次领取没有建立与配置长度一致的租约", fmt.Sprintf("领取原任务，截止于 %v", gradeNow.Add(ttl)), first)
		}
		if _, ok := q.Claim(gradeNow.Add(ttl - time.Nanosecond)); ok {
			gradeFail(t, "还差一纳秒到期时，另一个 worker 已经领到了运行中的任务", "租约有效，领取标记为 false", ok)
		}
		expiry := gradeNow.Add(ttl)
		second, ok := q.Claim(expiry)
		if !ok || second.ID != first.ID || second.Attempt != first.Attempt+1 || !second.LeaseUntil.Equal(expiry.Add(ttl)) {
			gradeFail(t, "到期时没有为原任务开启下一次尝试", fmt.Sprintf("同一编号 %d，尝试号 %d，截止于 %v", first.ID, first.Attempt+1, expiry.Add(ttl)), fmt.Sprintf("领取成功=%t，任务=%+v", ok, second))
		}
		gradeExpiryOrder(t)
	})
}

// 两个名额都被到期的任务占着，后面还有任务在排队：先收回这两个，按原来的次序领取。
func gradeExpiryOrder(t *testing.T) {
	t.Helper()
	const limit = 2
	q := NewQueue(3, limit, time.Minute)
	var want []uint64
	for i := range 3 {
		want = append(want, gradeSubmit(t, q, gradeScope, fmt.Sprintf("order-%d", i)).ID)
	}
	for range limit {
		if _, ok := q.Claim(gradeNow); !ok {
			gradeFail(t, "限额内的排队任务无法领取", "领取标记为 true", ok)
		}
	}
	expiry := gradeNow.Add(time.Minute)
	for i := range limit {
		job, ok := q.Claim(expiry)
		if !ok || job.ID != want[i] || job.Attempt != 2 {
			gradeFail(t, "两个任务同时到期，后面还有任务在排队，重新领取的次序不对", fmt.Sprintf("第 %d 次领到编号 %d，尝试号为 2", i+1, want[i]), fmt.Sprintf("领取成功=%t，任务=%+v", ok, job))
		}
	}
	if job, ok := q.Claim(expiry); ok {
		gradeFail(t, "到期的任务重新领取后又占满名额，仍领到了下一个任务", "领取标记为 false", job)
	}
}

func TestStaleCompletion(t *testing.T) {
	gradeRun(t, func() {
		q := NewQueue(1, 1, time.Minute)
		first := gradeSubmit(t, q, gradeScope, "lease")
		if err := q.Complete(first.ID, first.Attempt, gradeNow); !errors.Is(err, ErrLease) {
			gradeFail(t, "还在排队的任务可以直接完成", "没有领取，返回 ErrLease", err)
		}
		first, ok := q.Claim(gradeNow)
		if !ok {
			gradeFail(t, "已提交的任务无法领取", "领取标记为 true", ok)
		}
		expiry := gradeNow.Add(time.Minute)
		if err := q.Complete(first.ID, first.Attempt, expiry); !errors.Is(err, ErrLease) {
			gradeFail(t, "到期后即使暂时无人重新领取，旧结果也不应被接受", "返回 ErrLease", err)
		}
		second, ok := q.Claim(expiry)
		if !ok {
			gradeFail(t, "拒绝过期结果后无法重新领取任务", "领取标记为 true", ok)
		}
		if err := q.Complete(first.ID, first.Attempt, expiry); !errors.Is(err, ErrLease) {
			gradeFail(t, "旧 worker 的尝试号覆盖了重新领取的状态", "返回 ErrLease", err)
		}
		if err := q.Complete(second.ID+1, second.Attempt, expiry); !errors.Is(err, ErrLease) {
			gradeFail(t, "不存在的任务编号可以提交结果", "返回 ErrLease", err)
		}
		if err := q.Complete(second.ID, second.Attempt, expiry); err != nil {
			gradeFail(t, "当前租约的结果被拒绝", "接受成功结果", err)
		}
		replayed := gradeSubmit(t, q, gradeScope, "lease")
		if replayed.ID != second.ID || replayed.Status != Succeeded {
			gradeFail(t, "完成后重放丢失了原任务的完成状态", fmt.Sprintf("返回同一任务 %d，状态为 succeeded", second.ID), replayed)
		}
		third := gradeSubmit(t, q, gradeScope, "next")
		if third.ID == second.ID {
			gradeFail(t, "新任务复用了已完成任务的编号", "释放容量后能创建有新编号的任务", third.ID)
		}
		gradeCompleteWhileSubmitting(t)
	})
}

// 几个 worker 同时交回结果，同时还有新任务入队，两边改的是同一份列表。
func gradeCompleteWhileSubmitting(t *testing.T) {
	t.Helper()
	const count = 8
	gradeRounds(func() {
		q := NewQueue(2*count, count, time.Minute)
		var running [count]Job
		for i := range count {
			gradeSubmit(t, q, gradeScope, fmt.Sprintf("running-%d", i))
		}
		for i := range count {
			job, ok := q.Claim(gradeNow)
			if !ok {
				gradeFail(t, "限额内的排队任务无法领取", "领取标记为 true", ok)
			}
			running[i] = job
		}
		var errs [2 * count]error
		gradeRace(2*count, func(worker int) {
			if worker < count {
				errs[worker] = q.Complete(running[worker].ID, running[worker].Attempt, gradeNow)
				return
			}
			_, errs[worker] = q.Submit(gradeScope, fmt.Sprintf("later-%d", worker), gradeRequest)
		})
		for _, err := range errs {
			if err != nil {
				gradeFail(t, "同时完成和提交时有调用失败", "全部成功", err)
			}
		}
		for i := range count {
			if job := gradeSubmit(t, q, gradeScope, fmt.Sprintf("running-%d", i)); job.Status != Succeeded {
				gradeFail(t, "同时完成和提交后，有任务的完成状态丢失", "succeeded", job.Status)
			}
			// 刚提交的任务都要能领到。从列表里移走别的任务时，它会从队列里消失。
			if _, ok := q.Claim(gradeNow); !ok {
				gradeFail(t, "同时完成和提交后，有排队的任务领不到了。查找任务和从列表移走它要在同一次加锁里完成", fmt.Sprintf("新提交的 %d 个任务都能领取", count), fmt.Sprintf("只领到 %d 个", i))
			}
			if _, err := q.Submit(gradeScope, fmt.Sprintf("more-%d", i), gradeRequest); err != nil {
				gradeFail(t, "同时完成和提交后，未完成任务的数量不对", fmt.Sprintf("还能提交 %d 个任务", count), fmt.Sprintf("第 %d 个得到 %v", i+1, err))
			}
		}
		if _, err := q.Submit(gradeScope, "overflow", gradeRequest); !errors.Is(err, ErrFull) {
			gradeFail(t, "同时完成和提交后，未完成任务的数量不对", fmt.Sprintf("已有 %d 个未完成任务，返回 ErrFull", 2*count), err)
		}
	})
}
