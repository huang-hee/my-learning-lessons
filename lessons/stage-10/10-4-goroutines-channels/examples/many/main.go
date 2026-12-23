package main

import (
	"fmt"
	"runtime"
	"runtime/pprof"
	"sync"
	"time"
)

// region code
func main() {
	const total = 100_000
	var before, after runtime.MemStats
	runtime.ReadMemStats(&before)
	start := time.Now()

	release := make(chan struct{})
	var ready, done sync.WaitGroup
	ready.Add(total)
	done.Add(total)
	for range total {
		go func() {
			defer done.Done()
			ready.Done()
			<-release // 十万个都停在这里等
		}()
	}
	ready.Wait()

	runtime.ReadMemStats(&after)
	fmt.Println("goroutine：", runtime.NumGoroutine())
	fmt.Println("操作系统线程：", pprof.Lookup("threadcreate").Count())
	fmt.Println("CPU 核心：", runtime.NumCPU(), " GOMAXPROCS：", runtime.GOMAXPROCS(0))
	fmt.Printf("启动用时 %d 毫秒，平均每个 %.1f KB\n",
		time.Since(start).Milliseconds(), float64(after.Sys-before.Sys)/total/1024)

	close(release)
	done.Wait()
}

// endregion code
