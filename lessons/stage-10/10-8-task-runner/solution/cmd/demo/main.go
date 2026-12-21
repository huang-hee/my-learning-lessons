package main

import (
	"context"
	"fmt"
	"time"

	"example.com/taskrunner"
)

func main() {
	r := runner.Runner{Limit: 2, Timeout: 200 * time.Millisecond, Logf: func(line string) { fmt.Println(line) }}
	errs := r.Run(context.Background(), []runner.Task{
		func(context.Context) error { fmt.Println("fetch users"); return nil },
		func(context.Context) error { fmt.Println("fetch reports"); return nil },
	})
	fmt.Println("errors", errs)
}
