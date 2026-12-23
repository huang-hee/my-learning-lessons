package main

import "fmt"

func main() {
	// region receive
	ch := make(chan int, 2)
	ch <- 7
	close(ch)

	value, ok := <-ch
	fmt.Println("第一次接收：", value, ok)
	value, ok = <-ch
	fmt.Println("第二次接收：", value, ok)
	// endregion receive

	// region panics
	try("往已关闭的 channel 发送", func() { ch <- 1 })
	try("再关闭一次", func() { close(ch) })
	var empty chan int
	try("关闭 nil channel", func() { close(empty) })
	// endregion panics
}

func try(name string, action func()) {
	defer func() { fmt.Println(name+"：", recover()) }()
	action()
}
