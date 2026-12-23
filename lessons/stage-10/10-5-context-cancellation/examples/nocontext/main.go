// nocontext 展示对方不收 ctx 时，调用方能做到哪一步。
package main

import (
	"context"
	"fmt"
	"runtime"
	"time"
)

// region legacy
// convert 是别人写的老函数，不收 ctx，要 300 毫秒。
func convert(name string) string {
	time.Sleep(300 * time.Millisecond)
	return name + ".pdf"
}

// endregion legacy

// region wait
// convertContext 让调用方可以先走。convert 停不下来，会在后台跑完。
func convertContext(ctx context.Context, name string) (string, error) {
	done := make(chan string, 1) // 留一个空位，没人接收也放得下
	go func() { done <- convert(name) }()
	select {
	case file := <-done:
		return file, nil
	case <-ctx.Done():
		return "", ctx.Err()
	}
}

// endregion wait

func main() {
	begin := time.Now()
	report := func(what string) {
		fmt.Printf("[%.1fs] %s，还有 %d 个 goroutine\n", time.Since(begin).Seconds(), what, runtime.NumGoroutine())
	}
	ctx, cancel := context.WithTimeout(context.Background(), 100*time.Millisecond)
	defer cancel()
	report("开始")
	_, err := convertContext(ctx, "合同")
	report(fmt.Sprintf("调用方先走了：%v", err))
	time.Sleep(250 * time.Millisecond)
	report("convert 跑完了")
}
