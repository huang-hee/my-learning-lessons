// 演示：ctx 到期只是发出通知，不看通知的函数会继续跑。
package main

import (
	"context"
	"fmt"
	"runtime"
	"time"
)

func main() {
	try("不看 ctx", func(context.Context) { time.Sleep(300 * time.Millisecond) })
	try("看 ctx　", func(ctx context.Context) {
		select {
		case <-ctx.Done():
		case <-time.After(300 * time.Millisecond):
		}
	})
}

// region abandon

// abandon 到时间就返回，不管 work 有没有停下来。
func abandon(timeout time.Duration, work func(context.Context)) {
	ctx, cancel := context.WithTimeout(context.Background(), timeout)
	defer cancel()
	done := make(chan struct{})
	go func() {
		work(ctx)
		close(done)
	}()
	select {
	case <-done:
	case <-ctx.Done():
	}
}

func try(name string, work func(context.Context)) {
	before := runtime.NumGoroutine()
	for range 5 {
		abandon(20*time.Millisecond, work)
	}
	time.Sleep(20 * time.Millisecond)
	fmt.Printf("%s：5 次调用都已超时返回，还有 %d 个在后台跑\n", name, runtime.NumGoroutine()-before)
	time.Sleep(400 * time.Millisecond)
}

// endregion abandon
