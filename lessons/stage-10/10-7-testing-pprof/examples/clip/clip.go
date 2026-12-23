package clip

// region clip

// Clip 把标题截到最多 limit 个字，截断过的在末尾加 …。
func Clip(title string, limit int) string {
	if len(title) <= limit {
		return title
	}
	return title[:limit] + "…"
}

// endregion clip
