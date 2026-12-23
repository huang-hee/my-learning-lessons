//go:build ignore

// region code
package main

import "fmt"

func main() {
	count := 3               // int
	var total int64 = 1500   // int64
	var price float64 = 0.25 // float64

	fmt.Println(total / count)
	fmt.Println(count * price)

	if count {
		fmt.Println("有记录")
	}
}

// endregion code
