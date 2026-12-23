package notes

import (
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

// Get 读取一条笔记。没有这条笔记时返回 ErrNotFound，其他故障返回别的错误。
func (s *FileStore) Get(id string) (Note, error) {
	// TODO 第 2 步
	return Note{}, nil
}

// SaveNote 把笔记写进 file，然后关闭它。写入和关闭只要有一个失败，就返回错误。
func SaveNote(file io.WriteCloser, note Note) (err error) {
	// TODO 第 2 步
	return nil
}
