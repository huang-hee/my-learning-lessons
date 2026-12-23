package main

import (
	"flag"
	"fmt"
	"os"
)

// main 只做三件事：读参数、调用 run、决定往哪里输出和用什么退出码。这个文件不用改。
func main() {
	top := flag.Int("top", 3, "列出 token 最多的前几条记录")
	flag.Parse()

	report, err := run(flag.Args(), *top)
	if err != nil {
		fmt.Fprintln(os.Stderr, "错误：", err)
		os.Exit(1)
	}
	fmt.Println(report)
}
