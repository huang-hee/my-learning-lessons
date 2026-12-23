// afterfunc 展示取消时替不认 ctx 的东西做一个动作。
package main

import (
	"context"
	"errors"
	"fmt"
	"net"
	"time"
)

// region read
// readContext 从连接里读一次。net.Conn 的 Read 不收 ctx，但认得截止时间。
func readContext(ctx context.Context, conn net.Conn, buf []byte) (int, error) {
	stop := context.AfterFunc(ctx, func() {
		_ = conn.SetReadDeadline(time.Now()) // 截止时间改成现在，正在等的 Read 立刻返回
	})
	defer stop()

	n, err := conn.Read(buf)
	if err != nil && ctx.Err() != nil {
		return n, ctx.Err()
	}
	return n, err
}

// endregion read

func main() {
	local, remote := net.Pipe() // 一对连在一起的假连接，remote 从不写数据
	defer local.Close()
	defer remote.Close()

	ctx, cancel := context.WithTimeout(context.Background(), 100*time.Millisecond)
	defer cancel()
	begin := time.Now()
	_, err := readContext(ctx, local, make([]byte, 16))
	fmt.Printf("等了 %v，是超时：%v\n", time.Since(begin).Round(10*time.Millisecond), errors.Is(err, context.DeadlineExceeded))
}
