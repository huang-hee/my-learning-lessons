package main

import (
	"errors"
	"fmt"
	"io/fs"
	"os"
	"syscall"
)

func main() {
	fmt.Println("① 文字相同，不是同一个")
	// region identity
	a := errors.New("笔记不存在")
	b := errors.New("笔记不存在")
	fmt.Println(errors.Is(a, a), errors.Is(a, b))
	// endregion identity

	fmt.Println("② 标准库的 Is 方法")
	// region errno
	_, err := os.Open("没有这个文件")
	for e := err; e != nil; e = errors.Unwrap(e) {
		fmt.Printf("%-16T %v\n", e, e)
	}
	fmt.Println("errors.Is(err, fs.ErrNotExist)：", errors.Is(err, fs.ErrNotExist))
	fmt.Println("最里层 == fs.ErrNotExist：", error(syscall.ENOENT) == fs.ErrNotExist)
	// endregion errno

	fmt.Println("③ 自己写 Is 方法")
	// region use-is
	failed := fmt.Errorf("调用模型：%w", &APIError{Status: 429, Message: "请求太多"})
	fmt.Println(errors.Is(failed, ErrRetryable))
	fmt.Println(errors.Is(&APIError{Status: 400, Message: "参数错误"}, ErrRetryable))
	// endregion use-is
}

// region is-method
var ErrRetryable = errors.New("可以稍后重试")

type APIError struct {
	Status  int
	Message string
}

func (e *APIError) Error() string { return fmt.Sprintf("%d %s", e.Status, e.Message) }

func (e *APIError) Is(target error) bool {
	return target == ErrRetryable && (e.Status == 429 || e.Status >= 500)
}

// endregion is-method
