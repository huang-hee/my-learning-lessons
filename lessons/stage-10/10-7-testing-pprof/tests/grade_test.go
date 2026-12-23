package redact

import (
	"context"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"runtime"
	"strings"
	"testing"
	"time"

	"mll.local/lessonkit"
)

const gradeLimit = 60 * time.Second

// gradeFiles 返回换进练习副本的两个文件。old 不为空时把 file 里的 old 换成 replacement，得到一份有错的实现。
func gradeFiles(t *testing.T, file, old, replacement string) map[string]string {
	t.Helper()
	dir := t.TempDir()
	files := map[string]string{}
	for _, name := range []string{"redact.go", "handler.go"} {
		data, err := os.ReadFile(filepath.Join("reference", name+".txt"))
		if err != nil {
			t.Fatalf("判题环境缺少参考实现：%v", err)
		}
		text := string(data)
		if name == file {
			if strings.Count(text, old) != 1 {
				t.Fatalf("判题环境的参考实现里应当恰好有一处 %q", old)
			}
			text = strings.Replace(text, old, replacement, 1)
		}
		files[name] = filepath.Join(dir, name)
		if err := os.WriteFile(files[name], []byte(text), 0o644); err != nil {
			t.Fatalf("判题环境不能写临时文件：%v", err)
		}
	}
	return files
}

func gradeCatch(t *testing.T, bug, file, old, replacement string) {
	t.Helper()
	lessonkit.LearnerTestsCatch(t, gradeLimit, bug, gradeFiles(t, file, old, replacement))
}

func TestLearnerTestsPass(t *testing.T) {
	lessonkit.LearnerTestsPass(t, gradeLimit, gradeFiles(t, "", "", ""))
}

func TestCatchesFirstOnly(t *testing.T) {
	gradeCatch(t, "一行里有两个密钥时，只遮住第一个", "redact.go",
		`line = secretPattern.ReplaceAllString(line, "[密钥]")`,
		`if at := secretPattern.FindStringIndex(line); at != nil {
			line = line[:at[0]] + "[密钥]" + line[at[1]:]
		}`)
}

func TestCatchesBoundary(t *testing.T) {
	gradeCatch(t, "sk- 后面要有 9 位才算密钥，刚好 8 位的漏掉了", "redact.go", `{8,}`, `{9,}`)
}

func TestCatchesOverMasking(t *testing.T) {
	gradeCatch(t, "不看前面是不是字母，task-list-overview 变成了 ta[密钥]", "redact.go", "`\\bsk-", "`sk-")
}

func TestCatchesLostNewline(t *testing.T) {
	gradeCatch(t, "文本最后的换行丢了", "redact.go", `strings.Split(text, "\n")`, `strings.Split(strings.TrimSuffix(text, "\n"), "\n")`)
}

func TestCatchesRawSaved(t *testing.T) {
	gradeCatch(t, "存进 Store 的是没脱敏的原文，响应里才是脱敏后的", "handler.go",
		`store.Save(r.Context(), r.PathValue("id"), text)`, `store.Save(r.Context(), r.PathValue("id"), string(body))`)
}

func TestCatchesIgnoredSaveError(t *testing.T) {
	gradeCatch(t, "Save 返回了错误，接口只记日志，照样返回 201", "handler.go",
		"http.Error(w, \"保存失败，请稍后重试\", http.StatusInternalServerError)\n\t\t\treturn", "")
}

// gradeProbe 每次被调用就往文件里追加一个字节，用来数基准测试调用了几次。
const gradeProbe = `package redact

import (
	"os"
	"strings"
)

func Redact(text string) string {
	f, err := os.OpenFile(os.Getenv("REDACT_PROBE"), os.O_APPEND|os.O_CREATE|os.O_WRONLY, 0o644)
	if err != nil {
		panic(err)
	}
	defer f.Close()
	if _, err := f.WriteString("."); err != nil {
		panic(err)
	}
	return strings.Clone(text)
}
`

var gradeBenchLine = regexp.MustCompile(`(?m)^BenchmarkRedact\S*\s`)

// gradeBenchCalls 用固定的 b.N 运行学习者的 BenchmarkRedact，返回 Redact 一共被调用几次。
func gradeBenchCalls(t *testing.T, dir string, n int) int {
	t.Helper()
	probe := filepath.Join(t.TempDir(), "calls")
	ctx, cancel := context.WithTimeout(context.Background(), gradeLimit)
	defer cancel()
	cmd := exec.CommandContext(ctx, "go", "test", "-run", "^$", "-bench", "^BenchmarkRedact$", "-benchtime", fmt.Sprintf("%dx", n), ".")
	cmd.Dir = dir
	cmd.Env = append(os.Environ(), "GOWORK=off", "REDACT_PROBE="+probe)
	cmd.WaitDelay = time.Second
	out, err := cmd.CombinedOutput()
	output := strings.TrimSpace(string(out))
	switch {
	case ctx.Err() != nil:
		lessonkit.Fail(t, "BenchmarkRedact 没有在限时内跑完", "循环 b.N 次就结束", output)
	case err != nil:
		lessonkit.Fail(t, "运行 go test -bench 失败", "基准测试能编译、能跑完", output)
	case !gradeBenchLine.Match(out):
		lessonkit.Fail(t, "没有找到 BenchmarkRedact", "redact_test.go 里有 func BenchmarkRedact(b *testing.B)", "go test -bench 没有跑出它的结果")
	}
	data, err := os.ReadFile(probe)
	if err != nil {
		return 0
	}
	return len(data)
}

