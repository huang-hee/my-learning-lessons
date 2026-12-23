package main

import (
	"fmt"
	"time"
)

var start = time.Now()

func say(text string) { fmt.Printf("[%.1fs] %s\n", time.Since(start).Seconds(), text) }

// region code
func ask() string {
	say("ask 开始")
	time.Sleep(200 * time.Millisecond)
	say("ask 结束")
	return "答案"
}

func main() {
	answers := make(chan string) // 没有人接收
	stop := make(chan struct{})
	close(stop) // 一开始就叫停了

	select {
	case answers <- ask():
		say("发出去了")
	case <-stop:
		say("被叫停了")
	}
}

// endregion code
