// 五张工单同时失败。退避时长相同，它们会在同一刻一起重试；加上随机后就错开了。
package main

import (
	"context"
	"errors"
	"fmt"
	"math/rand/v2"
	"strings"
	"time"
)

// #region jitter

// waitWithJitter 可以直接填进 Runner.Wait：实际等待在 0 到 delay 之间随机取。
func waitWithJitter(ctx context.Context, delay time.Duration) error {
	timer := time.NewTimer(rand.N(delay))
	defer timer.Stop()
	select {
	case <-ctx.Done():
		return ctx.Err()
	case <-timer.C:
		return ctx.Err()
	}
}

// #endregion jitter

const delay = 100 * time.Millisecond

func draw(name string, waits []time.Duration) {
	fmt.Println(name)
	slots := make([]int, 11)
	for _, wait := range waits {
		slots[wait/(10*time.Millisecond)]++
	}
	for i, count := range slots {
		if count > 0 {
			fmt.Printf("  %3d 毫秒起  %s\n", i*10, strings.Repeat("█", count))
		}
	}
}

func main() {
	// 固定种子，每次运行画出来的图相同。真正使用时用上面的 waitWithJitter
	random := rand.New(rand.NewPCG(12, 17))
	same, spread := make([]time.Duration, 5), make([]time.Duration, 5)
	for i := range same {
		same[i] = delay
		spread[i] = time.Duration(random.Int64N(int64(delay)))
	}
	draw("固定等 100 毫秒", same)
	draw("随机等 0 到 100 毫秒", spread)

	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	err := waitWithJitter(ctx, time.Minute)
	fmt.Printf("最多等 1 分钟，取消后马上返回：%t\n", errors.Is(err, context.Canceled))
}
