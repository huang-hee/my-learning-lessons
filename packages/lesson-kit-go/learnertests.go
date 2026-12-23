package lessonkit

import (
	"context"
	"io/fs"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"strings"
	"testing"
	"time"
)

// LearnerTestsPass 用在「让学习者写测试」的课：练习目录里的测试应当全部通过。
// files 用正确的实现覆盖练习里的文件（练习目录里的路径 → 判题目录里的文件），不需要覆盖时传 nil。
func LearnerTestsPass(t testing.TB, limit time.Duration, files map[string]string) {
	t.Helper()
	passed, output := runLearnerTests(t, limit, files)
	if !passed {
		Fail(t, "实现是对的，但你写的测试没有通过", "测试在正确的实现上全部通过", output)
	}
}

// LearnerTestsCatch 把一份有错的实现换进练习目录的副本，学习者写的测试应当至少有一条不通过。
// bug 说明这份实现错在哪里，如「下标从 1 开始数」。
func LearnerTestsCatch(t testing.TB, limit time.Duration, bug string, files map[string]string) {
	t.Helper()
	if passed, _ := runLearnerTests(t, limit, files); passed {
		Fail(t, "换上一份有错的实现，你写的测试没有发现："+bug, "至少有一条测试不通过", "测试全部通过")
	}
}

// go test 先编译再运行 go vet。编译错误写在「# 包名」下面，vet 的写在「# [包名]」下面
var vetFailed = regexp.MustCompile(`(?m)^# \[.+\]\n[^#\s].*\.go:\d+:\d+: `)

// buildReport 取编译或 go vet 的报告，去掉最后的结论。报告从第一处看起，太长时留开头。
func buildReport(output string) string {
	output, _, _ = strings.Cut(output, "\nFAIL\t")
	lines := strings.Split(strings.TrimSpace(output), "\n")
	if len(lines) > 12 {
		lines = append(lines[:12:12], "……")
	}
	return strings.Join(lines, "\n")
}

func failBuild(t testing.TB, note, expected, output string) {
	t.Helper()
	r := report{Message: note, Expected: expected, Actual: buildReport(output), Build: output}
	emit(r)
	t.Fatalf("%s\n期望：%s\n实际：%s", r.Message, r.Expected, r.Actual)
}

var ranTests = regexp.MustCompile(`(?m)^=== RUN `)

func runLearnerTests(t testing.TB, limit time.Duration, files map[string]string) (bool, string) {
	t.Helper()
	dir := t.TempDir()
	if err := copyDir(os.Getenv("LESSON_TARGET"), dir); err != nil {
		t.Fatalf("判题环境不能复制练习目录：%v", err)
	}
	for name, source := range files {
		data, err := os.ReadFile(source)
		if err == nil {
			err = os.WriteFile(filepath.Join(dir, filepath.FromSlash(name)), data, 0o644)
		}
		if err != nil {
			t.Fatalf("判题环境不能替换 %s：%v", name, err)
		}
	}
	ctx, cancel := context.WithTimeout(context.Background(), limit)
	defer cancel()
	cmd := exec.CommandContext(ctx, "go", "test", "-count=1", "-json", "./...")
	cmd.Dir = dir
	cmd.Env = append(os.Environ(), "GOWORK=off")
	cmd.WaitDelay = time.Second
	out, err := cmd.CombinedOutput()
	report := readTestReport(out)
	switch vet := vetFailed.FindStringIndex(report.text); {
	case ctx.Err() != nil:
		Fail(t, "你写的测试没有在限时内跑完", seconds(limit)+"内跑完", report.unfinished())
	case vet != nil:
		failBuild(t, "你写的测试能编译，但 go vet 查出了多半会出错的写法，测试没有运行。在练习目录运行 go vet ./... 看完整的报告", "go vet 没有报告", report.text[vet[0]:])
	case strings.Contains(report.text, "[build failed]") || strings.Contains(report.text, "[setup failed]"):
		failBuild(t, "你写的测试编译没通过，在练习目录运行 go test ./... 看完整的错误", "测试能通过编译", report.text)
	case !ranTests.MatchString(report.text):
		Fail(t, "练习目录里没有找到测试", "有 _test.go 文件，里面有 func TestXxx(t *testing.T)", tail(report.text, 12))
	}
	if err != nil {
		return false, report.failures(dir)
	}
	return true, ""
}

func tail(text string, count int) string {
	lines := strings.Split(strings.TrimSpace(text), "\n")
	if len(lines) > count {
		lines = lines[len(lines)-count:]
	}
	return strings.Join(lines, "\n")
}

func copyDir(from, to string) error {
	return filepath.WalkDir(from, func(path string, entry fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		relative, err := filepath.Rel(from, path)
		if err != nil {
			return err
		}
		if entry.IsDir() {
			if entry.Name() == ".git" {
				return filepath.SkipDir
			}
			return os.MkdirAll(filepath.Join(to, relative), 0o755)
		}
		if !entry.Type().IsRegular() {
			return nil
		}
		data, err := os.ReadFile(path)
		if err != nil {
			return err
		}
		return os.WriteFile(filepath.Join(to, relative), data, 0o644)
	})
}
