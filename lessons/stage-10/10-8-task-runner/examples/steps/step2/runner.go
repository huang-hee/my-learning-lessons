package runner

import (
	"context"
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
	if limit < 1 {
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
			errs[i] = task(ctx)
		}(i, task)
	}
	wg.Wait()
	return errs
}
