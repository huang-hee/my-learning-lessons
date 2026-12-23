package main

import (
	"fmt"
	"io"
	"os"
	"strings"
)

func main() {
	fmt.Println("① 没有声明 implements")
	implicit()
	fmt.Println("② 标准库的 io.Reader 和 io.Writer")
	standard()
	fmt.Println("③ 从接口里取回具体类型")
	assert()
}

// region implicit
// Greeter 由使用方定义：只写自己要调用的方法。
type Greeter interface {
	Greet() string
}

type User struct{ Name string }

func (u User) Greet() string { return "我是" + u.Name }

type Bot struct{ Model string }

func (b Bot) Greet() string { return "我是机器人 " + b.Model }

func welcome(g Greeter) {
	fmt.Println("欢迎！", g.Greet())
}

func implicit() {
	welcome(User{Name: "小明"})
	welcome(Bot{Model: "claude"})
}

// endregion implicit

// region standard
// show 能读任何来源：文件、网络响应、字符串，只要它有 Read 方法。
func show(name string, r io.Reader) {
	n, err := io.Copy(io.Discard, r)
	if err != nil {
		fmt.Println("读取失败：", err)
		return
	}
	fmt.Printf("%s有 %d 个字节\n", name, n)
}

func standard() {
	show("字符串", strings.NewReader("Go 语言"))

	file, err := os.Open("go.mod")
	if err != nil {
		fmt.Println(err)
		return
	}
	defer file.Close()
	show("go.mod ", file)
}

// endregion standard

// region assert
func describe(value any) string {
	switch v := value.(type) {
	case nil:
		return "空的"
	case string:
		return "字符串，长度 " + fmt.Sprint(len(v))
	case Greeter:
		return "会打招呼：" + v.Greet()
	default:
		return fmt.Sprintf("没见过的类型 %T", v)
	}
}

func assert() {
	var value any = "claude"
	text, ok := value.(string)
	fmt.Printf("%q %v\n", text, ok)
	number, ok := value.(int)
	fmt.Println(number, ok)

	for _, item := range []any{nil, "claude", Bot{Model: "claude"}, 3.14} {
		fmt.Println(describe(item))
	}
}

// endregion assert
