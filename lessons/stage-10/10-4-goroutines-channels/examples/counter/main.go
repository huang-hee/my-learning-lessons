package main

import (
	"fmt"
	"sync"
	"sync/atomic"
)

func main() {
	// region atomic
	var count atomic.Int64
	squares := make([]int, 1000)
	var wg sync.WaitGroup
	for i := range 1000 {
		wg.Add(1)
		go func() {
			defer wg.Done()
			count.Add(1)       // 大家改同一个数：用原子操作
			squares[i] = i * i // 各写各的格子：不用加锁
		}()
	}
	wg.Wait()
	fmt.Println(count.Load(), squares[999])
	// endregion atomic
}
