package main

import (
	"fmt"
	"sync/atomic"
	"time"
)

func main() {
	// region code
	stop := make(chan struct{})
	var stopped atomic.Int64
	for range 3 {
		go func() {
			<-stop
			stopped.Add(1)
		}()
	}

	stop <- struct{}{}
	time.Sleep(20 * time.Millisecond)
	fmt.Println("发一个值，停了", stopped.Load(), "个")

	close(stop)
	time.Sleep(20 * time.Millisecond)
	fmt.Println("关闭之后，停了", stopped.Load(), "个")
	// endregion code
}
