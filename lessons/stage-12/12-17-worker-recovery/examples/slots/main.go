// 回调不理会取消时，超时就归还名额和等它返回才归还，下游看到的并发数不一样。
package main

import (
	"context"
	"fmt"
	"sync"
	"time"
)

const (
	attemptTimeout = 20 * time.Millisecond
	callTakes      = 120 * time.Millisecond // 下游不看 ctx，每次都要这么久
	tasks          = 3
)

// ticketService 记下同时有几个请求在里面。
type ticketService struct {
	mu           sync.Mutex
	active, peak int
}

func (s *ticketService) create(context.Context) {
	s.mu.Lock()
	s.active++
	s.peak = max(s.peak, s.active)
	s.mu.Unlock()
	time.Sleep(callTakes)
	s.mu.Lock()
	s.active--
	s.mu.Unlock()
}

// #region early

// earlyReturn 超时后马上返回，defer 随之归还名额，回调还留在后台。
func earlyReturn(slots chan struct{}, work func(context.Context)) {
	slots <- struct{}{}
	defer func() { <-slots }()
	ctx, cancel := context.WithTimeout(context.Background(), attemptTimeout)
	defer cancel()
	done := make(chan struct{})
	go func() {
		defer close(done)
		work(ctx)
	}()
	select {
	case <-done:
	case <-ctx.Done():
	}
}

// #endregion early

// #region wait

// waitForReturn 直接调用回调，它返回之前名额一直占着。
func waitForReturn(slots chan struct{}, work func(context.Context)) {
	slots <- struct{}{}
	defer func() { <-slots }()
	ctx, cancel := context.WithTimeout(context.Background(), attemptTimeout)
	defer cancel()
	work(ctx)
}

// #endregion wait

func measure(attempt func(chan struct{}, func(context.Context))) int {
	var service ticketService
	var calls, group sync.WaitGroup
	slots := make(chan struct{}, 1)
	calls.Add(tasks)
	for range tasks {
		group.Add(1)
		go func() {
			defer group.Done()
			attempt(slots, func(ctx context.Context) {
				defer calls.Done()
				service.create(ctx)
			})
		}()
	}
	group.Wait()
	calls.Wait()
	return service.peak
}

func main() {
	fmt.Println("名额 1 个，3 次尝试都超时，回调不理会取消")
	fmt.Printf("超时就归还名额：下游最多同时有 %d 个请求\n", measure(earlyReturn))
	fmt.Printf("等回调返回才归还：下游最多同时有 %d 个请求\n", measure(waitForReturn))
}
