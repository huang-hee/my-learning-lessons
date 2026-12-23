package main

import "testing"

// 自己的测试：在练习目录运行 go test ./...，可以照着再加几条。判题用的是另一份测试。
func TestGreetReturnsText(t *testing.T) {
	if got := greet("小明"); got == "" {
		t.Errorf("greet(%q) 返回了空字符串", "小明")
	}
}
