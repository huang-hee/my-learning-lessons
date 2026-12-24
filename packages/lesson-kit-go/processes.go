package lessonkit

import (
	"bytes"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"runtime"
	"strconv"
	"sync"
	"time"
)

// commands 是正在运行的外部命令。启动、登记和注销都要拿到锁，见 killCommands。
var commands = struct {
	sync.Mutex
	running map[*os.Process]bool
}{running: map[*os.Process]bool{}}

// RunCommand 运行 cmd，返回它写到标准输出和标准错误的全部内容。cmd 用 exec.CommandContext 创建，
// 到时结束整棵进程树：go test 会另外启动编译好的测试程序，只结束 go 命令时，卡住的测试程序会一直留在电脑上。
func RunCommand(cmd *exec.Cmd) ([]byte, error) {
	var output bytes.Buffer
	cmd.Stdout, cmd.Stderr = &output, &output
	cmd.Cancel = func() error { return killTrees(cmd.Process) }
	cmd.WaitDelay = time.Second
	commands.Lock()
	err := cmd.Start()
	if err == nil {
		commands.running[cmd.Process] = true
	}
	commands.Unlock()
	if err != nil {
		return nil, err
	}
	err = cmd.Wait()
	commands.Lock()
	delete(commands.running, cmd.Process)
	commands.Unlock()
	return output.Bytes(), err
}

// killCommands 结束全部正在运行的外部命令，只在马上要退出进程时调用。
// 拿到锁以后不再放开：命令被结束后，RunCommand 停在等锁的地方，不会返回。它要是返回了，
// 用例会接着往下走，可能在其他命令结束之前就让整个进程退出，剩下的命令就没人管了。
func killCommands() {
	commands.Lock()
	var roots []*os.Process
	for process := range commands.running {
		roots = append(roots, process)
	}
	if len(roots) > 0 {
		_ = killTrees(roots...)
	}
}

// killTrees 立即结束 roots 和它们启动的全部进程。
// 不让它们自成一个进程组：判题命令超时或被 Ctrl+C 时按组结束，另成一组的它找不到。
func killTrees(roots ...*os.Process) (err error) {
	if runtime.GOOS == "windows" {
		for _, root := range roots {
			// /T 结束整棵进程树。要在 root 退出之前调用，退出后就找不到它启动的进程了
			_ = exec.Command("taskkill", "/pid", strconv.Itoa(root.Pid), "/T", "/F").Run()
			err = errors.Join(err, root.Kill())
		}
		return err
	}
	// 先找出后代：root 结束后，它启动的进程会换父进程。列不出本机的进程时，只能结束 roots
	tree := descendants(roots)
	// 先结束 roots，免得它们接着启动别的测试程序
	for _, root := range roots {
		err = errors.Join(err, root.Kill())
	}
	for _, pid := range tree {
		if process, err := os.FindProcess(pid); err == nil {
			_ = process.Kill()
		}
	}
	return err
}

// descendants 找出 roots 启动的全部进程，不包括它们自己。
func descendants(roots []*os.Process) []int {
	children := map[int][]int{}
	for _, process := range processes() {
		children[process.parent] = append(children[process.parent], process.pid)
	}
	var tree []int
	for _, root := range roots {
		tree = append(tree, children[root.Pid]...)
	}
	for i := 0; i < len(tree); i++ {
		tree = append(tree, children[tree[i]]...)
	}
	return tree
}

type processInfo struct{ pid, parent int }

var parentLine = regexp.MustCompile(`(?m)^PPid:\s*(\d+)`)

// processes 列出 macOS、Linux 上的全部进程。Linux 上读 /proc：精简的系统里不一定有 ps。
func processes() []processInfo {
	var all []processInfo
	if runtime.GOOS == "linux" {
		files, _ := filepath.Glob("/proc/[0-9]*/status")
		for _, file := range files {
			// 读的时候进程可能刚好退出
			status, _ := os.ReadFile(file)
			pid, _ := strconv.Atoi(filepath.Base(filepath.Dir(file)))
			if match := parentLine.FindSubmatch(status); match != nil {
				parent, _ := strconv.Atoi(string(match[1]))
				all = append(all, processInfo{pid, parent})
			}
		}
		return all
	}
	output, _ := exec.Command("ps", "-axo", "pid=,ppid=").Output()
	for _, line := range bytes.Split(output, []byte("\n")) {
		var process processInfo
		if _, err := fmt.Sscan(string(line), &process.pid, &process.parent); err == nil {
			all = append(all, process)
		}
	}
	return all
}
