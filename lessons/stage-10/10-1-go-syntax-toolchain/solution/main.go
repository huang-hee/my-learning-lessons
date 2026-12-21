package main

import (
	"fmt"
	"os"
	"sort"
	"strconv"
	"strings"
)

type Stats struct {
	Total int
	Count int
}

func parseCount(text string) (int, error) {
	value, err := strconv.Atoi(strings.TrimSpace(text))
	if err != nil || value < 0 {
		return 0, fmt.Errorf("count must be a non-negative integer: %q", text)
	}
	return value, nil
}

func summarize(values []int) Stats {
	stats := Stats{Count: len(values)}
	for _, value := range values {
		stats.Total += value
	}
	return stats
}

func countTags(tags []string) map[string]int {
	counts := make(map[string]int, len(tags))
	for _, tag := range tags {
		tag = strings.TrimSpace(tag)
		if tag != "" {
			counts[tag]++
		}
	}
	return counts
}

func renderReport(stats Stats, tags map[string]int) string {
	keys := make([]string, 0, len(tags))
	for key := range tags {
		keys = append(keys, key)
	}
	sort.Strings(keys)
	parts := make([]string, 0, len(keys))
	for _, key := range keys {
		parts = append(parts, fmt.Sprintf("%s=%d", key, tags[key]))
	}
	return fmt.Sprintf("total=%d count=%d tags=%s", stats.Total, stats.Count, strings.Join(parts, ","))
}

func main() {
	values := make([]int, 0, len(os.Args)-1)
	tags := make([]string, 0, len(os.Args)-1)
	for _, arg := range os.Args[1:] {
		value, err := parseCount(arg)
		if err != nil {
			tags = append(tags, arg)
			continue
		}
		values = append(values, value)
	}
	fmt.Println(renderReport(summarize(values), countTags(tags)))
}
