// values 展示 ctx 里的值怎么放、怎么取，以及 key 撞名。
package main

import (
	"context"
	"fmt"
)

// region key
// 类型没有导出，别的包写不出一样的 key
type requestIDKey struct{}

func WithRequestID(ctx context.Context, id string) context.Context {
	return context.WithValue(ctx, requestIDKey{}, id)
}

func RequestID(ctx context.Context) string {
	id, _ := ctx.Value(requestIDKey{}).(string)
	return id
}

// endregion key

func main() {
	// region use
	ctx := WithRequestID(context.Background(), "r1")
	inner, cancel := context.WithCancel(ctx) // 再派生也找得到
	defer cancel()
	fmt.Printf("① 下级取到 %q，没放过时取到 %q\n", RequestID(inner), RequestID(context.Background()))
	// endregion use

	// region clash
	// 两个包都用字符串 "id" 当 key，后放的盖住先放的
	clash := context.WithValue(context.Background(), "id", "请求 r1")
	clash = context.WithValue(clash, "id", "用户 u7")
	fmt.Println("② 用字符串当 key：", clash.Value("id"))
	// endregion clash
}
