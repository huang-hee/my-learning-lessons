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
	results := make(chan string, len(tasks))
	errorsCh := make(chan error, len(tasks))
	for _, task := range tasks {
		go func() {
			value, err := doWork(ctx, task)
			if err != nil {
				select {
				case errorsCh <- err:
				case <-ctx.Done():
				}
				return
			}
			select {
			case results <- value:
			case <-ctx.Done():
			}
		}()
	}

	values := make([]string, 0, len(tasks))
	for range tasks {
		select {
		case value := <-results:
			values = append(values, value)
		case err := <-errorsCh:
			if errors.Is(err, context.Canceled) || errors.Is(err, context.DeadlineExceeded) {
				return nil, err
			}
			return nil, err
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
