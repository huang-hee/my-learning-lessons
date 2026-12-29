// 回调按下游返回的状态码，标出哪些失败不用再试。
package main

import (
	"errors"
	"fmt"
	"net/http"
)

// ErrPermanent 和练习 worker 包里的同名，这里单独声明，方便直接运行。
var ErrPermanent = errors.New("重试也不会成功")

// #region classify

// ticketError 把工单接口的状态码换成错误，返回 nil 表示成功。
func ticketError(status int) error {
	switch {
	case status < 300:
		return nil
	case status == http.StatusRequestTimeout, status == http.StatusTooManyRequests, status >= 500:
		return fmt.Errorf("工单服务返回 %d", status)
	default:
		return fmt.Errorf("工单服务返回 %d：%w", status, ErrPermanent)
	}
}

// #endregion classify

func main() {
	for _, status := range []int{201, 400, 403, 408, 429, 503} {
		err := ticketError(status)
		next := "重试"
		switch {
		case err == nil:
			next = "成功"
		case errors.Is(err, ErrPermanent):
			next = "直接进死信"
		}
		fmt.Printf("%d %-20s %s\n", status, http.StatusText(status), next)
	}
}
