// 演示 flat 和 cum：每个函数自己干多少活是写定的，对照 pprof 读出来的比例。
package main

import (
	"fmt"
	"os"
	"runtime/pprof"
	"time"
)

var result uint64

// unit 是 1 份活：循环这么多次。
const unit = 20_000

// region calls

// handle 自己干 1 份活，再调用 parse 和 render。
func handle() {
	for i := range uint64(1 * unit) {
		result = result*31 + i
	}
	parse()
	render()
}

// parse 自己干 2 份，再让 checksum 干 3 份。
func parse() {
	for i := range uint64(2 * unit) {
		result = result*31 + i
	}
	checksum(3)
}

// render 自己不干活，让 checksum 干 4 份。
func render() { checksum(4) }

func checksum(parts uint64) {
	for i := range parts * unit {
		result = result*31 + i
	}
}

// endregion calls

// region record
func main() {
	file, err := os.Create("cpu.prof")
	if err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
	defer file.Close()
	if err := pprof.StartCPUProfile(file); err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
	for start := time.Now(); time.Since(start) < 2*time.Second; {
		handle()
	}
	pprof.StopCPUProfile()
	fmt.Println("已写入 cpu.prof")
}

// endregion record
