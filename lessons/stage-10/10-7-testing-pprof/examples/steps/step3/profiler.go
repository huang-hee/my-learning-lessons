package lesson

import (
	"fmt"
	"io"
	"runtime/pprof"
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

func Measure(fn func() int) (int, time.Duration) {
	started := time.Now()
	value := fn()
	return value, time.Since(started)
}

func Analyze(samples []Sample) ProfileSummary {
	var total time.Duration
	for _, sample := range samples {
		total += sample.Duration * time.Duration(sample.Calls)
	}
	return ProfileSummary{Total: total, Samples: len(samples), Hotspot: Hotspot(samples)}
}

func CaptureCPU(w io.Writer, fn func()) error {
	if w == nil || fn == nil {
		return fmt.Errorf("writer and function are required")
	}
	if err := pprof.StartCPUProfile(w); err != nil {
		return err
	}
	defer pprof.StopCPUProfile()
	fn()
	return nil
}
