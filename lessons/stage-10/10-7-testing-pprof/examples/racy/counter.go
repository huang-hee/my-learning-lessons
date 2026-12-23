package racy

import "sync"

// region counter

// CountTasks 数一数完成了几个任务。
func CountTasks(tasks int) int {
	done := 0
	var wg sync.WaitGroup
	for range tasks {
		wg.Add(1)
		go func() {
			defer wg.Done()
			done++
		}()
	}
	wg.Wait()
	return done
}

// endregion counter
