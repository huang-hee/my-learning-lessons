// budget 展示截止时间怎样一层层往下传。
package main

import (
	"context"
	"fmt"
	"time"
)

// region left
// left 返回离截止时间还有多久。
func left(ctx context.Context) string {
	deadline, ok := ctx.Deadline()
	if !ok {
		return "没有截止时间"
	}
	return "还剩 " + time.Until(deadline).Round(10*time.Millisecond).String()
}

// endregion left

func main() {
	fmt.Println("Background：", left(context.Background()))

	// region layers
	request, cancel := context.WithTimeout(context.Background(), 300*time.Millisecond)
	defer cancel()
	fmt.Println("请求总共给 300ms：", left(request))

	time.Sleep(100 * time.Millisecond)
	fmt.Println("过了 100ms：", left(request))

	source, cancelSource := context.WithTimeout(request, time.Second)
	defer cancelSource()
	fmt.Println("抓取这一步写了 1s：", left(source))
	// endregion layers

	// region reserve
	// 给最后拼答案留 50ms，其余的都给检索
	deadline, _ := request.Deadline()
	search, cancelSearch := context.WithDeadline(request, deadline.Add(-50*time.Millisecond))
	defer cancelSearch()
	fmt.Println("检索最多用：", left(search))
	// endregion reserve

	begin := time.Now()
	<-source.Done()
	fmt.Println("抓取实际等了：", time.Since(begin).Round(10*time.Millisecond), source.Err())
}