func TestBenchmarkFollowsN(t *testing.T) {
	dir := t.TempDir()
	if err := os.CopyFS(dir, os.DirFS(os.Getenv("LESSON_TARGET"))); err != nil {
		t.Fatalf("判题环境不能复制练习目录：%v", err)
	}
	if err := os.WriteFile(filepath.Join(dir, "redact.go"), []byte(gradeProbe), 0o644); err != nil {
		t.Fatalf("判题环境不能写临时文件：%v", err)
	}
	few, many := gradeBenchCalls(t, dir, 20), gradeBenchCalls(t, dir, 70)
	if grown := many - few; grown < 50 || grown%50 != 0 {
		lessonkit.Fail(t, "b.N 变大时，Redact 的调用次数没有跟着变",
			"b.N 从 20 变成 70，Redact 多调用 50 次（或 50 的整数倍）",
			fmt.Sprintf("b.N 是 20 时一共调用 %d 次，是 70 时一共调用 %d 次", few, many))
	}
}

func TestRedactStillCorrect(t *testing.T) {
	cases := []struct{ note, text, want string }{
		{"没有敏感内容时应当原样返回", "命中 12 条\n耗时 38ms", "命中 12 条\n耗时 38ms"},
		{"空字符串应当原样返回", "", ""},
		{"密钥要整段换成 [密钥]", "旧 sk-aaaaaaaa1，新 sk-bbb_bbb-b2", "旧 [密钥]，新 [密钥]"},
		{"sk- 后面 8 位算密钥，7 位不算", "sk-12345678 sk-1234567", "[密钥] sk-1234567"},
		{"单词里面的 sk- 不是密钥", "open task-list-overview", "open task-list-overview"},
		{"手机号要遮住中间四位，12 位的数字不是手机号", "13812345678 138123456789", "138****5678 138123456789"},
		{"多行文本的换行要原样保留", "\na sk-12345678\n\nb 13812345678\n", "\na [密钥]\n\nb 138****5678\n"},
	}
	for _, c := range cases {
		lessonkit.Equal(t, c.note, c.want, Redact(c.text))
	}
}

// gradeAllocated 返回 run 执行期间分配的字节数和次数，取三次里最小的一次。
func gradeAllocated(line string, lines int) (bytes, count uint64) {
	for i := range 3 {
		// 每次、每行的内容都不一样，把结果按原文存起来的写法省不下分配
		var text strings.Builder
		for n := range lines {
			fmt.Fprintf(&text, "%d-%d-%d %s", lines, i, n, line)
		}
		input := text.String()
		var before, after runtime.MemStats
		runtime.ReadMemStats(&before)
		Redact(input)
		runtime.ReadMemStats(&after)
		b, c := after.TotalAlloc-before.TotalAlloc, after.Mallocs-before.Mallocs
		if i == 0 || b < bytes {
			bytes = b
		}
		if i == 0 || c < count {
			count = c
		}
	}
	return bytes, count
}

// gradeNeedsWork 确认 Redact 真的做了事，免得什么都不做的写法也能满足「分配得少」。
func gradeNeedsWork(t *testing.T) {
	t.Helper()
	lessonkit.Equal(t, "Redact 要先得到正确的结果，再谈快慢", "a [密钥]\n", Redact("a sk-12345678\n"))
}

func TestRedactReusesPatterns(t *testing.T) {
	gradeNeedsWork(t)
	for _, c := range []struct {
		note, line string
		limit      float64
	}{
		{"没有敏感内容的行", "2025-11-11 10:00:00 INFO tool=search 命中 12 条\n", 20},
		{"有手机号和密钥的行", "2025-11-11 10:00:00 INFO 手机 13812345678 key=sk-abcdefgh12345678\n", 40},
	} {
		_, short := gradeAllocated(c.line, 100)
		_, long := gradeAllocated(c.line, 1100)
		if perLine := (float64(long) - float64(short)) / 1000; perLine > c.limit {
			lessonkit.Fail(t, "处理"+c.note+"时，每行仍然分配很多次内存，多半是每行都在编译正则表达式",
				fmt.Sprintf("正则表达式只编译一次，每多一行最多多分配 %.0f 次", c.limit), fmt.Sprintf("每多一行，多分配 %.0f 次", perLine))
		}
	}
}

func TestRedactAllocatesLinearly(t *testing.T) {
	gradeNeedsWork(t)
	line := strings.Repeat("INFO 命中 12 条，", 10) + "\n"
	short, _ := gradeAllocated(line, 500)
	long, _ := gradeAllocated(line, 2000)
	if ratio := float64(long) / float64(short); ratio > 8 {
		lessonkit.Fail(t, "文本变长时，分配的内存涨得比文本快得多，多半是每拼一行都把前面的内容重新复制一遍",
			"500 行变成 2000 行，分配的内存是原来的 8 倍以内", fmt.Sprintf("从 %d KB 变成 %d KB，是原来的 %.1f 倍", short>>10, long>>10, ratio))
	}
}
