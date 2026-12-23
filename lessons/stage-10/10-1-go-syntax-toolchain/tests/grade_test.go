package main

import (
	"fmt"
	"slices"
	"strings"
	"testing"

	"mll.local/lessonkit"
)

func gradeCall(records []Record) string {
	return lessonkit.Format(records)
}

func TestParseRecordReadsModelAndTokens(t *testing.T) {
	for _, c := range []struct {
		text string
		want Record
	}{
		{"claude=1200", Record{Model: "claude", Tokens: 1200}},
		{"  gpt = 800 ", Record{Model: "gpt", Tokens: 800}},
		{"gemini-2.5\t=\t0", Record{Model: "gemini-2.5", Tokens: 0}},
	} {
		got, err := parseRecord(c.text)
		lessonkit.NoError(t, fmt.Sprintf("parseRecord(%q) 不应当出错", c.text), err)
		lessonkit.Equal(t, fmt.Sprintf("parseRecord(%q) 的结果不对", c.text), c.want, got)
	}
}

func TestParseRecordRejectsBadInput(t *testing.T) {
	for _, bad := range []struct{ text, problem string }{
		{"claude", "没有等号"},
		{"=5", "没有模型名"},
		{"   =5", "模型名只有空白"},
		{"claude=", "没有 token 数"},
		{"claude=很多", "token 数不是数字"},
		{"claude=12.5", "token 数不是整数"},
		{"claude=-1", "token 数是负数"},
	} {
		_, err := parseRecord(bad.text)
		lessonkit.WantError(t, fmt.Sprintf("parseRecord(%q) 应当返回 error：%s", bad.text, bad.problem), err)
		if !strings.Contains(err.Error(), strings.TrimSpace(bad.text)) {
			lessonkit.Fail(t, "错误信息里看不出是哪一段输入写错了", fmt.Sprintf("错误信息包含 %q", bad.text), err.Error())
		}
	}
}

func TestSummarizeCountsRecords(t *testing.T) {
	records := []Record{{"claude", 1200}, {"gpt", 800}, {"claude", 300}}
	stats := summarize(records)
	lessonkit.Equal(t, "summarize("+gradeCall(records)+") 的 Count 不对", 3, stats.Count)
	lessonkit.Equal(t, "summarize("+gradeCall(records)+") 的 Total 不对", 2300, stats.Total)

	one := []Record{{"gpt", 7}}
	stats = summarize(one)
	lessonkit.Equal(t, "summarize("+gradeCall(one)+") 的 Count 不对", 1, stats.Count)
	lessonkit.Equal(t, "summarize("+gradeCall(one)+") 的 Total 不对", 7, stats.Total)
}

func TestSummarizeGroupsByModel(t *testing.T) {
	records := []Record{{"claude", 1200}, {"gpt", 800}, {"claude", 300}}
	stats := summarize(records)
	lessonkit.Equal(t, "summarize("+gradeCall(records)+") 的 ByModel 不对", map[string]int{"claude": 1500, "gpt": 800}, stats.ByModel)

	empty := summarize(nil)
	if empty.ByModel == nil {
		lessonkit.Fail(t, "没有记录时 ByModel 是 nil，调用方往里写会 panic", "一个已经创建好的空 map", "nil map")
	}
	lessonkit.Equal(t, "没有记录时 ByModel 应当是空的", 0, len(empty.ByModel))
}

func TestTopRecordsSortsAndLimits(t *testing.T) {
	records := []Record{{"claude", 300}, {"gpt", 800}, {"gemini", 500}}
	sorted := []Record{{"gpt", 800}, {"gemini", 500}, {"claude", 300}}
	for _, c := range []struct{ n, want int }{{2, 2}, {1, 1}, {3, 3}, {10, 3}, {0, 0}, {-1, 0}} {
		note := fmt.Sprintf("topRecords(%s, %d) 的结果不对", gradeCall(records), c.n)
		got := topRecords(slices.Clone(records), c.n)
		if !slices.Equal(sorted[:c.want], got) {
			lessonkit.Fail(t, note, sorted[:c.want], got)
		}
	}
	if got := topRecords(nil, 3); len(got) != 0 {
		lessonkit.Fail(t, "没有记录时 topRecords 应当返回空切片", "[]", got)
	}
}

func TestTopRecordsKeepsInput(t *testing.T) {
	for _, records := range [][]Record{
		{{"claude", 300}, {"gpt", 800}, {"gemini", 500}},
		{{"claude", 800}, {"gpt", 500}, {"gemini", 300}},
	} {
		before := slices.Clone(records)
		for n := range len(records) + 1 {
			top := topRecords(records, n)
			lessonkit.Equal(t, fmt.Sprintf("topRecords(%s, %d) 返回的条数不对", gradeCall(before), n), n, len(top))
			lessonkit.Equal(t, "调用 topRecords 之后，传入的切片变了", before, records)

			// 写返回的切片、往后追加，都不应当写进传入的切片
			for i := range top {
				top[i].Tokens = -1
			}
			_ = append(top, Record{"新加的", -2})
			lessonkit.Equal(t, fmt.Sprintf("改动 topRecords(…, %d) 返回的切片之后，传入的切片跟着变了", n), before, records)
		}
	}
}

func TestRenderReportIsStable(t *testing.T) {
	stats := Stats{Count: 9, Total: 36, ByModel: map[string]int{}}
	want := []string{"共 9 次调用，36 个 token"}
	for i, model := range strings.Split("a b c d e f g h", " ") {
		stats.ByModel[model] = i + 1
		want = append(want, fmt.Sprintf("%s：%d", model, i+1))
	}
	top := []Record{{"h", 8}, {"g", 7}}
	want = append(want, "第 1 名：h 8", "第 2 名：g 7")

	// map 的遍历顺序每次都可能不同，多跑几次才看得出有没有排序
	for range 50 {
		got := strings.TrimSpace(renderReport(stats, top))
		if got != strings.Join(want, "\n") {
			lessonkit.Fail(t, "renderReport 的输出和约定的格式不一样", strings.Join(want, "\n"), got)
		}
	}
}

func TestRunStopsAtBadArgument(t *testing.T) {
	good := []string{"claude=1200", "gpt=800", "claude=300"}
	report, err := run(good, 1)
	lessonkit.NoError(t, "参数都写对时 run 不应当出错", err)
	want := "共 3 次调用，2300 个 token\nclaude：1500\ngpt：800\n第 1 名：claude 1200"
	if got := strings.TrimSpace(report); got != want {
		lessonkit.Fail(t, fmt.Sprintf("run(%q, 1) 的报告不对", good), want, got)
	}

	bad := []string{"claude=1200", "gpt=oops", "claude=300"}
	report, err = run(bad, 1)
	lessonkit.WantError(t, fmt.Sprintf("run(%q, 1) 应当返回 error：第 2 个参数写错了", bad), err)
	if !strings.Contains(err.Error(), "gpt=oops") {
		lessonkit.Fail(t, "run 返回的错误信息里看不出是哪个参数写错了", `包含 "gpt=oops"`, err.Error())
	}
	lessonkit.Equal(t, "run 返回 error 时，报告应当是空字符串", "", report)
}
