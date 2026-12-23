package main

import (
	"fmt"
	"sync"
)

func main() {
	fmt.Println("① 不加锁：", withoutLock())
	fmt.Println("② 加锁：", withLock())
}

// region without
func withoutLock() int {
	count := 0
	var wg sync.WaitGroup
	for range 1000 {
		wg.Add(1)
		go func() {
			defer wg.Done()
			count++ // 读出来、加一、写回去，是三步
		}()
	}
	wg.Wait()
	return count
}

// endregion without

// region with
func withLock() int {
	var mu sync.Mutex
	count := 0
	var wg sync.WaitGroup
	for range 1000 {
		wg.Add(1)
		go func() {
			defer wg.Done()
			mu.Lock()
			defer mu.Unlock()
			count++
		}()
	}
	wg.Wait()
	return count
}

// endregion with
