package racy

import "testing"

// region test
func TestCountTasks(t *testing.T) {
	if got := CountTasks(2); got != 2 {
		t.Errorf("得到 %d，期望 2", got)
	}
}

// endregion test
