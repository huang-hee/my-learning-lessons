package lesson

import (
	"io"
	"time"
)

type Sample struct {
	Name     string
	Duration time.Duration
	Calls    int
}

type ProfileSummary struct {
	Total   time.Duration
	Samples int
	Hotspot string
}

func Hotspot(samples []Sample) string {
	var name string
	var best time.Duration
	for _, sample := range samples {
		total := sample.Duration * time.Duration(sample.Calls)
		if total > best {
			best, name = total, sample.Name
		}
	}
	return name
}

func ClassifyLatency(d time.Duration) string {
	switch {
	case d < 10*time.Millisecond:
		return "fast"
	case d < 100*time.Millisecond:
		return "normal"
	default:
		return "slow"
	}
}

func Measure(fn func() int) (int, time.Duration) { return 0, 0 }
func Analyze(samples []Sample) ProfileSummary    { return ProfileSummary{} }
func CaptureCPU(w io.Writer, fn func()) error    { return nil }
