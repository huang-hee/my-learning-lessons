package main

import (
	"fmt"
	"runtime"
	"time"
)

// region leaky
// fastest 同时问三个镜像，用最快的答案。
func fastest() string {
	answers := make(chan string)
	for i := range 3 {
		go func() {
			answers <- ask(i)
		}()
	}
	return <-answers // 只收一个就走了
}

// endregion leaky

// region buffered
func fastestBuffered() string {
	answers := make(chan string, 3) // 每个都有地方放，不用等人来收
	for i := range 3 {
		go func() {
			answers <- ask(i)
		}()
	}
	return <-answers
}

// endregion buffered

// region stopped
func fastestStopped() string {
	answers := make(chan string)
	stop := make(chan struct{})
	defer close(stop) // 离开时通知剩下的
	for i := range 3 {
		go func() {
			select {
			case answers <- ask(i):
			case <-stop:
			}
		}()
	}
	return <-answers
}

// endregion stopped

func ask(mirror int) string {
	time.Sleep(time.Duration(mirror) * time.Millisecond)
	return fmt.Sprintf("镜像 %d 的答案", mirror)
}

// region measure
func main() {
	measure("fastest", fastest)
	measure("fastestBuffered", fastestBuffered)
	measure("fastestStopped", fastestStopped)
}

func measure(name string, call func() string) {
	before := runtime.NumGoroutine()
	for range 100 {
		call()
	}
	time.Sleep(100 * time.Millisecond) // 给它们时间结束
	fmt.Printf("%s：调用 100 次，多了 %d 个 goroutine\n", name, runtime.NumGoroutine()-before)
}

// endregion measure
