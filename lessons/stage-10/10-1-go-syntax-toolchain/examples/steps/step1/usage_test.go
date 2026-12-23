package main

import "testing"

// 这个文件是你自己的测试：在练习目录里运行 go test 就会执行它，可以随便改、随便加。
// 判题用的是课程目录 tests/ 下的另一份测试，不看这个文件。

func TestParseRecord(t *testing.T) {
	got, err := parseRecord("claude=1200")
	if err != nil {
		t.Fatalf("parseRecord 返回了错误：%v", err)
	}
	want := Record{Model: "claude", Tokens: 1200}
	if got != want {
		t.Errorf("parseRecord(%q) = %+v，期望 %+v", "claude=1200", got, want)
	}
}

// region test-bad-input
func TestParseRecordRejectsBadInput(t *testing.T) {
	for _, text := range []string{"claude", "=5", "claude=很多", "claude=-1"} {
		if got, err := parseRecord(text); err == nil {
			t.Errorf("parseRecord(%q) = %+v，期望返回错误", text, got)
		}
	}
}

// endregion test-bad-input
