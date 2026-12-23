package lessonkit

import (
	"encoding/json"
	"fmt"
	"path/filepath"
	"regexp"
	"strings"
)

// 读懂 go test -json 的输出：学习者自己写的测试里，哪几条没有通过、为什么。

type testRun struct {
	pkg, name string
	// pass、fail、skip；没有跑完时为空
	result string
	output strings.Builder
}

type testReport struct {
	// 拼回 go test -v 的样子
	text  string
	tests []*testRun
}

func readTestReport(out []byte) testReport {
	var text strings.Builder
	var tests []*testRun
	found := map[[2]string]*testRun{}
	for _, line := range strings.SplitAfter(string(out), "\n") {
		var event struct{ Action, Package, Test, Output string }
		// go 命令自己的报错、Go 1.23 及更早版本的编译错误不是 JSON
		if !strings.HasPrefix(line, "{") || json.Unmarshal([]byte(line), &event) != nil {
			text.WriteString(line)
			continue
		}
		text.WriteString(event.Output)
		if event.Test == "" {
			continue
		}
		key := [2]string{event.Package, event.Test}
		run := found[key]
		if run == nil {
			run = &testRun{pkg: event.Package, name: event.Test}
			found[key] = run
			tests = append(tests, run)
		}
		switch event.Action {
		case "output":
			run.output.WriteString(event.Output)
		case "pass", "fail", "skip":
			run.result = event.Action
		}
	}
	return testReport{text.String(), tests}
}

const (
	// 完整写出原因的测试最多几条，其余只列名字
	maxFailedTests = 5
	// 每条测试最多写几行
	maxTestLines = 8
)

// failures 逐条写出没有通过的测试；看不出是哪一条时（如 TestMain 里就出错了）写输出的末尾。
// dir 是运行测试的临时目录，不写给学习者看。
func (r testReport) failures(dir string) string {
	var failed []*testRun
	packages := map[string]bool{}
	for _, run := range r.tests {
		// 子测试不通过，外层也跟着不通过，外层自己没有内容时不用再说
		if run.result != "fail" || (len(run.details(dir)) == 0 && r.has(run, "fail")) {
			continue
		}
		failed = append(failed, run)
		packages[run.pkg] = true
	}
	if len(failed) == 0 {
		return tail(r.text, 12)
	}
	name := func(run *testRun) string {
		if len(packages) > 1 {
			return run.name + "（" + run.pkg + "）"
		}
		return run.name
	}
	var lines, rest []string
	for index, run := range failed {
		if index >= maxFailedTests {
			rest = append(rest, name(run))
			continue
		}
		details := run.details(dir)
		if len(details) == 0 {
			details = []string{"没有写原因：用 t.Errorf 写出期望和实际"}
		}
		if hidden := len(details) - maxTestLines; hidden > 0 {
			details = append(details[:maxTestLines:maxTestLines], fmt.Sprintf("……还有 %d 行", hidden))
		}
		lines = append(lines, name(run)+" 没有通过：")
		for _, detail := range details {
			lines = append(lines, "  "+detail)
		}
	}
	if len(rest) > 0 {
		lines = append(lines, fmt.Sprintf("还有 %d 条没有通过：%s", len(rest), strings.Join(rest, "、")))
	}
	return strings.Join(lines, "\n")
}

// unfinished 列出没有跑完的测试；没有时写输出的末尾。
func (r testReport) unfinished() string {
	var names []string
	for _, run := range r.tests {
		if run.result == "" && !r.has(run, "") {
			names = append(names, run.name)
		}
	}
	if len(names) == 0 {
		return tail(r.text, 12)
	}
	return "没有跑完的测试：" + strings.Join(names, "、")
}

// has 判断 parent 有没有结果是 result 的子测试。
func (r testReport) has(parent *testRun, result string) bool {
	for _, run := range r.tests {
		if run.pkg == parent.pkg && run.result == result && strings.HasPrefix(run.name, parent.name+"/") {
			return true
		}
	}
	return false
}

var (
	// go test 自己加的行，如 === RUN、--- FAIL
	frameLine = regexp.MustCompile(`^\s*(?:=== |--- (?:FAIL|PASS|SKIP): )`)
	stackLine = regexp.MustCompile(`^\t(.+\.go:\d+)(?: \+0x[0-9a-f]+)?$`)
)

// details 是测试自己的输出。panic 的调用栈只留学习者的文件。
func (run *testRun) details(dir string) []string {
	real, err := filepath.EvalSymlinks(dir)
	if err != nil {
		real = dir
	}
	var lines []string
	panicking := false
	for _, line := range strings.Split(run.output.String(), "\n") {
		line = strings.TrimRight(line, " \r")
		if strings.HasPrefix(line, "panic: ") {
			panicking = true
			line, _, _ = strings.Cut(line, " [recovered")
			lines = append(lines, line)
			continue
		}
		if panicking {
			if match := stackLine.FindStringSubmatch(line); match != nil {
				for _, root := range []string{real, dir} {
					if file, ok := strings.CutPrefix(match[1], root+string(filepath.Separator)); ok {
						lines = append(lines, filepath.ToSlash(file))
						break
					}
				}
			}
			continue
		}
		if strings.TrimSpace(line) != "" && !frameLine.MatchString(line) {
			// t.Errorf 的输出缩进 4 格，后面的行再缩进 4 格
			lines = append(lines, strings.TrimPrefix(line, "    "))
		}
	}
	return lines
}
