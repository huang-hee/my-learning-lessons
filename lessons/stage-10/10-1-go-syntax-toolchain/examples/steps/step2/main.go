package main

import (
	"fmt"
	"os"
	"strconv"
	"strings"
)

type Stats struct {
	Total int
	Count int
}

func parseCount(text string) (int, error) {
	return strconv.Atoi(strings.TrimSpace(text))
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
		if tag = strings.TrimSpace(tag); tag != "" {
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
	return fmt.Sprintf("total=%d count=%d tags=%d", stats.Total, stats.Count, len(keys))
}

func main() {
	values := make([]int, 0, len(os.Args)-1)
	for _, arg := range os.Args[1:] {
		value, err := parseCount(arg)
		if err != nil || value < 0 {
			continue
		}
		values = append(values, value)
	}
	fmt.Println(renderReport(summarize(values), countTags(nil)))
}
