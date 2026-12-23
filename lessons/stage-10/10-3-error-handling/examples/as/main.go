package main

import (
	"errors"
	"fmt"
)

// region types
type ByPointer struct{ Field string }

func (e *ByPointer) Error() string { return e.Field + " 不合法" }

type ByValue struct{ Field string }

func (e ByValue) Error() string { return e.Field + " 不合法" }

// endregion types

func main() {
	// region use
	err := fmt.Errorf("检查参数：%w", &ByPointer{Field: "limit"})
	var p *ByPointer
	if errors.As(err, &p) {
		fmt.Println("取出来了：", p.Field)
	}
	// endregion use

	// region mismatch
	returned := error(&ByValue{Field: "limit"}) // 返回的是指针
	var v ByValue                               // 要的是值
	fmt.Println("要 ByValue：", errors.As(returned, &v))
	var pv *ByValue
	fmt.Println("要 *ByValue：", errors.As(returned, &pv))
	// endregion mismatch
}
