// 演示 net/http/pprof：一个会泄漏 goroutine、还会抢锁的服务，自己给自己发请求。
package main

import (
	"context"
	"errors"
	"fmt"
	"log"
	"net/http"
	_ "net/http/pprof" // 导入就会在默认路由上登记 /debug/pprof/
	"runtime"
	"sync"
	"time"
)

// region leak

// ask 等模型回答，最多等 10ms。
func ask(ctx context.Context) (string, error) {
	ctx, cancel := context.WithTimeout(ctx, 10*time.Millisecond)
	defer cancel()
	answers := make(chan string)
	go func() {
		time.Sleep(50 * time.Millisecond) // 模型 50ms 才答完
		answers <- "回答"                   // 已经没人接收，永远停在这一行
	}()
	select {
	case answer := <-answers:
		return answer, nil
	case <-ctx.Done():
		return "", ctx.Err()
	}
}

// endregion leak

// region contention
var history struct {
	mu    sync.Mutex
	count int
}

func save() {
	history.mu.Lock()
	defer history.mu.Unlock()
	time.Sleep(2 * time.Millisecond) // 拿着锁写磁盘
	history.count++
}

// endregion contention

// region main
func main() {
	runtime.SetMutexProfileFraction(1) // 每次争抢都记，线上用大一些的数字，降低开销
	go func() {
		log.Fatal(http.ListenAndServe("127.0.0.1:6060", nil))
	}()

	var wg sync.WaitGroup
	for range 50 {
		wg.Add(1)
		go func() {
			defer wg.Done()
			if _, err := ask(context.Background()); err != nil && !errors.Is(err, context.DeadlineExceeded) {
				log.Print(err)
			}
			save()
		}()
	}
	wg.Wait()
	time.Sleep(100 * time.Millisecond)
	fmt.Println("50 个请求都已返回，现在有", runtime.NumGoroutine(), "个 goroutine。按 Ctrl+C 退出")
	select {}
}

// endregion main
