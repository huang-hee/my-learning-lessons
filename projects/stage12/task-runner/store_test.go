package main

import (
	"context"
	"errors"
	"fmt"
	"path/filepath"
	"sync"
	"testing"
	"time"
)

var (
	testOwner = scope{"tenant-1", "operator-1", "workspace-1"}
	testPlan  = plan{"0123456789abcdef0123456789abcdef", "上海住宿超标复核", "每晚 680 元，超过上限 30 元，请补充说明。", scenarioNormal}
	success   = Outcome{Status: attemptSucceeded, Message: "复核工单已创建"}
)

func TestCreateCoalescesConcurrentRequests(t *testing.T) {
	s := newTestStore(t)
	const requests = 24
	var group sync.WaitGroup
	ids, created := make(chan string, requests), make(chan bool, requests)
	for i := 0; i < requests; i++ {
		group.Add(1)
		go func() {
			defer group.Done()
			j, first, err := s.create(testOwner, "run-1", testPlan)
			if err != nil {
				t.Error(err)
				return
			}
			ids <- j.ID
			created <- first
		}()
	}
	group.Wait()
	close(ids)
	close(created)

	var id string
	for got := range ids {
		if id == "" {
			id = got
		}
		if id != got {
			t.Fatalf("并发创建返回不同任务 ID: %q 和 %q", id, got)
		}
	}
	createdCount := 0
	for first := range created {
		if first {
			createdCount++
		}
	}
	if createdCount != 1 || len(s.records) != 1 {
		t.Fatalf("预期创建一个任务，实际创建 %d 次，记录 %d 条", createdCount, len(s.records))
	}
	changed := testPlan
	changed.Title += "（修改）"
	if _, _, err := s.create(testOwner, "run-1", changed); !errors.Is(err, errKeyConflict) {
		t.Fatalf("同一个 run 改参数应冲突，实际 %v", err)
	}
}

func TestQueueLimitsReleaseWhenAJobIsCancelled(t *testing.T) {
	s := newTestStore(t)
	for i := 0; i < maxOutstanding; i++ {
		owner := testOwner
		owner.WorkspaceID = fmt.Sprintf("workspace-%d", i/maxScopeQueue)
		mustCreate(t, s, owner, fmt.Sprintf("run-%d", i), testPlan)
	}
	full := testOwner
	full.WorkspaceID = "workspace-0"
	other := testOwner
	other.WorkspaceID = "workspace-other"
	for _, owner := range []scope{full, other} {
		if _, _, err := s.create(owner, "run-next", testPlan); !errors.Is(err, errQueueFull) {
			t.Fatalf("总队列满应拒绝 %v，实际 %v", owner, err)
		}
	}
	if _, err := s.cancel(full, "run-0", false); err != nil {
		t.Fatal(err)
	}
	mustCreate(t, s, other, "run-next", testPlan)
	secondFull := testOwner
	secondFull.WorkspaceID = "workspace-1"
	if _, err := s.cancel(other, "run-next", false); err != nil {
		t.Fatal(err)
	}
	if _, _, err := s.create(secondFull, "run-scope-full", testPlan); !errors.Is(err, errQueueFull) {
		t.Fatalf("单作用域队列满应拒绝，实际 %v", err)
	}
}

func TestLeaseExpiryRejectsStaleResultBeforeAndAfterReclaim(t *testing.T) {
	s := newTestStore(t)
	now := time.Now().UTC()
	s.now = func() time.Time { return now }
	mustCreate(t, s, testOwner, "run-1", testPlan)
	old := mustClaim(t, s)
	now = old.work.LeaseUntil

	if err := s.finish(old, success); err != nil {
		t.Fatal(err)
	}
	before, _ := s.get(testOwner, "run-1")
	if before.Status != statusRunning || before.TicketID != nil {
		t.Fatalf("到期租约提交改变了状态: %s", before.Status)
	}
	if err := s.recoverLeases(now, false); err != nil {
		t.Fatal(err)
	}
	now = now.Add(RetryBackoff(1))
	next := mustClaim(t, s)
	if next.work.Attempt != 2 || next.work.LeaseID == old.work.LeaseID {
		t.Fatalf("预期为第二次尝试发新租约，实际 %+v", next.work)
	}
	if err := s.finish(old, success); err != nil {
		t.Fatal(err)
	}
	running, _ := s.get(testOwner, "run-1")
	if running.Status != statusRunning || running.TicketID != nil {
		t.Fatalf("老租约覆盖了重新领取的任务: %s", running.Status)
	}
	if err := s.finish(next, success); err != nil {
		t.Fatal(err)
	}
	done, _ := s.get(testOwner, "run-1")
	if done.Status != statusSucceeded || done.TicketID == nil ||
		done.Executions[0].Attempts[0].Status != attemptTimedOut ||
		done.Executions[0].Attempts[1].Status != attemptSucceeded {
		t.Fatalf("恢复后任务和尝试记录不一致: %+v", done)
	}
}

