package fetcher

import (
	"context"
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
	results := make([]Result, 0, len(jobs))
	for _, job := range jobs {
		value, err := worker(ctx, job)
		results = append(results, Result{ID: job.ID, Value: value, Err: err})
	}
	return results, nil
}
