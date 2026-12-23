// errgroup.WithContext：一个失败，其余的收到取消。
package main

import (
	"context"
	"fmt"
	"time"

	"golang.org/x/sync/errgroup"
)

func main() {
	// region code
	begin := time.Now()
	group, ctx := errgroup.WithContext(context.Background())
	group.SetLimit(3)
	for i := range 3 {
		group.Go(func() error {
			if i == 1 {
				return fmt.Errorf("第 %d 个失败了", i)
			}
			select {
			case <-time.After(time.Second):
				return nil
			case <-ctx.Done(): // 用的是 WithContext 返回的这个 ctx
				fmt.Printf("第 %d 个停下，原因：%v\n", i, context.Cause(ctx))
				return ctx.Err()
			}
		})
	}
	err := group.Wait()
	fmt.Printf("%.1f 秒后返回：%v\n", time.Since(begin).Seconds(), err)
	// endregion code
}
