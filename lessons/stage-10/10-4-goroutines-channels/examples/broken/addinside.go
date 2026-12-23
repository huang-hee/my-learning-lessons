//go:build ignore

package main

import (
	"fmt"
	"sync"
	"sync/atomic"
	"time"
)

// region code
func main() {
	var wg sync.WaitGroup
	var finished atomic.Int64
	for range 3 {
		go func() {
			wg.Add(1) // 位置错了
			defer wg.Done()
			time.Sleep(10 * time.Millisecond)
			finished.Add(1)
		}()
	}
	wg.Wait()
	fmt.Println("Wait 返回时完成了", finished.Load(), "个")
}

// endregion code
