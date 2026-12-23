package main

import (
	"fmt"
	"strconv"
)

func main() {
	fmt.Println("① 返回两个值")
	results()
	fmt.Println("② 忽略错误")
	ignored()
	fmt.Println("③ defer")
	deferred()
}

// region parse
func parseTokens(text string) (int, error) {
	tokens, err := strconv.Atoi(text)
	if err != nil {
		return 0, fmt.Errorf("token 数 %q 不是整数", text)
	}
	return tokens, nil
}

func results() {
	for _, text := range []string{"1200", "很多"} {
		tokens, err := parseTokens(text)
		if err != nil {
			fmt.Println("出错：", err)
			continue
		}
		fmt.Println("解析成功：", tokens)
	}
}

// endregion parse

// region ignored
func ignored() {
	tokens, _ := parseTokens("很多")
	fmt.Println("拿到的 token 数：", tokens)
}

// endregion ignored

// region defer
func deferred() {
	fmt.Println("打开文件")
	defer fmt.Println("关闭文件")
	fmt.Println("读取内容")
}

// endregion defer
