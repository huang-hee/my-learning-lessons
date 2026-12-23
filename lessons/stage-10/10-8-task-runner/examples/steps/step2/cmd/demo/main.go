// 演示：两个名额，七个任务，看调度过程。每走完一步，这里就多一段能看的内容。
package main

import (
	"context"
	"errors"
	"fmt"
	"log"
	"strings"
	"time"

	runner "lesson/10-8-task-runner"
)

const tick = 100 * time.Millisecond

func main() {
	r, err := runner.New(runner.Config{
		Workers: 2, QueueLimit: 6, MaxAttempts: 3, AttemptTimeout: 600 * time.Millisecond,
		Backoff: func(attempt int) time.Duration { return time.Duration(attempt) * 300 * time.Millisecond },
	}, runner.DemoWorker)
	if err != nil {
		log.Fatal(err)
	}

	start := time.Now()
	fmt.Println("第 1 幕　提交 7 个任务，2 个名额，最多 6 个未完成")
	var jobs []string
	for _, plan := range []runner.Plan{
		{Title: "整理差旅制度", Scenario: "normal"},
		{Title: "同步组织架构", Scenario: "timeout_once"},
		{Title: "推送到旧系统", Scenario: "always_fail"},
		{Title: "生成周报", Scenario: "normal"},
		{Title: "重建索引", Scenario: "slow"},
		{Title: "归档附件", Scenario: "normal"},
		{Title: "再来一个", Scenario: "normal"},
	} {
		job, err := r.Submit(plan)
		if err != nil {
			fmt.Printf("  提交「%s」：%v\n", plan.Title, err)
			continue
		}
		jobs = append(jobs, job.ID)
	}

	victim := ""
	if len(jobs) > 0 {
		victim = jobs[len(jobs)-1]
	}
	fmt.Printf("\n第 2 幕　状态变化，0.5 秒时取消 %s\n", victim)
	cancelled := false
	seen := map[string]int{}
	for left := len(jobs); left > 0 && time.Since(start) < 6*time.Second; time.Sleep(5 * time.Millisecond) {
		if !cancelled && time.Since(start) > 500*time.Millisecond {
			cancelled = true
			if _, err := r.Cancel(victim); err != nil {
				fmt.Printf("  取消 %s：%v\n", victim, err)
			}
		}
		left = 0
		for _, id := range jobs {
			job := get(r, id)
			for _, event := range job.Events[seen[id]:] {
				fmt.Printf("  %4.1fs  %s  %-11s %s\n", event.OccurredAt.Sub(start).Seconds(), id, event.Status, event.Message)
			}
			seen[id] = len(job.Events)
			if !job.Status.Finished() {
				left++
			}
		}
	}

	fmt.Println("\n第 3 幕　每格 0.1 秒：· 排队　█ 执行　~ 等待重试")
	for _, id := range jobs {
		job := get(r, id)
		fmt.Printf("  %s  %s %s（%s）\n", id, chart(job, start), job.Status, job.Title)
	}

	fmt.Println("\n第 4 幕　关闭：只等 0.2 秒，执行中的任务要 0.4 秒")
	last, err := r.Submit(runner.Plan{Title: "关闭前提交的", Scenario: "normal"})
	if err != nil {
		log.Fatal(err)
	}
	ctx, cancel := context.WithTimeout(context.Background(), 200*time.Millisecond)
	defer cancel()
	fmt.Printf("  Shutdown 返回：%v\n", r.Shutdown(ctx))
	fmt.Printf("  %s 的结局：%s\n", last.ID, get(r, last.ID).Status)
	if _, err := r.Submit(runner.Plan{Title: "太晚了", Scenario: "normal"}); errors.Is(err, runner.ErrClosed) {
		fmt.Printf("  再提交：%v\n", err)
	}
}

func get(r *runner.Runner, id string) runner.Job {
	job, err := r.Get(id)
	if err != nil {
		log.Fatal(err)
	}
	return job
}

// chart 把事件画成时间条。
func chart(job runner.Job, start time.Time) string {
	marks := map[runner.JobStatus]string{runner.StatusQueued: "·", runner.StatusRunning: "█", runner.StatusRetryWait: "~"}
	var line strings.Builder
	at := 0
	for i, event := range job.Events {
		until := at
		if i+1 < len(job.Events) {
			until = int(job.Events[i+1].OccurredAt.Sub(start).Round(tick) / tick)
		} else if !event.Status.Finished() {
			until = int(time.Since(start) / tick)
		}
		line.WriteString(strings.Repeat(marks[event.Status], max(until-at, 0)))
		at = max(until, at)
	}
	return line.String()
}
