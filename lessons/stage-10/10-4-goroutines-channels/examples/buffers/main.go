package main

import (
	"fmt"
	"time"
)

func main() {
	fmt.Println("① 无缓冲 make(chan string)")
	transfer(make(chan string))
	fmt.Println("② 缓冲一格 make(chan string, 1)")
	transfer(make(chan string, 1))
}

// region transfer
func transfer(ch chan string) {
	start := time.Now()
	at := func() string { return fmt.Sprintf("[%.1fs]", time.Since(start).Seconds()) }

	go func() {
		for _, item := range []string{"甲", "乙", "丙"} {
			ch <- item
			fmt.Println(at(), item, "发出去了")
		}
		close(ch)
	}()

	for item := range ch {
		time.Sleep(100 * time.Millisecond)
		fmt.Println(at(), "      ", item, "处理完了")
	}
}

// endregion transfer
