package main

import (
	"fmt"
	"time"
)

// region code
func main() {
	defer func() { fmt.Println("main 接住了：", recover()) }()

	go func() {
		panic("后台任务出错")
	}()

	time.Sleep(100 * time.Millisecond)
	fmt.Println("main 正常结束")
}

// endregion code
