package notes

import "testing"

// 这个文件是你自己的测试：在练习目录里运行 go test 就会执行它，可以随便改、随便加。
// 判题用的是课程目录 tests/ 下的另一份测试，不看这个文件。

func TestParseLimit(t *testing.T) {
	limit, err := ParseLimit("20")
	if err != nil || limit != 20 {
		t.Errorf(`ParseLimit("20") = %d, %v，期望 20, nil`, limit, err)
	}
}
