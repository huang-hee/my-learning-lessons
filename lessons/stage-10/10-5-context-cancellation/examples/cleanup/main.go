// cleanup 展示取消之后的收尾该用哪个 ctx。
package main

import (
	"context"
	"fmt"
	"time"
)

type requestIDKey struct{}

// save 假装写数据库：ctx 已经取消就不写。
func save(ctx context.Context) error {
	id, _ := ctx.Value(requestIDKey{}).(string)
	_, limited := ctx.Deadline()
	fmt.Printf("  请求 ID %q，有时限 %v，结果 %v\n", id, limited, ctx.Err())
	return ctx.Err()
}

func main() {
	ctx := context.WithValue(context.Background(), requestIDKey{}, "r5")
	ctx, cancel := context.WithCancel(ctx)
	cancel() // 用户点了停止

	// region compare
	fmt.Println("① 直接用原来的 ctx")
	_ = save(ctx) // 这里只看打印出来的结果

	fmt.Println("② 换成 Background")
	_ = save(context.Background())

	fmt.Println("③ WithoutCancel 再加自己的时限")
	saveCtx, cancelSave := context.WithTimeout(context.WithoutCancel(ctx), 2*time.Second)
	defer cancelSave()
	_ = save(saveCtx)
	// endregion compare
}
