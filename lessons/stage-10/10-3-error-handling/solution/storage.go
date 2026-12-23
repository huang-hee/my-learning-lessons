package notes

import (
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
)

// FileStore 从一个目录里读笔记，每条笔记是一个「ID.json」文件。
type FileStore struct {
	files fs.FS
}

// NewFileStore 创建 FileStore。真实的目录用 os.DirFS("路径") 传进来。
func NewFileStore(files fs.FS) *FileStore {
	return &FileStore{files: files}
}

// region get
// Get 读取一条笔记。没有这条笔记时返回 ErrNotFound，其他故障返回别的错误。
func (s *FileStore) Get(id string) (Note, error) {
	data, err := fs.ReadFile(s.files, id+".json")
	if errors.Is(err, fs.ErrNotExist) {
		return Note{}, fmt.Errorf("读取笔记 %q：%w", id, ErrNotFound)
	}
	if err != nil {
		return Note{}, fmt.Errorf("读取笔记 %q：%v", id, err)
	}

	var note Note
	if err := json.Unmarshal(data, &note); err != nil {
		return Note{}, fmt.Errorf("笔记 %q 的内容坏了：%v", id, err)
	}
	return note, nil
}

// endregion get

// region save
// SaveNote 把笔记写进 file，然后关闭它。写入和关闭只要有一个失败，就返回错误。
func SaveNote(file io.WriteCloser, note Note) (err error) {
	defer func() {
		if closeErr := file.Close(); closeErr != nil {
			err = errors.Join(err, fmt.Errorf("关闭笔记 %q：%w", note.ID, closeErr))
		}
	}()

	if writeErr := json.NewEncoder(file).Encode(note); writeErr != nil {
		return fmt.Errorf("写入笔记 %q：%w", note.ID, writeErr)
	}
	return nil
}

// endregion save
