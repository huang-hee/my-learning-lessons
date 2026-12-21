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

func Hotspot(samples []Sample) string { return "" }

func ClassifyLatency(d time.Duration) string { return "unknown" }

func Measure(fn func() int) (int, time.Duration) { return 0, 0 }

func Analyze(samples []Sample) ProfileSummary { return ProfileSummary{} }

func CaptureCPU(w io.Writer, fn func()) error { return nil }