func TestRestartRecoversLeaseAndPersistsSingleTicket(t *testing.T) {
	path := filepath.Join(t.TempDir(), "tasks.json")
	s, err := openStore(path)
	if err != nil {
		t.Fatal(err)
	}
	defer func() {
		if s != nil {
			_ = s.close()
		}
	}()
	initial := mustCreate(t, s, testOwner, "run-1", testPlan)
	old := mustClaim(t, s)
	if _, err := openStore(path); err == nil {
		t.Fatal("同一数据库应拒绝第二个写入者")
	}
	if err := s.close(); err != nil {
		t.Fatal(err)
	}
	s, err = openStore(path)
	if err != nil {
		t.Fatal(err)
	}
	now := time.Now().UTC().Add(time.Second)
	s.now = func() time.Time { return now }
	recovered, _ := s.get(testOwner, "run-1")
	if recovered.Status != statusRetryWait || recovered.Executions[0].Attempts[0].Status != attemptFailed {
		t.Fatalf("重启后应保留中断尝试并退避，实际 %+v", recovered)
	}
	next := mustClaim(t, s)
	if err := s.finish(old, success); err != nil {
		t.Fatal(err)
	}
	if err := s.finish(next, success); err != nil {
		t.Fatal(err)
	}
	if err := s.close(); err != nil {
		t.Fatal(err)
	}
	s, err = openStore(path)
	if err != nil {
		t.Fatal(err)
	}
	final, existed, err := s.create(testOwner, "run-1", testPlan)
	record := s.records[jobKey{testOwner, "run-1"}]
	if err != nil || existed || final.ID != initial.ID || final.Status != statusSucceeded ||
		final.TicketID == nil || len(s.records) != 1 || record.Ticket == nil ||
		record.Ticket.Number != *final.TicketID || record.Ticket.Number != "WO-1001" ||
		record.Ticket.ID == record.Ticket.Number || record.Ticket.Title != testPlan.Title ||
		record.Ticket.Description != testPlan.Description {
		t.Fatalf("预计重放原任务和唯一完整工单，实际 %+v，错误 %v", final, err)
	}
	for i, e := range final.Events {
		if e.Seq != i+1 || e.RunID != final.RunID || e.JobID != final.ID ||
			e.ExecutionID != final.Executions[0].ID || e.TraceID != testPlan.TraceID {
			t.Fatalf("第 %d 条事件未保留历史关联: %+v", i, e)
		}
	}
}

func TestDispatchCancellationSurvivesRestartWithAndWithoutJob(t *testing.T) {
	s := newTestStore(t)
	initial := mustCreate(t, s, testOwner, "run-accepted", testPlan)
	lease := mustClaim(t, s)
	missing, err := s.cancel(testOwner, "run-delayed", true)
	if err != nil || missing.ID != "" {
		t.Fatalf("应阻止派发且不创建任务，实际 %+v，错误 %v", missing, err)
	}
	cancelled, err := s.cancel(testOwner, "run-accepted", true)
	if err != nil || cancelled.ID != initial.ID || cancelled.Status != statusCancelled {
		t.Fatalf("应取消原任务，实际 %+v，错误 %v", cancelled, err)
	}
	if err := s.finish(lease, success); err != nil {
		t.Fatal(err)
	}
	if err := s.close(); err != nil {
		t.Fatal(err)
	}
	reopened, err := openStore(s.path)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = reopened.close() })
	if _, _, err := reopened.create(testOwner, "run-delayed", testPlan); !errors.Is(err, errDispatchClosed) {
		t.Fatalf("重启后仍应拒绝迟到的派发，实际 %v", err)
	}
	if j, err := reopened.cancel(testOwner, "run-delayed", true); err != nil || j.ID != "" {
		t.Fatalf("重放取消应确认无任务，实际 %+v，错误 %v", j, err)
	}
	if j, _, err := reopened.create(testOwner, "run-accepted", testPlan); err != nil ||
		j.ID != initial.ID || j.Status != statusCancelled || j.TicketID != nil ||
		len(j.Executions) != 1 || j.Executions[0].Attempts[0].Status != attemptCancelled {
		t.Fatalf("应保留原已取消的尝试且无工单，实际 %+v，错误 %v", j, err)
	}
	if claim, err := reopened.claim(context.Background()); err != nil || claim != nil {
		t.Fatalf("取消后不应有任务可领取，实际 %+v，错误 %v", claim, err)
	}
	other := testOwner
	other.SubjectID = "operator-2"
	mustCreate(t, reopened, other, "run-delayed", testPlan)
}

