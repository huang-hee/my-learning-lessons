package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"os"
	"time"

	"worker"
)

func main() {
	runner := worker.Runner{
		Limit: 2, AttemptTimeout: 60 * time.Millisecond,
		MaxAttempts: 3, BaseDelay: 5 * time.Millisecond, MaxDelay: 20 * time.Millisecond,
	}

	fmt.Println("第 1 幕　首次超时，自动恢复")
	first := runner.Run(context.Background(), []worker.Execution{exampleExecution("timeout")}, timeoutOnce)[0]
	show(first)

	fmt.Println("第 2 幕　取消正在执行的工单")
	ctx, cancel := context.WithCancel(context.Background())
	stopped := runner.Run(ctx, []worker.Execution{exampleExecution("cancel")}, func(child context.Context, _ worker.Execution, _ int) error {
		cancel()
		<-child.Done()
		return child.Err()
	})[0]
	show(stopped)

	fmt.Println("第 3 幕　持续失败进入死信，下游恢复后人工重试")
	dead := runner.Run(context.Background(), []worker.Execution{exampleExecution("hotel")}, offline)[0]
	show(dead)
	if restarted, ok := worker.RetryDeadLetter(dead, "ex-hotel-retry"); ok {
		show(runner.Run(context.Background(), []worker.Execution{restarted}, createTicket)[0])
		fmt.Printf("旧执行仍是 %s\n", dead.Status)
	}

	fmt.Println("第 4 幕　用字段关联执行日志")
	runner.Logger = slog.New(slog.NewJSONHandler(os.Stdout, &slog.HandlerOptions{
		ReplaceAttr: func(_ []string, attr slog.Attr) slog.Attr {
			if attr.Key == slog.TimeKey {
				return slog.Attr{}
			}
			return attr
		},
	}))
	runner.Run(context.Background(), []worker.Execution{exampleExecution("logged")}, offline)
}

func exampleExecution(id string) worker.Execution {
	return worker.Execution{
		RunID: "run-" + id, JobID: "job-" + id, ExecutionID: "ex-" + id,
		TraceID: fmt.Sprintf("%032x", id),
	}
}

// #region callbacks
func timeoutOnce(ctx context.Context, execution worker.Execution, attempt int) error {
	if attempt == 1 {
		if _, ok := ctx.Deadline(); !ok {
			return errors.New("没有配置尝试超时")
		}
		<-ctx.Done()
		return ctx.Err()
	}
	return createTicket(ctx, execution, attempt)
}

func offline(_ context.Context, _ worker.Execution, _ int) error {
	return errors.New("工单服务暂时不可用")
}

func createTicket(ctx context.Context, execution worker.Execution, _ int) error {
	if err := ctx.Err(); err != nil {
		return err
	}
	fmt.Printf("创建模拟工单：%s\n", execution.JobID)
	return nil
}

// #endregion callbacks

func show(result worker.Result) {
	statuses := make([]string, 0, len(result.Attempts))
	for _, attempt := range result.Attempts {
		statuses = append(statuses, attempt.Status)
	}
	history, _ := json.Marshal(statuses)
	fmt.Printf("%s → %s %s\n", result.Execution.ExecutionID, result.Status, history)
}
