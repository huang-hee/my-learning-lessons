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
	return nil, nil
}
