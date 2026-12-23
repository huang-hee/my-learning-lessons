package main

import (
	"fmt"
	"slices"
)

func main() {
	fmt.Println("① 切出来的一段和原来的共享数据")
	shared()
	fmt.Println("② append 之后还共享吗")
	appended()
	fmt.Println("③ 不想共享")
	separated()
	fmt.Println("④ 传给函数")
	passed()
}

// region shared
func shared() {
	a := []int{10, 20, 30, 40}
	b := a[:2]
	fmt.Println("a =", a, "b =", b)
	fmt.Println("len(b) =", len(b), "cap(b) =", cap(b))

	b[0] = 99
	fmt.Println("执行 b[0] = 99 之后，a =", a)
}

// endregion shared

// region appended
func appended() {
	a := []int{10, 20, 30, 40}
	b := a[:2]

	b = append(b, 77) // 容量够：写进原来的底层数组
	fmt.Println("第一次 append：a =", a, "b =", b)

	b = append(b, 78, 79) // 长度要变成 5，容量只有 4：换新的底层数组
	b[0] = 99
	fmt.Println("第二次 append：a =", a, "b =", b)
	fmt.Println("len(b) =", len(b), "cap(b) =", cap(b))
}

// endregion appended

// region separated
func separated() {
	a := []int{10, 20, 30, 40}

	b := slices.Clone(a[:2]) // 复制一份数据
	b[0] = 99
	b = append(b, 77)
	fmt.Println("slices.Clone：a =", a, "b =", b)

	c := a[:2:2] // 第三个数限制容量，下一次 append 一定会换底层数组
	c = append(c, 77)
	fmt.Println("a[:2:2]：a =", a, "c =", c)
}

// endregion separated

// region passed
func change(list []int) {
	list[0] = 99           // 写进底层数组，调用方看得见
	list = append(list, 5) // 只改了函数里的这个切片头
}

func passed() {
	a := []int{1, 2, 3}
	change(a)
	fmt.Println("调用 change(a) 之后，a =", a)
}

// endregion passed
