package helpers

import (
	"os"
	"path/filepath"
	"testing"
)

// region helper
func equalWithout(t *testing.T, got, want int) {
	if got != want {
		t.Errorf("得到 %d，期望 %d", got, want)
	}
}

func equal(t *testing.T, got, want int) {
	t.Helper()
	if got != want {
		t.Errorf("得到 %d，期望 %d", got, want)
	}
}

func TestLineNumbers(t *testing.T) {
	equalWithout(t, 1+1, 3)
	equal(t, 1+1, 3)
}

// endregion helper

// region cleanup
func openLog(t *testing.T) *os.File {
	t.Helper()
	path := filepath.Join(t.TempDir(), "run.log")
	file, err := os.Create(path)
	if err != nil {
		t.Fatalf("创建日志文件失败：%v", err)
	}
	t.Cleanup(func() {
		t.Log("关闭 run.log")
		if err := file.Close(); err != nil {
			t.Errorf("关闭日志文件失败：%v", err)
		}
	})
	return file
}

func TestCleanup(t *testing.T) {
	file := openLog(t)
	t.Cleanup(func() { t.Log("后登记的先执行") })
	if _, err := file.WriteString("ok"); err != nil {
		t.Fatal(err)
	}
	t.Log("测试正文结束")
}

// endregion cleanup
