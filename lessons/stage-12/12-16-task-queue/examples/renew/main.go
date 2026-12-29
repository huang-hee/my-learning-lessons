// 固定租约和续租的区别：任务要做 150 秒，租约只有 60 秒。
// 用假时钟一秒一秒往前走，不用真的等。
package main

import "fmt"

const (
	leaseSeconds = 60
	workSeconds  = 150
	renewEvery   = 20
)

// region renew

// simulate 返回第二个 worker 能领走任务的时刻。crashAt 小于 0 表示 worker 不会崩溃。
func simulate(renew bool, crashAt int) (takenOverAt int, finished bool) {
	until := leaseSeconds
	for now := 0; ; now++ {
		alive := crashAt < 0 || now < crashAt
		if alive && renew && now > 0 && now%renewEvery == 0 {
			until = now + leaseSeconds
		}
		if now >= until {
			return now, false
		}
		if alive && now >= workSeconds {
			return 0, true
		}
	}
}

// endregion renew

func report(name string, renew bool, crashAt int) {
	takenOverAt, finished := simulate(renew, crashAt)
	if finished {
		fmt.Printf("%s：第 %d 秒做完，租约一直有效\n", name, workSeconds)
		return
	}
	fmt.Printf("%s：第 %d 秒租约到期，别的 worker 可以领走\n", name, takenOverAt)
}

func main() {
	fmt.Printf("任务要做 %d 秒，租约 %d 秒，续租间隔 %d 秒\n", workSeconds, leaseSeconds, renewEvery)
	report("不续租，worker 正常", false, -1)
	report("续租，worker 正常　", true, -1)
	report("续租，第 100 秒崩溃", true, 100)
}
