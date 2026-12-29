package tasklog

import (
	"errors"
	"testing"
	"time"
)

// 这个文件是你自己的测试：在练习目录里运行 go test 就会执行它，可以随便改、随便加。
// 判题用的是课程目录 tests/ 下的另一份测试，不看这个文件。

var (
	testScope = Scope{TenantID: "tenant-a", SubjectID: "operator-a", WorkspaceID: "workspace-a"}
	testPlan  = Plan{RunID: "run-1", TraceID: "11111111111111111111111111111111", Title: "住宿超标复核"}
)

func TestCreateKeepsRunID(t *testing.T) {
	s := NewStore(time.Now)
	job, created, err := s.Create(testScope, testPlan)
	if err != nil || !created || job.RunID != testPlan.RunID || job.TraceID != testPlan.TraceID {
		t.Errorf("首次派发得到 %+v created=%t err=%v", job, created, err)
	}
}

// #region test-late
func TestLateResultIsRejected(t *testing.T) {
	s := NewStore(time.Now)
	job, _, _ := s.Create(testScope, testPlan)
	record := func(attempt int, status, ticket string) error {
		return s.Record(testScope, job.RunID, job.ExecutionID, attempt, status, "测试", ticket)
	}
	for _, step := range []struct {
		attempt int
		status  string
	}{{1, "running"}, {1, "retry_wait"}, {2, "running"}} {
		if err := record(step.attempt, step.status, ""); err != nil {
			t.Fatalf("第 %d 次尝试 %s：%v", step.attempt, step.status, err)
		}
	}
	if err := record(1, "succeeded", "ticket-late"); !errors.Is(err, ErrConflict) {
		t.Errorf("第 1 次尝试的迟到结果应该被拒绝，得到 %v", err)
	}
	if found, _ := s.Lookup(testScope, job.RunID); found.TicketID != "" {
		t.Errorf("迟到结果写进了工单编号 %s", found.TicketID)
	}
}

// #endregion test-late
