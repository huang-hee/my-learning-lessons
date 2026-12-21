package main

import "testing"

func TestParseCount(t *testing.T) {
	value, err := parseCount(" 42 ")
	if err != nil || value != 42 { t.Fatalf("期望解析 42，实际 value=%d err=%v", value, err) }
}

func TestSummarize(t *testing.T) {
	stats := summarize([]int{2, 3, 5})
	if stats.Total != 10 || stats.Count != 3 { t.Fatalf("期望 total=10 count=3，实际 %+v", stats) }
}

func TestCountTags(t *testing.T) {
	counts := countTags([]string{"api", " api ", "worker"})
	if counts["api"] != 2 || counts["worker"] != 1 { t.Fatalf("期望 api=2 worker=1，实际 %#v", counts) }
}

func TestRenderReport(t *testing.T) {
	got := renderReport(Stats{Total: 10, Count: 3}, map[string]int{"api": 2, "worker": 1})
	if got != "total=10 count=3 tags=api=2,worker=1" { t.Fatalf("期望稳定排序的报告，实际 %q", got) }
}

func TestRejectsNegativeCount(t *testing.T) {
	if _, err := parseCount("-1"); err == nil { t.Fatal("负数应该返回错误") }
}
