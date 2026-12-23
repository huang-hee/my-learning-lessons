package notes

import (
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"strings"
	"testing"
	"testing/fstest"

	"mll.local/lessonkit"
)

// gradeContains 检查错误消息里有 want。
func gradeContains(t *testing.T, note string, err error, want ...string) {
	t.Helper()
	lessonkit.WantError(t, note, err)
	for _, part := range want {
		if !strings.Contains(err.Error(), part) {
			lessonkit.Fail(t, note, fmt.Sprintf("消息里有「%s」", part), "消息是："+err.Error())
		}
	}
}

func TestParseLimitValues(t *testing.T) {
	for raw, want := range map[string]int{"1": 1, "20": 20, "100": 100} {
		limit, err := ParseLimit(raw)
		lessonkit.NoError(t, fmt.Sprintf("ParseLimit(%q) 不应当出错", raw), err)
		lessonkit.Equal(t, fmt.Sprintf("ParseLimit(%q) 的结果不对", raw), want, limit)
	}
	for _, raw := range []string{"", "很多", "12.5", "0", "-3", "101", "99999999999999999999"} {
		_, err := ParseLimit(raw)
		lessonkit.ErrorIs(t, fmt.Sprintf("ParseLimit(%q) 应当返回 ErrInvalid", raw), err, ErrInvalid)
	}
}

func TestParseLimitFieldError(t *testing.T) {
	for _, raw := range []string{"很多", "101"} {
		_, err := ParseLimit(raw)
		call := fmt.Sprintf("ParseLimit(%q)", raw)
		field := lessonkit.ErrorAs[*FieldError](t, call+" 的错误应当能取出 *FieldError", err)
		lessonkit.Equal(t, call+" 的 FieldError 里字段名不对", "limit", field.Field)
		gradeContains(t, call+" 的错误消息要让人看懂是哪个参数、写了什么", err, "limit", raw)
	}
	custom := &FieldError{Field: "title", Err: errors.New("太长了")}
	gradeContains(t, `FieldError{Field: "title", Err: 太长了} 的消息不完整`, custom, "title", "太长了")
}

func TestGetNotFound(t *testing.T) {
	store := NewFileStore(fstest.MapFS{
		"n1.json": {Data: []byte(`{"id":"n1","title":"差旅报销"}`)},
		"n2.json": {Data: []byte(`{"id":"n2","title":"请假流程"}`)},
	})
	for _, want := range []Note{{ID: "n1", Title: "差旅报销"}, {ID: "n2", Title: "请假流程"}} {
		note, err := store.Get(want.ID)
		lessonkit.NoError(t, fmt.Sprintf("读取存在的笔记 %q 不应当出错", want.ID), err)
		lessonkit.Equal(t, fmt.Sprintf("读到的笔记 %q 不对", want.ID), want, note)
	}
	_, err := store.Get("n9")
	lessonkit.ErrorIs(t, `没有 n9.json，Get("n9") 应当返回 ErrNotFound`, err, ErrNotFound)
	gradeContains(t, `Get("n9") 的错误消息应当写明是哪条笔记`, err, "n9")
	if errors.Is(err, fs.ErrNotExist) {
		lessonkit.Fail(t, "Get 把文件系统的错误也交了出去，调用方会依赖它，以后换成数据库就坏了",
			"errors.Is(err, fs.ErrNotExist) 是 false", "是 true，错误链里还留着 fs.ErrNotExist")
	}
}

// gradeBrokenFS 打开任何文件都返回 err。
type gradeBrokenFS struct{ err error }

func (f gradeBrokenFS) Open(name string) (fs.File, error) {
	return nil, &fs.PathError{Op: "open", Path: name, Err: f.err}
}

func TestGetOtherFailures(t *testing.T) {
	_, denied := NewFileStore(gradeBrokenFS{fs.ErrPermission}).Get("n1")
	_, offline := NewFileStore(gradeBrokenFS{errors.New("磁盘没有响应")}).Get("n1")
	_, broken := NewFileStore(fstest.MapFS{"n1.json": {Data: []byte(`{"id":"n1","ti`)}}).Get("n1")
	for _, c := range []struct {
		name, cause string
		err         error
	}{
		{"没有权限读文件时", "permission denied", denied},
		{"磁盘没有响应时", "磁盘没有响应", offline},
		{"文件内容只有半截时", "unexpected end of JSON input", broken},
	} {
		lessonkit.WantError(t, c.name+"，Get 应当返回错误", c.err)
		if errors.Is(c.err, ErrNotFound) {
			lessonkit.Fail(t, c.name+"，Get 说成了笔记不存在", "不是 ErrNotFound", "errors.Is(err, ErrNotFound) 是 true："+c.err.Error())
		}
		gradeContains(t, c.name+"，错误消息里要留着底层原因，否则没法排查", c.err, c.cause)
	}
}

// gradeFile 记下写入的内容和关闭的次数。
type gradeFile struct {
	data               []byte
	writeErr, closeErr error
	closed             int
}

func (f *gradeFile) Write(p []byte) (int, error) {
	if f.closed > 0 {
		return 0, errors.New("文件已经关闭，不能再写")
	}
	if f.writeErr != nil {
		return 0, f.writeErr
	}
	f.data = append(f.data, p...)
	return len(p), nil
}

