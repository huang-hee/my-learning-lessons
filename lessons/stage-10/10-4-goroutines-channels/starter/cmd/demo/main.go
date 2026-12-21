package main

import (
	"context"
	"fmt"

	"example.com/go-concurrency"
)

func main() {
	results, err := fetcher.FetchAll(context.Background(), []fetcher.Job{{ID: "报告 A"}, {ID: "报告 B"}}, func(_ context.Context, job fetcher.Job) (string, error) {
		return "已处理 " + job.ID, nil
	})
	fmt.Println("error:", err)
	for _, result := range results {
		fmt.Println(result.ID, result.Value)
	}
}
