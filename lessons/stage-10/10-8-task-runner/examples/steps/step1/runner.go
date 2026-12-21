package runner

import (
	"context"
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
	for i, task := range tasks {
		err := task(ctx)
		errs[i] = err
	}
	return errs
}
