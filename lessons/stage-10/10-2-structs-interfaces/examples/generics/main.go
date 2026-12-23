package main

import "fmt"

// region code
// Map 把 items 里的每个元素交给 f，收集结果。T、U 是类型参数，any 表示不限制。
func Map[T, U any](items []T, f func(T) U) []U {
	result := make([]U, 0, len(items))
	for _, item := range items {
		result = append(result, f(item))
	}
	return result
}

func main() {
	names := []string{"claude", "gpt"}
	lengths := Map(names, func(name string) int { return len(name) })
	fmt.Println(lengths)
}

// endregion code
