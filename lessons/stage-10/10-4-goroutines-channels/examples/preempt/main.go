package main

import (
	"fmt"
	"runtime"
	"time"
)

// region code
func main() {
	runtime.GOMAXPROCS(1) // 只许同时执行一个，和 Node 一样
	start := time.Now()
	go func() {
		for {
			time.Sleep(50 * time.Millisecond)
			fmt.Printf("[%.2fs] 心跳\n", time.Since(start).Seconds())
		}
	}()

	for time.Since(start) < 220*time.Millisecond {
		// 一直占着 CPU 算，不等待任何东西
	}
	fmt.Printf("[%.2fs] 算完了\n", time.Since(start).Seconds())
}

// endregion code
