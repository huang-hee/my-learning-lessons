package main

import (
	"context"
	"fmt"

	"example.com/taskrunner"
)

func main() {
	runner := runner.Runner{Limit: 2, Logf: func(line string) { fmt.Println(line) }}
	errs := runner.Run(context.Background(), []runner.Task{
		func(context.Context) error { fmt.Println("fetch users"); return nil },
		func(context.Context) error { fmt.Println("fetch reports"); return nil },
	})
	fmt.Println("errors", errs)
}
