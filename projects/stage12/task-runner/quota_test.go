package main

import (
	"errors"
	"fmt"
	"path/filepath"
	"testing"
	"time"
)

func workspaceOf(tenant, subject string, n int) scope {
	return scope{tenant, subject, fmt.Sprintf("workspace-%d", n)}
}

// 换着工作区提交，直到被拒绝，返回被接收的数量。
func fillQueue(t *testing.T, s *store, tenant, subject string) int {
	t.Helper()
	for i := 0; ; i++ {
		_, _, err := s.create(workspaceOf(tenant, subject, i), fmt.Sprintf("run-%s-%d", subject, i), testPlan)
		if err != nil {
			if !errors.Is(err, errQueueFull) {
				t.Fatalf("应因队列已满被拒绝，实际 %v", err)
			}
			return i
		}
		if i > maxJobs {
			t.Fatal("一个用户的提交没有上限")
		}
	}
}

func TestOneSubjectCannotOccupyTheSharedQueue(t *testing.T) {
	s := newTestStore(t)
	if got := fillQueue(t, s, "tenant-1", "greedy"); got != maxSubjectQueue {
		t.Fatalf("多建工作区不应绕过用户上限，预期 %d，实际 %d", maxSubjectQueue, got)
	}
	mustCreate(t, s, workspaceOf("tenant-1", "colleague", 0), "run-colleague", testPlan)
	mustCreate(t, s, workspaceOf("tenant-2", "carol", 0), "run-carol", testPlan)
}

func TestFullQueueStillAcceptsATenantWithNothingQueued(t *testing.T) {
	s := newTestStore(t)
	for i := 0; ; i++ {
		tenant := fmt.Sprintf("tenant-%d", i)
		accepted := fillQueue(t, s, tenant, tenant+"-a") + fillQueue(t, s, tenant, tenant+"-b")
		if i == 0 && accepted != maxTenantQueue {
			t.Fatalf("一个租户最多占 %d 个，实际 %d", maxTenantQueue, accepted)
		}
		if accepted < maxTenantQueue {
			break
		}
	}
	late := workspaceOf("tenant-late", "carol", 0)
	for i := 0; i < reservedPerTenant; i++ {
		mustCreate(t, s, late, fmt.Sprintf("run-late-%d", i), testPlan)
	}
	if _, _, err := s.create(late, "run-late-next", testPlan); !errors.Is(err, errQueueFull) {
		t.Fatalf("保底名额用完后应按总队列已满拒绝，实际 %v", err)
	}
}

func TestClaimAlternatesBetweenTenantsAndSubjects(t *testing.T) {
	s := newTestStore(t)
	now := time.Now().UTC()
	s.now = func() time.Time { now = now.Add(time.Millisecond); return now }
	for i := 0; i < 4; i++ {
		mustCreate(t, s, workspaceOf("tenant-1", "greedy", i), fmt.Sprintf("greedy-%d", i), testPlan)
	}
	mustCreate(t, s, workspaceOf("tenant-1", "colleague", 0), "colleague", testPlan)
	mustCreate(t, s, workspaceOf("tenant-2", "carol", 0), "carol-0", testPlan)
	mustCreate(t, s, workspaceOf("tenant-2", "carol", 0), "carol-1", testPlan)

	first := mustClaim(t, s)
	second := mustClaim(t, s)
	if got := []string{first.work.RunID, second.work.RunID}; got[0] != "greedy-0" || got[1] != "carol-0" {
		t.Fatalf("两个执行名额应分给两个租户，实际 %v", got)
	}
	var order []string
	for _, running := range []*claim{first, second} {
		if err := s.finish(running, success); err != nil {
			t.Fatal(err)
		}
	}
	for i := 0; i < 5; i++ {
		c := mustClaim(t, s)
		order = append(order, c.work.RunID)
		if err := s.finish(c, success); err != nil {
			t.Fatal(err)
		}
	}
	want := []string{"colleague", "carol-1", "greedy-1", "greedy-2", "greedy-3"}
	if fmt.Sprint(order) != fmt.Sprint(want) {
		t.Fatalf("应先轮换租户，再轮换租户内的用户，预期 %v，实际 %v", want, order)
	}
}

