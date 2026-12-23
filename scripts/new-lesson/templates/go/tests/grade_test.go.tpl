package main

import (
	"testing"

	"mll.local/lessonkit"
)

// 判题代码和练习编译在一起：除了测试函数，顶层的名字都以 grade 开头，不和学习者起的名字重复
var gradeNames = []string{"小明", "小红"}

func TestGreetIncludesName(t *testing.T) {
	for _, name := range gradeNames {
		lessonkit.Equal(t, "greet 应该把名字放进问候语里", "你好，"+name, greet(name))
	}
}
