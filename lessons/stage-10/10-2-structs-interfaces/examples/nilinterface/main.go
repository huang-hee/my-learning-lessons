package main

import "fmt"

// region code
type EmptyIDError struct{}

func (e *EmptyIDError) Error() string { return "ID 不能为空" }

// 错误写法：声明一个具体类型的指针，最后统一返回它
func checkWrong(id string) error {
	var problem *EmptyIDError
	if id == "" {
		problem = &EmptyIDError{}
	}
	return problem
}

func checkRight(id string) error {
	if id == "" {
		return &EmptyIDError{}
	}
	return nil
}

func main() {
	wrong, right := checkWrong("n1"), checkRight("n1")
	fmt.Println("checkWrong 返回的 err != nil：", wrong != nil)
	fmt.Println("checkRight 返回的 err != nil：", right != nil)
	fmt.Printf("wrong 里的类型是 %T，right 里的类型是 %T\n", wrong, right)
}

// endregion code
