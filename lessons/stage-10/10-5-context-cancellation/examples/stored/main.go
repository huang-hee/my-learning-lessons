// 把 ctx 存进结构体：对象活得比请求久，后面的请求跟着遭殃。
package main

import (
	"context"
	"fmt"
	"time"
)

// region stored
// storedClient 创建时记下 ctx，之后每次查询都用它。
type storedClient struct{ ctx context.Context }

func (c *storedClient) Search(query string) error { return search(c.ctx, query) }

// client 不存 ctx，每次调用由调用方传进来。
type client struct{}

func (client) Search(ctx context.Context, query string) error { return search(ctx, query) }

// endregion stored

// search 查一次要 10 毫秒，ctx 取消就不查了。
func search(ctx context.Context, _ string) error {
	select {
	case <-time.After(10 * time.Millisecond):
		return nil
	case <-ctx.Done():
		return ctx.Err()
	}
}

func main() {
	// region use
	first, cancelFirst := context.WithCancel(context.Background())
	shared := &storedClient{ctx: first} // 第一个请求来时创建，留给后面的请求用
	fmt.Println("存在结构体里，第一个请求：", shared.Search("差旅"))
	cancelFirst() // 第一个请求结束，它的 ctx 取消

	second, cancelSecond := context.WithCancel(context.Background())
	defer cancelSecond()
	fmt.Println("存在结构体里，第二个请求：", shared.Search("请假"))
	fmt.Println("当参数传，第二个请求：", client{}.Search(second, "请假"))
	// endregion use
}
