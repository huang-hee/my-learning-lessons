package tasklog

import (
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
