package main

import "fmt"

// region code
func main() {
	defer fmt.Println("main 的 defer")
	first([]string{})
	fmt.Println("这一行不会执行")
}

func first(items []string) string {
	defer fmt.Println("first 的 defer")
	return items[0]
}

// endregion code
