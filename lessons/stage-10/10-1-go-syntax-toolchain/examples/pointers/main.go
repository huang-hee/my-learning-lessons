package main

import "fmt"

type Record struct {
	Model  string
	Tokens int
}

// region add
func addByValue(record Record, n int) {
	record.Tokens += n // 改的是副本
}

func addByPointer(record *Record, n int) {
	record.Tokens += n // 顺着地址改到原来的那个
}

func main() {
	record := Record{Model: "claude", Tokens: 1200}

	addByValue(record, 300)
	fmt.Println("传值之后：", record.Tokens)

	addByPointer(&record, 300)
	fmt.Println("传指针之后：", record.Tokens)

	p := &record // p 的类型是 *Record
	copied := *p // 取出 p 指向的值，得到一份副本
	copied.Tokens = 0
	fmt.Println("改副本之后：", record.Tokens, "p.Tokens =", p.Tokens)
}

// endregion add
