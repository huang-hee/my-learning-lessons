package main

import "fmt"

func main() {
	fmt.Println("① 声明")
	declare()
	fmt.Println("② 数字")
	numbers()
	fmt.Println("③ 字符串")
	text()
}

// region declare
func declare() {
	var model string = "claude" // 写全：名字、类型、值
	var tokens = 1200           // 类型由右边的值决定
	price := 0.25               // 最常用的写法，只能写在函数里
	const limit = 200_000       // 编译时就确定的值，不能再改

	fmt.Printf("model 是 %T，tokens 是 %T，price 是 %T，limit 是 %T\n", model, tokens, price, limit)
}

// endregion declare

// region numbers
func numbers() {
	count := 3
	var total int64 = 1500

	fmt.Println("7 / 2 =", 7/2)
	fmt.Println("7 / 2.0 =", 7/2.0)
	fmt.Println("total / int64(count) =", total/int64(count))
	fmt.Println("float64(count) * 0.25 =", float64(count)*0.25)

	big := 300
	fmt.Println("int8(big) =", int8(big))
}

// endregion numbers

// region text
func text() {
	word := "Go 语言"
	fmt.Println("len(word) =", len(word))
	fmt.Println("len([]rune(word)) =", len([]rune(word)))
	fmt.Println("word[3] =", word[3])
	for i, r := range word {
		fmt.Printf("下标 %d：%c（%T）\n", i, r, r)
	}
}

// endregion text