func TestRetryPreservesOldExecutionAndDeduplicatesReplay(t *testing.T) {
	s := newTestStore(t)
	now := time.Now().UTC()
	s.now = func() time.Time { return now }
	original := mustCreate(t, s, testOwner, "run-1", testPlan)
	for i := 1; i <= maxAttempts; i++ {
		c := mustClaim(t, s)
		if c.work.Attempt != i {
			t.Fatalf("尝试编号应为 %d，实际 %d", i, c.work.Attempt)
		}
		if err := s.finish(c, Outcome{Status: attemptFailed, Message: "下游暂不可用"}); err != nil {
			t.Fatal(err)
		}
		now = now.Add(RetryBackoff(i))
	}
	dead, _ := s.get(testOwner, "run-1")
	if dead.Status != statusDeadLetter || dead.TicketID != nil || len(dead.Executions[0].Attempts) != 3 {
		t.Fatalf("达到上限应进入死信，实际 %+v", dead)
	}
	execID := original.Executions[0].ID
	if _, err := s.retry(testOwner, "run-1", "another", "retry-1"); !errors.Is(err, errStateConflict) {
		t.Fatalf("过期的 executionId 应冲突，实际 %v", err)
	}
	queued, err := s.retry(testOwner, "run-1", execID, "retry-1")
	if err != nil || len(queued.Executions) != 2 || queued.Executions[0].Status != statusDeadLetter ||
		queued.Executions[1].ID == execID || queued.Executions[1].Attempts == nil {
		t.Fatalf("重试应保留旧执行且添加新执行，实际 %+v，错误 %v", queued, err)
	}
	if _, err := s.retry(testOwner, "run-1", "another", "retry-1"); !errors.Is(err, errKeyConflict) {
		t.Fatalf("同键异参应冲突，实际 %v", err)
	}
	if err := s.finish(mustClaim(t, s), success); err != nil {
		t.Fatal(err)
	}
	done, err := s.retry(testOwner, "run-1", execID, "retry-1")
	if err != nil || done.Status != statusSucceeded || len(done.Executions) != 2 || done.TicketID == nil ||
		len(done.Executions[1].Attempts) != 1 || done.Executions[1].Attempts[0].Number != 1 {
		t.Fatalf("重放重试键应读回新执行结果，实际 %+v，错误 %v", done, err)
	}
}

func TestFailedPersistenceDoesNotPublishSuccessOrTicket(t *testing.T) {
	s := newTestStore(t)
	mustCreate(t, s, testOwner, "run-1", testPlan)
	c := mustClaim(t, s)
	s.path = filepath.Join(t.TempDir(), "missing", "tasks.json")
	if err := s.finish(c, success); err == nil {
		t.Fatal("目标目录不存在，保存应失败")
	}
	record := s.records[c.key]
	if record.Job.Status != statusRunning || record.Ticket != nil || record.Job.TicketID != nil || len(record.Job.Events) != 2 {
		t.Fatalf("保存失败不得发布状态或工单，实际 %+v", record)
	}
}

func mustCreate(t *testing.T, s *store, owner scope, runID string, request plan) job {
	t.Helper()
	j, created, err := s.create(owner, runID, request)
	if err != nil || !created {
		t.Fatalf("任务应首次创建: %q，错误 %v", runID, err)
	}
	return j
}

func mustClaim(t *testing.T, s *store) *claim {
	t.Helper()
	c, err := s.claim(context.Background())
	if err != nil || c == nil {
		t.Fatalf("应领取可执行任务，实际 %v，错误 %v", c, err)
	}
	return c
}

func newTestStore(t *testing.T) *store {
	t.Helper()
	s, err := openStore(filepath.Join(t.TempDir(), "tasks.json"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = s.close() })
	return s
}
