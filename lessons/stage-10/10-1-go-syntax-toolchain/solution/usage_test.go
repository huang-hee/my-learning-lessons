package main

import (
	"slices"
	"testing"
)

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

// region test-summarize
func TestSummarize(t *testing.T) {
	stats := summarize([]Record{{"claude", 1200}, {"gpt", 800}, {"claude", 300}})
	if stats.Count != 3 || stats.Total != 2300 {
		t.Errorf("Count = %d，Total = %d，期望 3 和 2300", stats.Count, stats.Total)
	}
	if got := stats.ByModel["claude"]; got != 1500 {
		t.Errorf("ByModel[claude] = %d，期望 1500", got)
	}
}

// endregion test-summarize

// region test-top
func TestTopRecordsKeepsInput(t *testing.T) {
	records := []Record{{"claude", 300}, {"gpt", 800}, {"gemini", 500}}
	before := slices.Clone(records)

	top := topRecords(records, 2)

	want := []Record{{"gpt", 800}, {"gemini", 500}}
	if !slices.Equal(top, want) {
		t.Errorf("topRecords(records, 2) = %v，期望 %v", top, want)
	}
	if !slices.Equal(records, before) {
		t.Errorf("传入的切片被改成了 %v，期望保持 %v", records, before)
	}
}

// endregion test-top

// region test-run
func TestRunReportsBadArgument(t *testing.T) {
	report, err := run([]string{"claude=1200", "gpt=oops"}, 3)
	if err == nil {
		t.Fatalf("有一个参数写错了，期望返回错误，实际得到报告：%q", report)
	}
}

// endregion test-run
