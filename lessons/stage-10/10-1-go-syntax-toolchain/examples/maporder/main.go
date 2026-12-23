package main

import (
	"fmt"
	"maps"
	"slices"
)

func main() {
	fmt.Println("① 没有这个键，还是值就是 0")
	lookup()
	fmt.Println("② 遍历顺序")
	order()
	fmt.Println("③ 取出键，排好序再遍历")
	sorted()
}

// region lookup
func lookup() {
	byModel := map[string]int{"claude": 1500, "gpt": 0}
	fmt.Println("gpt：", byModel["gpt"], "gemini：", byModel["gemini"])

	for _, model := range []string{"gpt", "gemini"} {
		if tokens, ok := byModel[model]; ok {
			fmt.Println(model, "有记录，token 数是", tokens)
		} else {
			fmt.Println(model, "没有记录")
		}
	}

	delete(byModel, "gpt")
	delete(byModel, "没有这个键") // 不会出错
	fmt.Println("删除之后还有", len(byModel), "个键")
}

// endregion lookup

// region order
func order() {
	byModel := map[string]int{"claude": 1500, "gemini": 500, "gpt": 800}
	for range 5 {
		for model := range byModel {
			fmt.Print(model, " ")
		}
		fmt.Println()
	}
}

// endregion order

// region sorted
func sorted() {
	byModel := map[string]int{"gpt": 800, "claude": 1500, "gemini": 500}
	for _, model := range slices.Sorted(maps.Keys(byModel)) {
		fmt.Println(model, byModel[model])
	}
}

// endregion sorted
