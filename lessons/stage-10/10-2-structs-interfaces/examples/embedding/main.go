package main

import "fmt"

// region base
type Logger struct{ Prefix string }

func (l Logger) Info(text string) { fmt.Println(l.Prefix, text) }

func (l Logger) Start() { l.Info("启动") }

// endregion base

// region embed
// Named 用具名字段：外面要用，得自己写转发，或者写 n.Log.Info。
type Named struct {
	Log Logger
}

// Worker 嵌入 Logger：只写类型名，不写字段名。
type Worker struct {
	Logger
	ID int
}

// Info 和 Logger 的方法同名，外层的优先。
func (w Worker) Info(text string) {
	w.Logger.Info(fmt.Sprintf("worker %d：%s", w.ID, text))
}

// endregion embed

// region use
func main() {
	n := Named{Log: Logger{Prefix: "[具名]"}}
	n.Log.Info("开始")

	w := Worker{Logger: Logger{Prefix: "[嵌入]"}, ID: 7}
	fmt.Println("字段也被提升：", w.Prefix)
	w.Info("开始") // Worker 自己的 Info
	w.Start()    // 提升上来的方法，等于 w.Logger.Start()
}

// endregion use
