package main

import (
	"errors"
	"fmt"
	"strconv"
)

func main() {
	for _, raw := range []string{"4", "0", "四"} {
		text, err := report(raw)
		fmt.Printf("%q → %q，错误 %v\n", raw, text, err)
	}
}

// region report
func report(raw string) (string, error) {
	people, err := strconv.Atoi(raw)
	if err != nil {
		return "", err
	}
	each, err := split(1200, people)
	if err != nil {
		return "", err
	}
	return fmt.Sprintf("每人 %d 元", each), nil
}

func split(total, people int) (int, error) {
	if people == 0 {
		return 0, errors.New("人数不能是 0")
	}
	return total / people, nil
}

// endregion report
