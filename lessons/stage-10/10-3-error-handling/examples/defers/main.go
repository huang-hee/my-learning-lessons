package main

import "fmt"

func main() {
	fmt.Println("① 执行顺序")
	order()
	fmt.Println("② 参数什么时候算")
	arguments()
	fmt.Println("③ 改返回值")
	fmt.Println("没有名字的返回值：", unnamed())
	fmt.Println("具名返回值：", named())
	fmt.Println("④ 循环里的 defer")
	loop()
}

// region order
func order() {
	defer fmt.Println("先登记的，最后执行")
	defer fmt.Println("后登记的，先执行")
	fmt.Println("函数体")
}

// endregion order

// region arguments
func arguments() {
	count := 1
	defer fmt.Println("直接传参：", count)
	defer func() { fmt.Println("写在函数里：", count) }()
	count = 2
}

// endregion arguments

// region returns
func unnamed() string {
	result := "原来的"
	defer func() { result = "defer 改过的" }()
	return result
}

func named() (result string) {
	defer func() { result = "defer 改过的" }()
	return "原来的"
}

// endregion returns

// region loop
func loop() {
	for _, name := range []string{"a.json", "b.json"} {
		fmt.Println("打开", name)
		defer fmt.Println("关闭", name)
	}
	fmt.Println("循环结束")
}

// endregion loop
