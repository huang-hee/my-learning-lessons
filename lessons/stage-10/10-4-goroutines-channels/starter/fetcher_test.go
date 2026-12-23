package fetcher

import (
	"slices"
	"testing"
)

// 这个文件是你自己的测试：在练习目录里运行 go test 就会执行它，可以随便改、随便加。
// 判题用的是课程目录 tests/ 下的另一份测试，不看这个文件。

func TestFetchAllKeepsOrder(t *testing.T) {
	fetch := func(url string) (string, error) { return "内容 " + url, nil }
	pages, err := FetchAll([]string{"/a", "/b"}, 2, fetch, nil)
	want := []Page{{URL: "/a", Body: "内容 /a"}, {URL: "/b", Body: "内容 /b"}}
	if err != nil || !slices.Equal(pages, want) {
		t.Errorf("得到 %+v, %v，期望 %+v", pages, err, want)
	}
}
