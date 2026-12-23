package main

import (
	"cmp"
	"fmt"
	"maps"
	"slices"
	"strconv"
	"strings"
)

// Record 是一次模型调用的用量。
type Record struct {
	Model  string
	Tokens int
}

// Stats 是全部调用的汇总。
type Stats struct {
	Count   int
	Total   int
	ByModel map[string]int
}

// region parse-record
// parseRecord 把「模型=token 数」解析成一条记录。
func parseRecord(text string) (Record, error) {
	model, value, found := strings.Cut(text, "=")
	model = strings.TrimSpace(model)
	if !found || model == "" {
		return Record{}, fmt.Errorf("%q 的格式不对，应该写成 模型=token 数", text)
	}
	tokens, err := strconv.Atoi(strings.TrimSpace(value))
	if err != nil {
		return Record{}, fmt.Errorf("%q 里的 token 数不是整数", text)
	}
	if tokens < 0 {
		return Record{}, fmt.Errorf("%q 里的 token 数不能是负数", text)
	}
	return Record{Model: model, Tokens: tokens}, nil
}

// endregion parse-record

// region summarize
// summarize 统计条数、总数和每个模型的 token 数。
func summarize(records []Record) Stats {
	stats := Stats{
		Count:   len(records),
		ByModel: make(map[string]int),
	}
	for _, record := range records {
		stats.Total += record.Tokens
		stats.ByModel[record.Model] += record.Tokens
	}
	return stats
}

// endregion summarize

// region top-records
// topRecords 返回 token 最多的前 n 条，从多到少排列。
func topRecords(records []Record, n int) []Record {
	sorted := slices.Clone(records)
	slices.SortStableFunc(sorted, func(a, b Record) int {
		return cmp.Compare(b.Tokens, a.Tokens)
	})
	n = max(0, min(n, len(sorted)))
	return sorted[:n]
}

// endregion top-records

// region render-report
// renderReport 把汇总结果写成多行文字。
func renderReport(stats Stats, top []Record) string {
	lines := []string{fmt.Sprintf("共 %d 次调用，%d 个 token", stats.Count, stats.Total)}
	for _, model := range slices.Sorted(maps.Keys(stats.ByModel)) {
		lines = append(lines, fmt.Sprintf("%s：%d", model, stats.ByModel[model]))
	}
	for i, record := range top {
		lines = append(lines, fmt.Sprintf("第 %d 名：%s %d", i+1, record.Model, record.Tokens))
	}
	return strings.Join(lines, "\n")
}

// endregion render-report

// region run
// run 把命令行参数变成报告。任何一个参数解析失败，都返回错误，不返回报告。
func run(args []string, top int) (string, error) {
	records := make([]Record, 0, len(args))
	for i, arg := range args {
		record, err := parseRecord(arg)
		if err != nil {
			return "", fmt.Errorf("第 %d 个参数：%w", i+1, err)
		}
		records = append(records, record)
	}
	return renderReport(summarize(records), topRecords(records, top)), nil
}

// endregion run
