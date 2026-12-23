package notes

import (
	"errors"
	"io/fs"
	"testing"
	"testing/fstest"
)

// 这个文件是你自己的测试：在练习目录里运行 go test 就会执行它，可以随便改、随便加。
// 判题用的是课程目录 tests/ 下的另一份测试，不看这个文件。

func TestParseLimit(t *testing.T) {
	limit, err := ParseLimit("20")
	if err != nil || limit != 20 {
		t.Errorf(`ParseLimit("20") = %d, %v，期望 20, nil`, limit, err)
	}
}

// region test-field
func TestParseLimitReportsField(t *testing.T) {
	_, err := ParseLimit("很多")
	var field *FieldError
	if !errors.As(err, &field) {
		t.Fatalf("返回的是 %T，期望 *FieldError", err)
	}
	if field.Field != "limit" || !errors.Is(err, ErrInvalid) {
		t.Errorf("Field 是 %q，错误是 %v", field.Field, err)
	}
}

// endregion test-field

// region test-get
func TestGetTellsMissingFromBroken(t *testing.T) {
	store := NewFileStore(fstest.MapFS{
		"n1.json":  {Data: []byte(`{"id": "n1", "title": "差旅报销"}`)},
		"bad.json": {Data: []byte(`{"id": "bad", "ti`)},
	})
	if note, err := store.Get("n1"); err != nil || note.Title != "差旅报销" {
		t.Errorf("读 n1 得到 %+v, %v", note, err)
	}
	if _, err := store.Get("n9"); !errors.Is(err, ErrNotFound) || errors.Is(err, fs.ErrNotExist) {
		t.Errorf("读 n9 的错误是 %v，应当只认得出 ErrNotFound", err)
	}
	if _, err := store.Get("bad"); err == nil || errors.Is(err, ErrNotFound) {
		t.Errorf("读 bad 的错误是 %v，它在，只是内容坏了", err)
	}
}

// endregion test-get

// region test-save
// fakeFile 是测试用的假文件：写入和关闭返回什么由测试决定。
type fakeFile struct {
	writeErr, closeErr error
	closed             bool
}

func (f *fakeFile) Write(p []byte) (int, error) { return len(p), f.writeErr }
func (f *fakeFile) Close() error                { f.closed = true; return f.closeErr }

func TestSaveNoteReportsBothErrors(t *testing.T) {
	file := &fakeFile{writeErr: errors.New("网络断了"), closeErr: errors.New("磁盘满了")}
	err := SaveNote(file, Note{ID: "n1"})
	if !errors.Is(err, file.writeErr) || !errors.Is(err, file.closeErr) {
		t.Errorf("错误是 %v，应当两个都在", err)
	}
	if !file.closed {
		t.Error("写入失败之后没有关闭文件")
	}
}

// endregion test-save

// region test-status
func TestStatusFor(t *testing.T) {
	store := NewFileStore(fstest.MapFS{})
	_, missing := store.Get("n9")
	_, invalid := ParseLimit("0")
	if got := StatusFor(missing); got != 404 {
		t.Errorf("笔记不存在时状态码是 %d，期望 404", got)
	}
	if got := StatusFor(errors.Join(errors.New("检查参数"), invalid)); got != 400 {
		t.Errorf("参数不合法时状态码是 %d，期望 400", got)
	}
	if got := StatusFor(errors.New("笔记不存在")); got != 500 {
		t.Errorf("只是文字相同的错误，状态码是 %d，期望 500", got)
	}
}

// endregion test-status

// region test-tool
func TestRunToolSurvivesPanic(t *testing.T) {
	_, err := RunTool("取第一条", func() (string, error) {
		var found []string
		return found[0], nil
	})
	if !errors.Is(err, ErrPanic) {
		t.Errorf("错误是 %v，期望 ErrPanic", err)
	}
}

// endregion test-tool
