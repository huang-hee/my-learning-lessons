package main

import (
	"errors"
	"fmt"
	"lesson/taskqueue"
	"time"
)

func main() {
	scope := taskqueue.Scope{TenantID: "local", SubjectID: "alice", WorkspaceID: "travel"}
	req := taskqueue.Request{
		Title:       "上海住宿超标复核",
		Description: "每晚 680 元，超过上限 30 元，请补充说明。",
		Scenario:    "normal",
	}
	now := time.Date(2026, 1, 1, 10, 0, 0, 0, time.UTC)

	replay(scope, req)
	limits(scope, req, now)
	lease(scope, req, now)
}

// region replay
func replay(scope taskqueue.Scope, req taskqueue.Request) {
	fmt.Println("第 1 幕　请求重发")
	q := taskqueue.NewQueue(2, 1, time.Minute)
	job, err := q.Submit(scope, "ticket-1", req)
	if err != nil {
		fmt.Println(err)
		return
	}
	prior, err := q.Submit(scope, "ticket-1", req)
	fmt.Printf("同键同参返回同一个 Job：%t\n", err == nil && job.ID == prior.ID)
	req.Scenario = "slow"
	_, err = q.Submit(scope, "ticket-1", req)
	fmt.Printf("同键异参发生冲突：%t\n", errors.Is(err, taskqueue.ErrConflict))
}

// endregion replay

// region limits
func limits(scope taskqueue.Scope, req taskqueue.Request, now time.Time) {
	fmt.Println("第 2 幕　两个限额")
	q := taskqueue.NewQueue(2, 1, time.Minute)
	_, firstErr := q.Submit(scope, "ticket-1", req)
	_, secondErr := q.Submit(scope, "ticket-2", req)
	if firstErr != nil || secondErr != nil {
		fmt.Println("尚未入队")
		return
	}
	_, err := q.Submit(scope, "ticket-3", req)
	fmt.Printf("第 3 个未完成任务被拒绝：%t\n", errors.Is(err, taskqueue.ErrFull))
	_, first := q.Claim(now)
	_, second := q.Claim(now)
	fmt.Printf("第 1、2 个领取请求成功：%t、%t\n", first, second)
}

// endregion limits

// region lease
func lease(scope taskqueue.Scope, req taskqueue.Request, now time.Time) {
	fmt.Println("第 3 幕　旧 worker 迟到")
	q := taskqueue.NewQueue(1, 1, time.Minute)
	_, _ = q.Submit(scope, "ticket-1", req)
	first, ok := q.Claim(now)
	if !ok {
		fmt.Println("尚未领取")
		return
	}
	atExpiry := now.Add(time.Minute)
	second, ok := q.Claim(atExpiry)
	if !ok {
		fmt.Println("到期后仍未重新领取")
		return
	}
	fmt.Printf("重新领取同一 Job %d，尝试 %d → %d\n", second.ID, first.Attempt, second.Attempt)
	stale := q.Complete(first.ID, first.Attempt, atExpiry)
	fmt.Printf("旧 worker 的结果被拒绝：%t\n", errors.Is(stale, taskqueue.ErrLease))
	err := q.Complete(second.ID, second.Attempt, atExpiry)
	fmt.Printf("新 worker 的结果被接受：%t\n", err == nil)
}

// endregion lease
