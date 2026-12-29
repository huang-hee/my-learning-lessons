package taskqueue

import (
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
