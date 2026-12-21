package lesson

import (
	"bytes"
	"testing"
	"time"
)

func TestHotspotFindsWeightedCost(t *testing.T) {
	samples := []Sample{{Name: "parse", Duration: 2 * time.Millisecond, Calls: 10}, {Name: "encode", Duration: 5 * time.Millisecond, Calls: 3}}
	if got := Hotspot(samples); got != "parse" {
		t.Fatalf("Hotspot() = %q, want parse", got)
	}
}

func TestClassifyLatencyUsesStableBands(t *testing.T) {
	cases := []struct {
		name string
		in   time.Duration
		want string
	}{
		{name: "fast", in: 9 * time.Millisecond, want: "fast"},
		{name: "normal", in: 10 * time.Millisecond, want: "normal"},
		{name: "slow", in: 100 * time.Millisecond, want: "slow"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			if got := ClassifyLatency(tc.in); got != tc.want {
				t.Fatalf("ClassifyLatency(%s) = %q, want %q", tc.in, got, tc.want)
			}
		})
	}
}

func TestMeasureReturnsValue(t *testing.T) {
	got, elapsed := Measure(func() int { return 42 })
	if got != 42 {
		t.Fatalf("Measure() value = %d, want 42", got)
	}
	if elapsed < 0 {
		t.Fatalf("Measure() duration = %s, want non-negative", elapsed)
	}
}

func TestAnalyzeBuildsDeterministicSummary(t *testing.T) {
	samples := []Sample{{Name: "parse", Duration: 2 * time.Millisecond, Calls: 10}, {Name: "encode", Duration: 5 * time.Millisecond, Calls: 3}}
	got := Analyze(samples)
	if got.Total != 35*time.Millisecond || got.Samples != 2 || got.Hotspot != "parse" {
		t.Fatalf("Analyze() = %#v, want total 35ms, 2 samples, parse hotspot", got)
	}
}

func TestCaptureCPUWritesProfile(t *testing.T) {
	var profile bytes.Buffer
	err := CaptureCPU(&profile, func() {
		for i := 0; i < 200_000; i++ {
			_ = i * i
		}
	})
	if err != nil {
		t.Fatalf("CaptureCPU() error = %v", err)
	}
	if profile.Len() == 0 || !bytes.HasPrefix(profile.Bytes(), []byte("\x1f\x8b")) {
		t.Fatalf("CaptureCPU() wrote %d bytes without a gzip profile", profile.Len())
	}
}

func TestCaptureCPURejectsMissingInputs(t *testing.T) {
	if err := CaptureCPU(nil, func() {}); err == nil {
		t.Fatal("CaptureCPU(nil, fn) should fail")
	}
	if err := CaptureCPU(&bytes.Buffer{}, nil); err == nil {
		t.Fatal("CaptureCPU(writer, nil) should fail")
	}
}

func BenchmarkAnalyze(b *testing.B) {
	samples := []Sample{{Name: "parse", Duration: 2 * time.Millisecond, Calls: 10}, {Name: "encode", Duration: 5 * time.Millisecond, Calls: 3}}
	b.ResetTimer()
	for i := 0; i < b.N; i++ {
		_ = Analyze(samples)
	}
}
