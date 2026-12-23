// leak 量一量忘记调用 cancel 会留下多少内存。
package main

import (
	"context"
	"fmt"
	"runtime"
	"time"
)

func heapMB() float64 {
	runtime.GC()
	var m runtime.MemStats
	runtime.ReadMemStats(&m)
	return float64(m.HeapAlloc) / (1 << 20)
}

func main() {
	// region measure
	// app 和进程活得一样久，相当于「服务正在运行」
	app, stopApp := context.WithCancel(context.Background())
	defer stopApp()

	// 起个别名，go vet 就查不出来了，后面会说到 vet
	withTimeout := context.WithTimeout

	before := heapMB()
	for range 100_000 {
		_, cancel := withTimeout(app, time.Hour)
		cancel()
	}
	fmt.Printf("每次都调用 cancel：多占 %.0f MB\n", heapMB()-before)

	before = heapMB()
	for range 100_000 {
		withTimeout(app, time.Hour)
	}
	fmt.Printf("从不调用 cancel：  多占 %.0f MB\n", heapMB()-before)
	// endregion measure
	runtime.KeepAlive(app)
}
