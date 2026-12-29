package taskqueue

import (
	"errors"
	"testing"
	"time"
)

// 这个文件是你自己的测试：在练习目录里运行 go test 就会执行它，可以随便改、随便加。
// 判题用的是课程目录 tests/ 下的另一份测试，不看这个文件。

var (
	testScope   = Scope{TenantID: "local", SubjectID: "alice", WorkspaceID: "travel"}
	testRequest = Request{Title: "上海住宿超标复核", Description: "请补充说明。", Scenario: "normal"}
	testNow     = time.Date(2026, 1, 1, 10, 0, 0, 0, time.UTC)
)

func mustSubmit(t *testing.T, q *Queue, key string) Job {
	t.Helper()
	job, err := q.Submit(testScope, key, testRequest)
	if err != nil {
		t.Fatalf("Submit(%q) 返回了错误：%v", key, err)
	}
	return job
}

func TestSubmitTwiceReturnsSameJob(t *testing.T) {
	q := NewQueue(2, 1, time.Minute)
	first := mustSubmit(t, q, "ticket-1")
	if again := mustSubmit(t, q, "ticket-1"); again.ID != first.ID {
		t.Errorf("重发得到了另一个任务：%d 和 %d", first.ID, again.ID)
	}
}

// region stale
func TestLateResultIsRejected(t *testing.T) {
	q := NewQueue(1, 1, time.Minute)
	mustSubmit(t, q, "ticket-1")
	old, _ := q.Claim(testNow)

	expiry := testNow.Add(time.Minute)
	if err := q.Complete(old.ID, old.Attempt, expiry); !errors.Is(err, ErrLease) {
		t.Errorf("到期这一刻交回的结果应当被拒绝，得到 %v", err)
	}
	current, ok := q.Claim(expiry)
	if !ok || current.Attempt != old.Attempt+1 {
		t.Fatalf("到期后应当能领到第 %d 次尝试，得到 %+v", old.Attempt+1, current)
	}
	if err := q.Complete(old.ID, old.Attempt, expiry); !errors.Is(err, ErrLease) {
		t.Errorf("旧尝试号应当被拒绝，得到 %v", err)
	}
	if err := q.Complete(current.ID, current.Attempt, expiry); err != nil {
		t.Errorf("持有有效租约的结果应当被接受，得到 %v", err)
	}
}

// endregion stale
