package main

import (
	"fmt"
	"sync"
	"time"
)

func main() {
	fmt.Println("① 等它们都结束")
	waited()
	fmt.Println("② 不等")
	// region forgotten
	go func() {
		time.Sleep(50 * time.Millisecond)
		fmt.Println("后台任务完成") // 来不及执行
	}()
	fmt.Println("main 返回")
	// endregion forgotten
}

// region waited
func waited() {
	var wg sync.WaitGroup
	for _, name := range []string{"甲", "乙", "丙"} {
		wg.Add(1)
		go func() {
			defer wg.Done()
			fmt.Println(name, "执行了")
		}()
	}
	wg.Wait()
	fmt.Println("都结束了")
}

// endregion waited
