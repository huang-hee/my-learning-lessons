// 演示：先看脱敏的结果，再看行数翻倍时耗时怎么涨。
package main

import (
	"fmt"
	"strings"
	"time"

	redact "lesson/10-7-testing-pprof"
)

func main() {
	fmt.Println("第 1 幕　脱敏结果")
	fmt.Println(redact.Redact("export API_KEY=sk-live_9f8e7d6c5b\n联系人 13812345678，单号 202511110001\nopen task-list-overview"))

	fmt.Println("\n第 2 幕　行数每次翻倍，耗时涨几倍（数字取决于机器）")
	last := time.Duration(0)
	for _, lines := range []int{1000, 2000, 4000, 8000} {
		text := strings.Repeat("2025-11-11 10:00:00 INFO tool=search 命中 12 条，联系人 13812345678，key=sk-live_9f8e7d6c5b\n", lines)
		took := fastest(func() { redact.Redact(text) })
		fmt.Printf("%5d 行　%10s", lines, took.Round(10*time.Microsecond))
		if last > 0 {
			fmt.Printf("　是上一行的 %.1f 倍", float64(took)/float64(last))
		}
		fmt.Println()
		last = took
	}
}

// fastest 跑三次取最快的一次，减少其他程序的干扰。
func fastest(run func()) time.Duration {
	best := time.Duration(0)
	for i := range 3 {
		start := time.Now()
		run()
		if took := time.Since(start); i == 0 || took < best {
			best = took
		}
	}
	return best
}
