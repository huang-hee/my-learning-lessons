package parallel

import (
	"testing"
	"time"
)

var start = time.Now()

func at() time.Duration { return time.Since(start).Round(100 * time.Millisecond) }

// region parallel
func TestParallel(t *testing.T) {
	t.Cleanup(func() { t.Logf("%v Cleanup 执行", at()) })
	defer func() { t.Logf("%v defer 执行，外层函数返回", at()) }()
	for _, name := range []string{"a", "b", "c"} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			t.Logf("%v 开始", at())
			time.Sleep(300 * time.Millisecond)
			t.Logf("%v 结束", at())
		})
	}
}

// endregion parallel
