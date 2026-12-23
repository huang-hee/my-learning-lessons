package main

import (
	"errors"
	"fmt"
	"io/fs"
	"os"
)

// region stores
var ErrNotFound = errors.New("笔记不存在")

// fromFile 用 %w 把文件系统的错误也交了出去。
func fromFile(id string) error {
	_, err := os.ReadFile(id + ".json")
	return fmt.Errorf("读取笔记 %q：%w", id, err)
}

// fromMemory 是后来换上的内存存储，里面根本没有文件。
func fromMemory(id string) error {
	return fmt.Errorf("读取笔记 %q：%w", id, ErrNotFound)
}

// endregion stores

func main() {
	// region caller
	for _, get := range []func(string) error{fromFile, fromMemory} {
		err := get("n9")
		if errors.Is(err, fs.ErrNotExist) { // 调用方依赖了文件系统的错误
			fmt.Println("404 没有这条笔记")
		} else {
			fmt.Println("500 服务出故障了：", err)
		}
	}
	// endregion caller
}
