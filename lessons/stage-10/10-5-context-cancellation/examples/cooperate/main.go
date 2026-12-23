// cooperate 展示不看 ctx 的代码停不下来。
package main

import (
	"context"
	"fmt"
	"time"
)

// region stubborn
// score 给一大批文字打分，全程不看 ctx。
func score(_ context.Context, rounds int) (int, error) {
	total := 0
	for i := range rounds {
		total = (total*31 + i) % 1_000_003
	}
	return total, nil
}

// endregion stubborn

// region polite
// scorePolitely 每算一万次看一眼。
func scorePolitely(ctx context.Context, rounds int) (int, error) {
	total := 0
	for i := range rounds {
		if i%10_000 == 0 && ctx.Err() != nil {
			return 0, ctx.Err()
		}
		total = (total*31 + i) % 1_000_003
	}
	return total, nil
}

// endregion polite

func main() {
	const rounds = 200_000_000
	run := func(name string, work func(context.Context, int) (int, error)) {
		ctx, cancel := context.WithTimeout(context.Background(), 50*time.Millisecond)
		defer cancel()
		begin := time.Now()
		_, err := work(ctx, rounds)
		fmt.Printf("%s：用了 %v，错误 %v\n", name, time.Since(begin).Round(10*time.Millisecond), err)
	}
	run("不看 ctx  ", score)
	run("每一万次看", scorePolitely)
}
