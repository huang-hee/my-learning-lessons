package main

import "fmt"

// region code
func main() {
	ch := make(chan string)
	ch <- "你好" // 没有别人在接收，永远停在这里
	fmt.Println(<-ch)
}

// endregion code
