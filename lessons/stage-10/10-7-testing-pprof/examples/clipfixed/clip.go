package clipfixed

// region clip

// Clip 把标题截到最多 limit 个字，截断过的在末尾加 …。
func Clip(title string, limit int) string {
	runes := []rune(title)
	if len(runes) <= limit {
		return title
	}
	return string(runes[:limit]) + "…"
}

// endregion clip
