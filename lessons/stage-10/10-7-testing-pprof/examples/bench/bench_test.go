package bench

import (
	"math/bits"
	"strings"
	"testing"
)

// region concat
func concat(lines []string) string {
	out := ""
	for _, line := range lines {
		out += line
	}
	return out
}

func build(lines []string) string {
	var out strings.Builder
	for _, line := range lines {
		out.WriteString(line)
	}
	return out.String()
}

// endregion concat

// region bench
func BenchmarkJoin(b *testing.B) {
	lines := strings.SplitAfter(strings.Repeat("INFO tool=search 命中 12 条\n", 1000), "\n")
	b.Run("concat", func(b *testing.B) {
		for range b.N {
			concat(lines)
		}
	})
	b.Run("build", func(b *testing.B) {
		for range b.N {
			build(lines)
		}
	})
}

// endregion bench

// region dead
func hash(i int) int { return bits.OnesCount64(uint64(i) * 0x9E3779B97F4A7C15 % 1_000_003) }

func BenchmarkHashDropped(b *testing.B) {
	for i := range b.N {
		hash(i)
	}
}

var sink int

func BenchmarkHashKept(b *testing.B) {
	total := 0
	for i := range b.N {
		total += hash(i)
	}
	sink = total
}

// endregion dead
