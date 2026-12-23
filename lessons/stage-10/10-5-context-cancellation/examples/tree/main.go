// tree 展示取消只向下传。
package main

import (
	"context"
	"fmt"
	"time"
)

func main() {
	// region tree
	request, cancelRequest := context.WithTimeout(context.Background(), time.Minute)
	defer cancelRequest()
	search, cancelSearch := context.WithCancel(request)
	defer cancelSearch()
	notes, cancelNotes := context.WithCancel(search)
	defer cancelNotes()
	model, cancelModel := context.WithCancel(request)
	defer cancelModel()

	show := func(title string) {
		fmt.Println(title)
		fmt.Println("  request：", request.Err())
		fmt.Println("  ├─ search：", search.Err())
		fmt.Println("  │  └─ notes：", notes.Err())
		fmt.Println("  └─ model：", model.Err())
	}

	show("① 刚建好")
	cancelSearch()
	show("② 取消 search")
	cancelRequest()
	show("③ 取消 request")
	// endregion tree

	// region done
	select {
	case <-notes.Done():
		fmt.Println("Done 已经关闭，每次接收都立刻返回")
	default:
		fmt.Println("还没有取消")
	}
	// endregion done
}