func TestHistoryDropsOldestFinishedJobAndKeepsTicketNumbersUnique(t *testing.T) {
	s := newTestStore(t)
	now := time.Now().UTC()
	s.now = func() time.Time { now = now.Add(time.Second); return now }
	other := workspaceOf("tenant-2", "carol", 0)
	mustCreate(t, s, other, "run-other", testPlan)
	if err := s.finish(mustClaim(t, s), success); err != nil {
		t.Fatal(err)
	}

	dead := mustCreate(t, s, testOwner, "run-dead", testPlan)
	for i := 1; i <= maxAttempts; i++ {
		if err := s.finish(mustClaim(t, s), Outcome{Status: attemptFailed, Message: "下游暂不可用"}); err != nil {
			t.Fatal(err)
		}
		now = now.Add(RetryBackoff(i))
	}
	numbers := map[string]bool{}
	for i := 0; i < maxTenantJobs+5; i++ {
		id := fmt.Sprintf("run-%d", i)
		mustCreate(t, s, testOwner, id, testPlan)
		if err := s.finish(mustClaim(t, s), success); err != nil {
			t.Fatal(err)
		}
		done, _ := s.get(testOwner, id)
		if done.TicketID == nil || numbers[*done.TicketID] {
			t.Fatalf("第 %d 个任务的工单号为空或重复: %v", i, done.TicketID)
		}
		numbers[*done.TicketID] = true
	}
	if _, err := s.get(testOwner, "run-0"); !errors.Is(err, errNotFound) {
		t.Fatalf("应清理本租户最早结束的任务，实际 %v", err)
	}
	if kept, err := s.get(testOwner, "run-dead"); err != nil || kept.ID != dead.ID {
		t.Fatalf("死信还可能重新执行，应最后清理，实际 %v", err)
	}
	if _, err := s.get(other, "run-other"); err != nil {
		t.Fatalf("不应清理其他租户的任务，实际 %v", err)
	}
	if !numbers["WO-1002"] || numbers["WO-1001"] {
		t.Fatal("工单号应在租户内从死信任务占用的 WO-1001 之后连续分配")
	}

	last := s.records[jobKey{testOwner, fmt.Sprintf("run-%d", maxTenantJobs+4)}].TicketNumber
	if err := s.close(); err != nil {
		t.Fatal(err)
	}
	reopened, err := openStore(s.path)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = reopened.close() })
	mustCreate(t, reopened, testOwner, "run-after-restart", testPlan)
	if next := reopened.records[jobKey{testOwner, "run-after-restart"}].TicketNumber; next <= last {
		t.Fatalf("重启后工单号应继续递增，重启前 %s，重启后 %s", last, next)
	}
}

// addFinished 直接放入一个已成功的任务，省去逐个写快照。
func addFinished(s *store, owner scope, id string, at time.Time) {
	r := &record{Scope: owner, Plan: testPlan, Job: job{ID: "job-" + id, RunID: id, WorkspaceID: owner.WorkspaceID}}
	r.newExecution("exec-"+id, at, "任务已排队")
	r.transition(at, statusSucceeded, "复核工单已创建", nil)
	s.records[jobKey{owner, id}] = r
}

func TestFullHistoryDropsJobsOfTheLargestTenant(t *testing.T) {
	s := newTestStore(t)
	at := time.Now().UTC()
	add := func(owner scope, id string) {
		at = at.Add(time.Second)
		addFinished(s, owner, id, at)
	}
	small := workspaceOf("tenant-small", "bob", 0)
	add(small, "small-0")
	for i := 0; len(s.records) < maxJobs; i++ {
		add(workspaceOf(fmt.Sprintf("tenant-%d", i%5), "alice", 0), fmt.Sprintf("run-%d", i))
	}
	mustCreate(t, s, workspaceOf("tenant-new", "carol", 0), "run-new", testPlan)
	if len(s.records) != maxJobs {
		t.Fatalf("记录总数应保持在 %d，实际 %d", maxJobs, len(s.records))
	}
	if _, err := s.get(small, "small-0"); err != nil {
		t.Fatalf("应从记录最多的租户清理，不应清理小租户，实际 %v", err)
	}
}

