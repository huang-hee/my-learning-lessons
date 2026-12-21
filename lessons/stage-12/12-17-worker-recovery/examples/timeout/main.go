package main

import (
	"context"
	"fmt"
	"time"
)

// #region timeout
func main() {
	fmt.Println("第 1 幕　超时如何传给下游")
	parent := context.Background()
	ctx, cancel := context.WithTimeout(parent, 20*time.Millisecond)
	defer cancel()

	fmt.Println("工单服务：开始等待")
	<-ctx.Done()
	fmt.Println("尝试结束：", ctx.Err())
	fmt.Println("父任务仍可执行：", parent.Err() == nil)
}

// #endregion timeout
