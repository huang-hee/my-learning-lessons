// 日志写进管道，另一头没有人读。拿着锁写和交给别的 goroutine 写，对查询有什么影响。
package main

import (
	"fmt"
	"log"
	"log/slog"
	"os"
	"sync"
	"time"
)

type jobs struct {
	mu   sync.Mutex
	done int
}

// region change

// change 改一次状态，写一行日志。
func (j *jobs) change(write func()) {
	j.mu.Lock()
	defer j.mu.Unlock()
	j.done++
	write()
}

// endregion change

func (j *jobs) count() int {
	j.mu.Lock()
	defer j.mu.Unlock()
	return j.done
}

func main() {
	_, pipe, err := os.Pipe() // 读的那一头没有人用
	if err != nil {
		log.Fatal(err)
	}
	logger := slog.New(slog.NewTextHandler(pipe, nil))
	line := func() { logger.Info("任务已排队", "job_id", "job-1", "status", "queued") }

	lines := make(chan struct{}, 100)
	go func() {
		for range lines {
			line()
		}
	}()
	handOver := func() {
		select {
		case lines <- struct{}{}:
		default: // 攒满了就丢掉，不等
		}
	}

	try("拿着锁直接写", line)
	try("只交出去，不等", handOver)
}

// try 改一万次状态，再看一秒之内能不能查询。
func try(name string, write func()) {
	var all jobs
	go func() {
		for range 10_000 {
			all.change(write)
		}
	}()
	time.Sleep(200 * time.Millisecond)
	answer := make(chan int, 1)
	go func() { answer <- all.count() }()
	select {
	case n := <-answer:
		fmt.Printf("%s：查询马上返回，改了 %d 次\n", name, n)
	case <-time.After(time.Second):
		fmt.Printf("%s：查询等了 1 秒也没有返回\n", name)
	}
}
