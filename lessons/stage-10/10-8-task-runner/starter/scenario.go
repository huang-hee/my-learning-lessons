package runner

import (
	"context"
	"time"
)

// region demo-worker

// ValidScenario 是任务类型的白名单。提交任务的人只能选类型，不能让服务执行任意命令。
func ValidScenario(scenario string) bool {
	switch scenario {
	case "normal", "slow", "timeout_once", "always_fail":
		return true
	}
	return false
}

// DemoWorker 用等待冒充真正的工作，演示各种结局。
func DemoWorker(ctx context.Context, work Work) Outcome {
	duration := 400 * time.Millisecond
	switch {
	case work.Scenario == "slow":
		duration = 3 * time.Second
	case work.Scenario == "timeout_once" && work.Attempt == 1:
		duration = time.Hour
	}
	timer := time.NewTimer(duration)
	defer timer.Stop()
	select {
	case <-ctx.Done():
		return Outcome{Status: AttemptCancelled, Message: "没有做完"}
	case <-timer.C:
	}
	if work.Scenario == "always_fail" {
		return Outcome{Status: AttemptFailed, Message: "对方系统返回 503"}
	}
	return Outcome{Status: AttemptSucceeded, Message: "已完成"}
}

// endregion demo-worker
