package notes

import (
	"fmt"
	"log"
	"runtime/debug"
)

// region run-tool
// RunTool 运行一个工具。工具 panic 时返回 ErrPanic，进程不会退出。
func RunTool(name string, tool func() (string, error)) (result string, err error) {
	defer func() {
		if value := recover(); value != nil {
			log.Printf("工具 %s panic：%v\n%s", name, value, debug.Stack())
			err = fmt.Errorf("工具 %s：%w：%v", name, ErrPanic, value)
		}
	}()
	return tool()
}

// endregion run-tool
