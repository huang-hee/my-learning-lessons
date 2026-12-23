// encoding/json 对不合预期的输入有多宽容。
package main

import (
	"encoding/json"
	"fmt"
	"strings"
)

// region request
type searchRequest struct {
	Query string `json:"query"`
	Limit int    `json:"limit"`
}

func decode(text string) {
	var req searchRequest
	err := json.NewDecoder(strings.NewReader(text)).Decode(&req)
	fmt.Printf("%-34s → %+v，错误：%v\n", text, req, err)
}

// endregion request

// region pointer
type optionalRequest struct {
	Query string `json:"query"`
	Limit *int   `json:"limit"` // nil 表示没有传
}

func limitOf(text string) string {
	var req optionalRequest
	if err := json.Unmarshal([]byte(text), &req); err != nil {
		return err.Error()
	}
	if req.Limit == nil {
		return "没有传"
	}
	return fmt.Sprint(*req.Limit)
}

// endregion pointer

func main() {
	fmt.Println("① 默认的解码")
	decode(`{"query":"报销","limit":5}`)
	decode(`{"query":"报销","limt":5}`)
	decode(`{"QUERY":"报销"}`)
	decode(`{"query":"报销"}`)
	decode(`{"query":"报销"} 后面还有`)
	decode(`{"query":7}`)

	fmt.Println("② 用指针区分「没有传」和 0")
	for _, text := range []string{`{"query":"报销"}`, `{"query":"报销","limit":0}`} {
		fmt.Printf("%-28s → %s\n", text, limitOf(text))
	}

	fmt.Println("③ 编码")
	// region encode
	var none []string
	type user struct {
		Name     string `json:"name"`
		password string
	}
	body, _ := json.Marshal(map[string]any{
		"none":  none,
		"empty": []string{},
		"user":  user{Name: "小林", password: "secret"},
	})
	fmt.Println(string(body))
	// endregion encode
}
