// cause 展示 Err 和 Cause 各回答什么。
package main

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"time"
)

var (
	errUserStopped = errors.New("用户点了停止")
	errTooSlow     = errors.New("这个地址太慢")
)

func main() {
	// region err
	byHand, cancel := context.WithCancel(context.Background())
	cancel()
	byTime, cancelTime := context.WithTimeout(context.Background(), time.Millisecond)
	defer cancelTime()
	<-byTime.Done()
	fmt.Println("① 只看 Err")
	fmt.Println("  手动取消：", byHand.Err())
	fmt.Println("  时间到了：", byTime.Err())
	// endregion err

	// region cause
	stopped, stop := context.WithCancelCause(context.Background())
	stop(errUserStopped)
	stop(errors.New("第二次取消")) // 已经取消过，不起作用
	slow, cancelSlow := context.WithTimeoutCause(context.Background(), time.Millisecond, errTooSlow)
	defer cancelSlow()
	<-slow.Done()
	child, cancelChild := context.WithCancel(stopped)
	defer cancelChild()
	fmt.Println("② Err 只有两种，Cause 说得出原因")
	fmt.Println("  WithCancelCause：", stopped.Err(), "|", context.Cause(stopped))
	fmt.Println("  WithTimeoutCause：", slow.Err(), "|", context.Cause(slow))
	fmt.Println("  它的下级：", child.Err(), "|", context.Cause(child))
	fmt.Println("  没给原因时：", context.Cause(byHand) == byHand.Err())
	// endregion cause

	// region http
	server := httptest.NewServer(http.HandlerFunc(func(_ http.ResponseWriter, r *http.Request) { <-r.Context().Done() }))
	defer server.Close()
	ctx, stop := context.WithCancelCause(context.Background())
	time.AfterFunc(20*time.Millisecond, func() { stop(errUserStopped) })
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, server.URL, nil)
	if err != nil {
		panic(err)
	}
	_, err = http.DefaultClient.Do(req)
	fmt.Println("③ HTTP 客户端返回的是 Cause")
	fmt.Println("  是 errUserStopped：", errors.Is(err, errUserStopped))
	fmt.Println("  是 context.Canceled：", errors.Is(err, context.Canceled))
	// endregion http
}
