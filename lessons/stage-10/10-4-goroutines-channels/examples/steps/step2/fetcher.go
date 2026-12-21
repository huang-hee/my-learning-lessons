package fetcher

import (
	"context"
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
	type indexedResult struct {
		index  int
		result Result
	}
	resultCh := make(chan indexedResult, len(jobs))
	var wg sync.WaitGroup
	for index, job := range jobs {
		wg.Add(1)
		go func(index int, job Job) {
			defer wg.Done()
			value, err := worker(ctx, job)
			resultCh <- indexedResult{
				index:  index,
				result: Result{ID: job.ID, Value: value, Err: err},
			}
		}(index, job)
	}
	go func() {
		wg.Wait()
		close(resultCh)
	}()
	results := make([]Result, len(jobs))
	for item := range resultCh {
		results[item.index] = item.result
	}
	return results, nil
}
