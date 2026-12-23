package main

import (
	"errors"
	"fmt"
)

// region layers
var ErrNotFound = errors.New("笔记不存在")

func get(id string) error {
	return fmt.Errorf("读取笔记 %q：%w", id, ErrNotFound)
}

func summarize(id string) error {
	if err := get(id); err != nil {
		return fmt.Errorf("生成摘要：%w", err)
	}
	return nil
}

// endregion layers

func main() {
	fmt.Println("① 一层层拆开")
	// region unwrap
	err := summarize("n9")
	for e := err; e != nil; e = errors.Unwrap(e) {
		fmt.Printf("%-18T %v\n", e, e)
	}
	// endregion unwrap

	fmt.Println("② 两种动词")
	// region verbs
	wrapped := fmt.Errorf("生成摘要：%w", ErrNotFound)
	formatted := fmt.Errorf("生成摘要：%v", ErrNotFound)
	fmt.Println(wrapped, "|", formatted)
	fmt.Println("wrapped == ErrNotFound：", wrapped == ErrNotFound)
	fmt.Println("errors.Is(wrapped)：", errors.Is(wrapped, ErrNotFound))
	fmt.Println("errors.Is(formatted)：", errors.Is(formatted, ErrNotFound))
	// endregion verbs
}
