package main

import (
	"errors"
	"fmt"
	"io"
)

// region quota
// quotaFile 模拟有配额的网络磁盘：写入先进缓冲区，关闭时才真正保存。
type quotaFile struct{ buffered int }

func (f *quotaFile) Write(p []byte) (int, error) {
	f.buffered += len(p)
	return len(p), nil
}

func (f *quotaFile) Close() error {
	if f.buffered > 10 {
		return errors.New("超出配额，没有保存")
	}
	return nil
}

// endregion quota

// region wrong
func saveWrong(file io.WriteCloser, text string) error {
	defer file.Close() // 返回的错误没人看
	_, err := io.WriteString(file, text)
	return err
}

// endregion wrong

// region right
func saveRight(file io.WriteCloser, text string) (err error) {
	defer func() { err = errors.Join(err, file.Close()) }()
	_, err = io.WriteString(file, text)
	return err
}

// endregion right

func main() {
	fmt.Println("saveWrong：", saveWrong(&quotaFile{}, "一段很长的笔记"))
	fmt.Println("saveRight：", saveRight(&quotaFile{}, "一段很长的笔记"))
	fmt.Println("saveRight 写得下：", saveRight(&quotaFile{}, "短"))
}
