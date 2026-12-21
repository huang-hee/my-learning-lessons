package main

import (
	"fmt"
	"time"

	"example.com/tasklog"
)

func main() {
	store := tasklog.NewStore(time.Now)
	scope := tasklog.Scope{TenantID: "tenant-a", SubjectID: "reader-a", WorkspaceID: "workspace-a"}
	plan := tasklog.Plan{
		RunID: "run-42", TraceID: "11111111111111111111111111111111",
		Title: "上海住宿超标复核", Description: "每晚 680 元，超过上限 30 元，请补充说明。", Scenario: "timeout_once",
	}

	fmt.Println("第 1 幕　相同运行再次派发")
	job, created, err := store.Create(scope, plan)
	fmt.Printf("首次创建=%t，状态=%s，任务=%s，错误=%v\n", created, job.Status, job.JobID, err)
	replayed, created, err := store.Create(scope, plan)
	fmt.Printf("重放创建=%t，任务=%s，错误=%v\n", created, replayed.JobID, err)

	fmt.Println("第 2 幕　一次执行里的两次尝试")
	records := []struct {
		attempt int
		status  string
		message string
		ticket  string
	}{
		{1, "running", "开始首次尝试", ""},
		{1, "retry_wait", "首次超时，等待重试", ""},
		{2, "running", "开始第二次尝试", ""},
		{2, "succeeded", "复核工单已创建", "ticket-42"},
	}
	for _, record := range records {
		err := store.Record(scope, plan.RunID, job.ExecutionID, record.attempt, record.status, record.message, record.ticket)
		if err != nil {
			fmt.Println("记录进度失败：", err)
			break
		}
	}
	result, err := store.Lookup(scope, plan.RunID)
	fmt.Printf("运行=%s，执行=%s，状态=%s，工单=%s，错误=%v\n", result.RunID, result.ExecutionID, result.Status, result.TicketID, err)

	fmt.Println("第 3 幕　从已应用的序号 3 继续读")
	events, err := store.Events(scope, plan.RunID, 3)
	fmt.Printf("事件数=%d，错误=%v\n", len(events), err)
	for _, event := range events {
		attempt := "-"
		if event.Attempt != nil {
			attempt = fmt.Sprint(*event.Attempt)
		}
		fmt.Printf("#%d %s attempt=%s trace=%s\n", event.Seq, event.Status, attempt, event.TraceID)
	}
}
