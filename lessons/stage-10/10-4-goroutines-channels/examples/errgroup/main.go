package main

import (
	"fmt"
	"sync/atomic"
	"time"

	"golang.org/x/sync/errgroup"
)

func main() {
	// region code
	var group errgroup.Group
	group.SetLimit(2)
	var started atomic.Int64
	for i := range 6 {
		group.Go(func() error { // 已经有 2 个在跑时，停在这里等
			started.Add(1)
			time.Sleep(10 * time.Millisecond)
			if i == 1 {
				return fmt.Errorf("第 %d 个失败了", i)
			}
			return nil
		})
	}
	fmt.Println("错误：", group.Wait())
	fmt.Println("启动了", started.Load(), "个")
	// endregion code
}
