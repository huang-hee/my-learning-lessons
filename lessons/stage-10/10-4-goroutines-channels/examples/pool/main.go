package main

import (
	"fmt"
	"sync"
	"time"
)

func main() {
	start := time.Now()
	say := func(text string, n int) {
		fmt.Printf("[%.1fs] %s %d\n", time.Since(start).Seconds(), text, n)
	}

	// region produce
	jobs := make(chan int) // 无缓冲：没有空闲的 worker 就放不进去
	go func() {
		defer close(jobs) // 只有它发送，由它关闭
		for n := range 5 {
			jobs <- n
			say("放进任务", n)
		}
	}()
	// endregion produce

	// region workers
	results := make(chan int)
	var wg sync.WaitGroup
	for range 2 {
		wg.Add(1)
		go func() {
			defer wg.Done()
			for n := range jobs {
				time.Sleep(100 * time.Millisecond)
				results <- n * n
			}
		}()
	}
	go func() {
		wg.Wait() // 两个 worker 都结束了，才没有人再发送
		close(results)
	}()
	// endregion workers

	// region collect
	sum := 0
	for square := range results {
		sum += square
	}
	fmt.Println("合计", sum)
	// endregion collect
}
