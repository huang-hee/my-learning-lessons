package main

import (
	"fmt"
	"sync"
)

func main() {
	// region code
	var once sync.Once
	quit := make(chan struct{})
	var wg sync.WaitGroup
	for i := range 5 {
		wg.Add(1)
		go func() {
			defer wg.Done()
			once.Do(func() {
				fmt.Println("由", i, "关闭")
				close(quit)
			})
		}()
	}
	wg.Wait()
	// endregion code
}
