package main

import (
	"errors"
	"fmt"
)

func main() {
	// region join
	errTitle := errors.New("标题不能为空")
	errTags := errors.New("标签最多 5 个")

	err := errors.Join(errTitle, nil, errTags)
	fmt.Println(err)
	fmt.Println("两个都认得：", errors.Is(err, errTitle), errors.Is(err, errTags))
	fmt.Println("全是 nil：", errors.Join(nil, nil) == nil)
	fmt.Println("errors.Unwrap：", errors.Unwrap(err))
	// endregion join

	// region multi
	two := fmt.Errorf("保存失败：%w；清理也失败：%w", errTitle, errTags)
	fmt.Println(two)
	fmt.Println("两个都认得：", errors.Is(two, errTitle), errors.Is(two, errTags))
	// endregion multi
}
