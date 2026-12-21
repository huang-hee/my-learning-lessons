package main

import (
	"context"
	"errors"
	"strings"
	"time"
)

type Task struct {
	Name  string
	Delay time.Duration
}

func doWork(ctx context.Context, task Task) (string, error) {
	timer := time.NewTimer(task.Delay)
	defer timer.Stop()
	select {
	case <-timer.C:
		return strings.ToUpper(task.Name), nil
	case <-ctx.Done():
		return "", ctx.Err()
	}
}

func runTasks(ctx context.Context, tasks []Task) ([]string, error) {
	type result struct {
		index int
		value string
		err   error
	}
	completed := make(chan result, len(tasks))
	for index, task := range tasks {
		go func() {
			value, err := doWork(ctx, task)
			completed <- result{index: index, value: value, err: err}
		}()
	}

	values := make([]string, len(tasks))
	for completedCount := 0; completedCount < len(tasks); completedCount++ {
		select {
		case item := <-completed:
			if item.err != nil {
				if errors.Is(item.err, context.Canceled) || errors.Is(item.err, context.DeadlineExceeded) {
					return nil, item.err
				}
				return nil, item.err
			}
			values[item.index] = item.value
		case <-ctx.Done():
			return nil, ctx.Err()
		}
	}
	return values, nil
}

func main() {
	ctx, cancel := context.WithTimeout(context.Background(), 100*time.Millisecond)
	defer cancel()
	values, err := runTasks(ctx, []Task{{Name: "first", Delay: 10 * time.Millisecond}, {Name: "second", Delay: 20 * time.Millisecond}})
	if err != nil {
		println("cancelled:", err.Error())
		return
	}
	println(strings.Join(values, ","))
}
