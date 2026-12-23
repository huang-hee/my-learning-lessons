package main

import "fmt"

func main() {
	fmt.Println("① defer 的函数里直接调用：", direct())
	fmt.Println("② 没有 panic 时调用：", recover())
	fmt.Println("③ 隔了一层：")
	defer fmt.Println("main 的 defer 执行了，但 panic 还在往外走")
	nested()
}

// region direct
func direct() (result string) {
	defer func() {
		if value := recover(); value != nil {
			result = fmt.Sprintf("接住了：%v", value)
		}
	}()
	panic("出事了")
}

// endregion direct

// region nested
func nested() {
	defer func() {
		handle() // recover 在 handle 里，不是 defer 直接调用的那个函数
	}()
	panic("出事了")
}

func handle() {
	if value := recover(); value != nil {
		fmt.Println("接住了：", value)
	}
}

// endregion nested
