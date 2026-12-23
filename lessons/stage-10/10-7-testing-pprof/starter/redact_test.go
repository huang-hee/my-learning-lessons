package redact_test

import (
	"testing"

	redact "lesson/10-7-testing-pprof"
)

func TestRedact(t *testing.T) {
	got := redact.Redact("key=sk-live_9f8e7d6c5b ok")
	if want := "key=[密钥] ok"; got != want {
		t.Errorf("得到 %q，期望 %q", got, want)
	}
}
