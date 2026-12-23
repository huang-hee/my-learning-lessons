package main

import (
	"fmt"
	"time"
)

// after 返回一个 channel，过 delay 之后能从里面收到 text。
func after(delay time.Duration, text string) <-chan string {
	ch := make(chan string, 1)
	time.AfterFunc(delay, func() { ch <- text })
	return ch
}

func main() {
	// region first
	fast := after(10*time.Millisecond, "缓存")
	slow := after(50*time.Millisecond, "数据库")
	select {
	case text := <-fast:
		fmt.Println("① 先到的是", text)
	case text := <-slow:
		fmt.Println("① 先到的是", text)
	}
	// endregion first

	// region timeout
	select {
	case text := <-after(time.Second, "模型"):
		fmt.Println("② 收到", text)
	case <-time.After(50 * time.Millisecond):
		fmt.Println("② 50 毫秒没有结果，不等了")
	}
	// endregion timeout

	// region default
	queue := make(chan int, 1)
	for i := range 3 {
		select {
		case queue <- i:
			fmt.Println("③ 放进队列", i)
		default:
			fmt.Println("③ 队列满了，丢掉", i)
		}
	}
	// endregion default

	// region random
	stopped, jobs := make(chan struct{}), make(chan int, 1000)
	close(stopped)
	for i := range 1000 {
		jobs <- i
	}
	taken := 0
	for range 1000 {
		select {
		case <-stopped:
		case <-jobs:
			taken++
		}
	}
	fmt.Println("④ 已经叫停了，还是领了", taken, "个任务")
	// endregion random

	// region nil
	a, b := make(chan int, 2), make(chan int, 2)
	a <- 1
	b <- 10
	b <- 20
	close(a)
	close(b)
	sum := 0
	for a != nil || b != nil {
		select {
		case value, ok := <-a:
			if !ok {
				a = nil // 这一路结束了，以后不再选中它
			}
			sum += value
		case value, ok := <-b:
			if !ok {
				b = nil
			}
			sum += value
		}
	}
	fmt.Println("⑤ 两路加起来", sum)
	// endregion nil
}
