//go:build go1.24

package bench

import "testing"

// region loop
func BenchmarkHashLoop(b *testing.B) {
	i := 0
	for b.Loop() {
		hash(i)
		i++
	}
}

// endregion loop
