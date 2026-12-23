package main

import (
	"encoding/json"
	"fmt"
)

// region type
// Note 是一条笔记，反引号里是字段标签，encoding/json 按它决定 JSON 里的名字。
type Note struct {
	ID    string   `json:"id"`
	Title string   `json:"title"`
	Tags  []string `json:"tags,omitempty"`
}

// endregion type

func main() {
	fmt.Println("① 创建和输出")
	create()
	fmt.Println("② 赋值就是复制")
	copied()
	fmt.Println("③ 只复制一层")
	shallow()
}

// region create
func create() {
	a := Note{ID: "n1", Title: "差旅报销", Tags: []string{"制度"}}
	b := Note{ID: "n2"} // 没写的字段是零值
	p := &Note{ID: "n3"}

	fmt.Printf("%+v\n%+v\n%s\n", a, b, p.ID)

	data, err := json.Marshal([]Note{a, b})
	if err != nil {
		fmt.Println("转成 JSON 失败：", err)
		return
	}
	fmt.Println(string(data))
}

// endregion create

// region copied
func copied() {
	a := Note{ID: "n1", Title: "差旅报销"}
	b := a
	b.Title = "请假流程"
	fmt.Println("a.Title =", a.Title, "b.Title =", b.Title)
}

// endregion copied

// region shallow
func shallow() {
	a := Note{ID: "n1", Tags: []string{"制度"}}
	b := a
	b.Tags[0] = "财务"
	fmt.Println("a.Tags =", a.Tags, "b.Tags =", b.Tags)
}

// endregion shallow
