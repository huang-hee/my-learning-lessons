// Package notes 是笔记工具的几层代码：校验参数、读写文件、决定状态码、运行工具。
package notes

import "errors"

// 这三个错误是对外的约定，调用方用 errors.Is 判断。这个文件不用改。
var (
	// ErrInvalid 表示调用方给的参数不合法。
	ErrInvalid = errors.New("参数不合法")
	// ErrNotFound 表示没有这个 ID 的笔记。
	ErrNotFound = errors.New("笔记不存在")
	// ErrPanic 表示工具运行时 panic 了。
	ErrPanic = errors.New("工具崩溃了")
)

// Note 是一条笔记。
type Note struct {
	ID    string `json:"id"`
	Title string `json:"title"`
}
