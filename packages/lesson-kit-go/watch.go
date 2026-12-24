package lessonkit

import (
	"fmt"
	"os"
	"runtime/metrics"
	"strconv"
	"time"
)

// 单条用例最多能用的内存。无限追加、无限启动 goroutine 时，在拖慢整台电脑之前结束。
const memoryLimit = 2 << 30

// watchExitCode 只用来和被测代码自己的退出码区分开，适配器先看说明再看退出码。
const watchExitCode = 97

// stop 结束这条用例所在的进程，连同它启动的外部命令。
// 不会返回，说明要在调用之前写好。
func stop() {
	killCommands()
	os.Exit(watchExitCode)
}

// Watch 由判题适配器生成的测试文件调用，写课的人不用管：一条用例超过限时，或内存用得太多时，
// 说明停在练习代码的哪一行，并结束进程。每条用例在自己的进程里运行，不影响其他用例。
func Watch() {
	ms, err := strconv.Atoi(os.Getenv("LESSONKIT_CASE_TIMEOUT_MS"))
	if err != nil {
		return
	}
	limit := time.Duration(ms) * time.Millisecond
	go func() {
		samples := []metrics.Sample{
			{Name: "/memory/classes/total:bytes"},
			{Name: "/memory/classes/heap/released:bytes"},
		}
		for deadline := time.Now().Add(limit); time.Now().Before(deadline); time.Sleep(50 * time.Millisecond) {
			metrics.Read(samples)
			if samples[0].Value.Uint64()-samples[1].Value.Uint64() > memoryLimit {
				emit(report{
					Message:  "这条用例用的内存太多，已强制结束：可能在循环里不停地追加数据、启动 goroutine，或者递归停不下来",
					Expected: "内存用量不超过 2 GB",
					Actual:   describeStuck(),
				})
				stop()
			}
		}
		emit(report{
			Message:  fmt.Sprintf("这条用例运行了 %s还没结束，已强制结束", seconds(limit)),
			Expected: seconds(limit) + "内结束",
			Actual:   describeStuck(),
		})
		stop()
	}()
}
