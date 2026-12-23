package main

import "fmt"

// region struct
type Record struct {
	Model  string
	Tokens int
}

// endregion struct

func main() {
	fmt.Println("① 只声明，不赋值")
	declared()
	fmt.Println("② nil 切片和 nil map")
	nilValues()
}

// region declared
func declared() {
	var count int
	var price float64
	var model string
	var done bool
	var record Record
	var tags []string
	var byModel map[string]int
	var next *Record

	fmt.Printf("int %v，float64 %v，string %q，bool %v\n", count, price, model, done)
	fmt.Printf("结构体 %+v\n", record)
	fmt.Println("切片是 nil：", tags == nil)
	fmt.Println("map 是 nil：", byModel == nil)
	fmt.Println("指针是 nil：", next == nil)
}

// endregion declared

// region nil-values
func nilValues() {
	var tags []string
	fmt.Println("nil 切片的长度：", len(tags))
	tags = append(tags, "api")
	fmt.Println("append 之后：", tags)

	var byModel map[string]int
	fmt.Println("nil map 的长度：", len(byModel))
	fmt.Println("读一个不存在的键：", byModel["claude"])
}

// endregion nil-values
