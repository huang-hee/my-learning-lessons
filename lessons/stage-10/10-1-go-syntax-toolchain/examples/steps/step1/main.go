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
	return map[string]int{}
}

func renderReport(stats Stats, tags map[string]int) string {
	return fmt.Sprintf("total=%d count=%d tags=%d", stats.Total, stats.Count, len(tags))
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
