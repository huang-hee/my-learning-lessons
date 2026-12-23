// 演示：看有没有新事件、拿通知用的 channel，分两次加锁会错过变化。
package main

import (
	"fmt"
	"sync"
	"time"
)

// region log

// eventLog 只记事件的数量。changed 在下一次变化时关闭。
type eventLog struct {
	mu      sync.Mutex
	count   int
	changed chan struct{}
}

func (l *eventLog) add() {
	l.mu.Lock()
	defer l.mu.Unlock()
	l.count++
	close(l.changed)
	l.changed = make(chan struct{})
}

// endregion log

func main() {
	fmt.Println("分两次加锁：", waitTwice(newLog()))
	fmt.Println("一次加锁　：", waitOnce(newLog()))
}

func newLog() *eventLog { return &eventLog{changed: make(chan struct{})} }

// region wait
func waitTwice(l *eventLog) string {
	l.mu.Lock()
	count := l.count
	l.mu.Unlock()

	l.add() // 就在这时，别的 goroutine 加了一个事件

	l.mu.Lock()
	changed := l.changed
	l.mu.Unlock()
	return wait(count, changed)
}

func waitOnce(l *eventLog) string {
	l.mu.Lock()
	count, changed := l.count, l.changed
	l.mu.Unlock()

	l.add() // 同样的时刻
	return wait(count, changed)
}

// endregion wait

func wait(count int, changed chan struct{}) string {
	if count > 0 {
		return "已经有事件"
	}
	select {
	case <-changed:
		return "马上收到通知"
	case <-time.After(time.Second):
		return "等了 1 秒也没有通知"
	}
}