func TestExpiredDispatchCancellationsAreRemoved(t *testing.T) {
	path := filepath.Join(t.TempDir(), "tasks.json")
	s, err := openStore(path)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = s.close() })
	now := time.Now().UTC()
	s.now = func() time.Time { return now }
	for _, id := range []string{"run-1", "run-2"} {
		if _, err := s.cancel(testOwner, id, true); err != nil {
			t.Fatal(err)
		}
	}
	now = now.Add(cancelledDispatchTTL)
	if _, err := s.cancel(testOwner, "run-3", true); err != nil {
		t.Fatal(err)
	}
	if len(s.cancelledDispatches) != 1 {
		t.Fatalf("过期的派发取消记录应清理，实际剩 %d 条", len(s.cancelledDispatches))
	}
	if _, _, err := s.create(testOwner, "run-3", testPlan); !errors.Is(err, errDispatchClosed) {
		t.Fatalf("有效期内仍应拒绝迟到的派发，实际 %v", err)
	}
}

func TestLateDispatchOfAnEvictedJobNeverCreatesASecondTicket(t *testing.T) {
	path := filepath.Join(t.TempDir(), "tasks.json")
	s, err := openStore(path)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = s.close() })
	now := time.Now().UTC()
	s.now = func() time.Time { return now }
	for i := 0; i < maxTenantJobs; i++ {
		addFinished(s, testOwner, fmt.Sprintf("run-%d", i), now.Add(time.Duration(i)*time.Millisecond))
	}
	mustCreate(t, s, testOwner, "run-next", testPlan)
	other := workspaceOf("tenant-2", "carol", 0)
	replay := func(after time.Duration) error {
		now = now.Add(after)
		// 过期记录随下一次写入清理，先写一次再重放。
		if _, err := s.cancel(other, fmt.Sprintf("run-at-%d", now.UnixNano()), true); err != nil {
			t.Fatal(err)
		}
		_, _, err := s.create(testOwner, "run-0", testPlan)
		return err
	}
	if _, err := s.get(testOwner, "run-0"); !errors.Is(err, errNotFound) {
		t.Fatalf("最早的任务应已清理，实际 %v", err)
	}
	if err := replay(61 * time.Minute); !errors.Is(err, errDispatchClosed) {
		t.Fatalf("一小时后仍应拒绝迟到的派发，实际 %v", err)
	}

	if err := s.close(); err != nil {
		t.Fatal(err)
	}
	if s, err = openStore(path); err != nil {
		t.Fatal(err)
	}
	s.now = func() time.Time { return now }
	if err := replay(evictedRunTTL - 62*time.Minute); !errors.Is(err, errDispatchClosed) {
		t.Fatalf("重启后，期限内仍应拒绝迟到的派发，实际 %v", err)
	}
	if err := replay(time.Minute); err != nil {
		t.Fatalf("超过期限后应清理记录，实际错误 %v", err)
	}
	if _, kept := s.evictedRuns[jobKey{testOwner, "run-0"}]; kept {
		t.Fatal("超过期限的记录仍留在任务库里")
	}
}

func TestFullEvictionLogRefusesNewJobsInsteadOfForgetting(t *testing.T) {
	s := newTestStore(t)
	for i := 0; i < maxTenantJobs; i++ {
		addFinished(s, testOwner, fmt.Sprintf("run-%d", i), s.now())
	}
	for i := 0; i < maxTenantEvicted; i++ {
		s.evictedRuns[jobKey{testOwner, fmt.Sprintf("old-%d", i)}] = s.now()
	}
	if _, _, err := s.create(testOwner, "run-next", testPlan); !errors.Is(err, errHistoryFull) {
		t.Fatalf("防重记录已满时应拒绝新任务，实际 %v", err)
	}
	if len(s.records) != maxTenantJobs || len(s.evictedRuns) != maxTenantEvicted {
		t.Fatalf("拒绝新任务时不应清理记录，实际 %d 和 %d", len(s.records), len(s.evictedRuns))
	}
	mustCreate(t, s, workspaceOf("tenant-2", "carol", 0), "run-carol", testPlan)
}
