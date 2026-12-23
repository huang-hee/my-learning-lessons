// Package greet 演示导出规则：大写开头的名字别的包能用，小写开头的只能在包内用。
package greet

// Hello 大写开头，别的包可以调用。
func Hello(name string) string {
	return prefix() + name
}

// prefix 小写开头，只有 greet 包里的代码能调用。
func prefix() string {
	return "你好，"
}
