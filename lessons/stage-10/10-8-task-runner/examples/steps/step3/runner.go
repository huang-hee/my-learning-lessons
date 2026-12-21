package runner

import (
	"context"
	"fmt"
	"sync"
	"time"
)

type Task func(context.Context) error

type Runner struct {
	Limit   int
	Timeout time.Duration
	Logf    func(string)
}

func (r Runner) Run(ctx context.Context, tasks []Task) []error {
	errs := make([]error, len(tasks))
	limit := r.Limit
	if limit < 1 || limit > len(tasks) {
		limit = len(tasks)
	}
	sem := make(chan struct{}, limit)
	var wg sync.WaitGroup
	for i, task := range tasks {
		wg.Add(1)
		go func(i int, task Task) {
			defer wg.Done()
			select {
			case sem <- struct{}{}:
			case <-ctx.Done():
				errs[i] = ctx.Err()
				return
			}
			defer func() { <-sem }()
			taskCtx := ctx
			cancel := func() {}
			if r.Timeout > 0 {
				taskCtx, cancel = context.WithTimeout(ctx, r.Timeout)
			}
			defer cancel()
			if r.Logf != nil {
				r.Logf(fmt.Sprintf("task %d started", i))
			}
			errs[i] = task(taskCtx)
			if r.Logf != nil {
				if errs[i] != nil {
					r.Logf(fmt.Sprintf("task %d failed: %v", i, errs[i]))
				} else {
					r.Logf(fmt.Sprintf("task %d completed", i))
				}
			}
		}(i, task)
	}
	wg.Wait()
	return errs
}
