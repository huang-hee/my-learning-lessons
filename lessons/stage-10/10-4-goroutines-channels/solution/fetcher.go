package fetcher

import (
	"context"
	"errors"
	"sync"
	"time"
)

type Job struct {
	ID    string
	Delay time.Duration
}

type Worker func(context.Context, Job) (string, error)

type Result struct {
	ID    string
	Value string
	Err   error
}

func FetchAll(ctx context.Context, jobs []Job, worker Worker) ([]Result, error) {
	if len(jobs) == 0 {
		return []Result{}, nil
	}
	if err := ctx.Err(); err != nil {
		return nil, err
	}

	workCtx, cancel := context.WithCancel(ctx)
	defer cancel()
	type indexedResult struct {
		index  int
		result Result
	}
	jobCh := make(chan int)
	resultCh := make(chan indexedResult, len(jobs))
	workerCount := min(4, len(jobs))
	var wg sync.WaitGroup
	var firstErr error
	var errMu sync.Mutex

	for range workerCount {
		wg.Add(1)
		go func() {
			defer wg.Done()
			for index := range jobCh {
				value, err := worker(workCtx, jobs[index])
				resultCh <- indexedResult{index: index, result: Result{ID: jobs[index].ID, Value: value, Err: err}}
				if err != nil {
					errMu.Lock()
					if firstErr == nil {
						firstErr = err
						cancel()
					}
					errMu.Unlock()
				}
			}
		}()
	}

	go func() {
		defer close(jobCh)
		for index := range jobs {
			select {
			case jobCh <- index:
			case <-workCtx.Done():
				return
			}
		}
	}()

	go func() {
		wg.Wait()
		close(resultCh)
	}()

	results := make([]Result, len(jobs))
	seen := 0
	for item := range resultCh {
		results[item.index] = item.result
		seen++
	}
	if firstErr != nil {
		return results[:seen], firstErr
	}
	if err := ctx.Err(); err != nil {
		return results[:seen], err
	}
	if seen != len(jobs) {
		return results[:seen], errors.New("工作未能全部完成")
	}
	return results, nil
}
