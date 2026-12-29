package worker

import (
	"context"
	"testing"
	"time"
)

// 这个文件是你自己的测试：在练习目录里运行 go test 就会执行它，可以随便改、随便加。
// 判题用的是课程目录 tests/ 下的另一份测试，不看这个文件。

func testRunner() Runner {
	return Runner{
		Limit: 1, AttemptTimeout: time.Second, MaxAttempts: 3,
		BaseDelay: time.Millisecond, MaxDelay: 4 * time.Millisecond,
	}
}

func TestFirstAttemptSucceeds(t *testing.T) {
	jobs := []Execution{{RunID: "run-1", JobID: "job-1", ExecutionID: "ex-1"}}
	results := testRunner().Run(context.Background(), jobs, func(context.Context, Execution, int) error {
		return nil
	})
	if len(results) != 1 || results[0].Status != Succeeded || len(results[0].Attempts) != 1 {
		t.Errorf("一次就成功的执行，得到 %+v", results)
	}
}
