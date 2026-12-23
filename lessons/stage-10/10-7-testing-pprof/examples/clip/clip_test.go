package clip

import "testing"

// region table
func TestClip(t *testing.T) {
	tests := []struct {
		name  string
		title string
		limit int
		want  string
	}{
		{"比上限短", "报销", 5, "报销"},
		{"正好等于上限", "hello", 5, "hello"},
		{"比上限长", "hello world", 5, "hello…"},
		{"中文按字数算", "差旅报销标准", 4, "差旅报销…"},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			got := Clip(tt.title, tt.limit)
			if got != tt.want {
				t.Errorf("Clip(%q, %d) = %q，期望 %q", tt.title, tt.limit, got, tt.want)
			}
		})
	}
}

// endregion table
