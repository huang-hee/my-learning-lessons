package main

import "fmt"

// region counter
type Counter struct {
	n int
}

func (c Counter) AddByValue() { c.n++ }

func (c *Counter) AddByPointer() { c.n++ }

func main() {
	var counter Counter
	counter.AddByValue()
	fmt.Println("值接收者：", counter.n)

	counter.AddByPointer() // 编译器自动取地址，等于 (&counter).AddByPointer()
	fmt.Println("指针接收者：", counter.n)
}

// endregion counter
