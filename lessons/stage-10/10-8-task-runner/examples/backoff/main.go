// 演示：对方停机 30 秒，200 个任务反复重试，会多打过去多少请求。
package main

import (
	"fmt"
	"time"
)

const (
	outage = 30 * time.Second
	tasks  = 200
)

func main() {
	fixed := func(int) time.Duration { return 500 * time.Millisecond }
	doubling := func(attempt int) time.Duration {
		return min(500*time.Millisecond<<(attempt-1), 8*time.Second)
	}
	fmt.Printf("每次都等 0.5 秒：%d 个请求\n", tasks*attempts(fixed))
	fmt.Printf("从 0.5 秒翻倍到 8 秒：%d 个请求\n", tasks*attempts(doubling))
}

// region attempts

// attempts 数一个任务在停机期间会尝试几次。
func attempts(backoff func(attempt int) time.Duration) int {
	count := 0
	for at := time.Duration(0); at < outage; at += backoff(count) {
		count++
	}
	return count
}

// endregion attempts