func (f *gradeFile) Close() error {
	f.closed++
	if f.closed > 1 {
		return fs.ErrClosed
	}
	return f.closeErr
}

func gradeClosed(t *testing.T, note string, f *gradeFile) {
	t.Helper()
	if f.closed == 0 {
		lessonkit.Fail(t, note, "调用过 file.Close()", "一次都没有调用")
	}
}

func TestSaveNoteCloses(t *testing.T) {
	want := Note{ID: "n1", Title: "差旅报销"}
	file := &gradeFile{}
	lessonkit.NoError(t, "写入和关闭都正常时，SaveNote 不应当出错", SaveNote(file, want))
	var got Note
	lessonkit.NoError(t, "SaveNote 写进文件的应当是一份 JSON", json.Unmarshal(file.data, &got))
	lessonkit.Equal(t, "从文件里读回来的笔记不对", want, got)
	gradeClosed(t, "SaveNote 写完之后没有关闭文件", file)

	broken := &gradeFile{writeErr: errors.New("写到一半断开了")}
	lessonkit.ErrorIs(t, "写入失败时，SaveNote 应当返回写入的错误", SaveNote(broken, want), broken.writeErr)
	gradeClosed(t, "写入失败时，SaveNote 没有关闭文件就返回了", broken)
}

func TestSaveNoteCloseError(t *testing.T) {
	full := &gradeFile{closeErr: errors.New("磁盘空间不足")}
	lessonkit.ErrorIs(t, "写入正常、关闭失败时，数据没有真正存下来，SaveNote 应当返回关闭的错误", SaveNote(full, Note{ID: "n1"}), full.closeErr)

	both := &gradeFile{writeErr: errors.New("写到一半断开了"), closeErr: errors.New("磁盘空间不足")}
	err := SaveNote(both, Note{ID: "n1"})
	lessonkit.ErrorIs(t, "写入和关闭都失败时，写入的错误不见了", err, both.writeErr)
	lessonkit.ErrorIs(t, "写入和关闭都失败时，关闭的错误不见了", err, both.closeErr)
}

// gradeLayer 是判题自己的错误类型，用来确认 StatusFor 会沿着错误链往里找。
type gradeLayer struct{ inner []error }

func (e gradeLayer) Error() string   { return "同步失败" }
func (e gradeLayer) Unwrap() []error { return e.inner }

func TestStatusFor(t *testing.T) {
	field := &FieldError{Field: "limit", Err: fmt.Errorf("%w：太大", ErrInvalid)}
	missing := fmt.Errorf("读取：%w", ErrNotFound)
	other := errors.New("磁盘没有响应")
	for _, c := range []struct {
		name string
		err  error
		want int
	}{
		{"没有错误", nil, 200},
		{"参数错误", field, 400},
		{"笔记不存在", ErrNotFound, 404},
		{"其他错误", other, 500},
		{"参数错误外面又包了两层", fmt.Errorf("检查：%w", fmt.Errorf("请求：%w", field)), 400},
		{"笔记不存在外面又包了两层", fmt.Errorf("加载：%w", missing), 404},
		{"参数错误和别的错误合在一起", errors.Join(other, field), 400},
		{"笔记不存在装在别的错误类型里", gradeLayer{[]error{other, missing}}, 404},
		{"文字和 ErrNotFound 一样、但不是它", errors.New(ErrNotFound.Error()), 500},
	} {
		lessonkit.Equal(t, c.name+"时，StatusFor 的状态码不对", c.want, StatusFor(c.err))
	}
}

func TestRunToolPassesThrough(t *testing.T) {
	result, err := RunTool("搜索", func() (string, error) { return "找到 3 条", nil })
	lessonkit.NoError(t, "工具正常返回时，RunTool 不应当出错", err)
	lessonkit.Equal(t, "RunTool 返回的结果和工具返回的不一样", "找到 3 条", result)

	failed := errors.New("接口返回 503")
	result, err = RunTool("搜索", func() (string, error) { return "只有一半", failed })
	lessonkit.ErrorIs(t, "工具返回错误时，RunTool 应当把它交给调用方", err, failed)
	lessonkit.Equal(t, "工具同时返回了部分结果，RunTool 应当一起交给调用方", "只有一半", result)
	if errors.Is(err, ErrPanic) {
		lessonkit.Fail(t, "工具只是返回了错误，没有 panic", "不是 ErrPanic", "errors.Is(err, ErrPanic) 是 true")
	}
}

func TestRunToolRecovers(t *testing.T) {
	_, err := RunTool("搜索", func() (string, error) { panic("索引没有加载") })
	lessonkit.ErrorIs(t, "工具 panic 时，RunTool 应当返回 ErrPanic", err, ErrPanic)
	gradeContains(t, "RunTool 的错误消息里看不出工具为什么 panic", err, "索引没有加载")

	var found []string
	_, err = RunTool("取第一条", func() (string, error) { return found[0], nil })
	lessonkit.ErrorIs(t, "工具下标越界时，RunTool 应当返回 ErrPanic", err, ErrPanic)
	gradeContains(t, "RunTool 的错误消息里看不出工具为什么 panic", err, "index out of range")
}
