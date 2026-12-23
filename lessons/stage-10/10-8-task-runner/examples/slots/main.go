// 演示：任务已经取消，名额又刚好空着，select 会选哪一个。
package main

import (
	"context"
	"fmt"
	"sync"
)

const rounds = 1000

func main() {
	started := 0
	for range rounds {
		if startByChannel() {
			started++
		}
	}
	fmt.Printf("用 channel 当名额：取消了 %d 次，仍然启动 %d 次\n", rounds, started)

	started = 0
	for range rounds {
		if startByLock() {
			started++
		}
	}
	fmt.Printf("在同一把锁里检查再启动：取消了 %d 次，仍然启动 %d 次\n", rounds, started)
}

// region by-channel
func startByChannel() bool {
	ctx, cancel := context.WithCancel(context.Background())
	slots := make(chan struct{}, 1)
	cancel() // 任务在排队时就被取消了

	select {
	case slots <- struct{}{}: // 拿到名额，启动
		return true
	case <-ctx.Done(): // 已经取消，不启动
		return false
	}
}

// endregion by-channel

// region by-lock
func startByLock() bool {
	var mu sync.Mutex
	cancelled, running := false, 0

	mu.Lock() // 取消
	cancelled = true
	mu.Unlock()

	mu.Lock() // 调度
	defer mu.Unlock()
	if cancelled || running >= 1 {
		return false
	}
	running++
	return true
}

// endregion by-lock
