{
  "id": "{{id}}",
  "title": "{{title}}",
  "language": "go",
  "prerequisites": [],
  "difficulty": 1,
  "toolchain": ["go"],
  "demo": {
    "command": ["go", "run", "."],
    "cwd": "{target}",
    "port": null,
    "needsMockLlm": false
  },
  "test": {
    "command": [
      "node",
      "{lesson}/../../../packages/lesson-cli/src/go.ts",
      "{target}",
      "{tests}",
      "{report}"
    ],
    "reporter": "go",
    "timeoutMs": 60000
  }
}
