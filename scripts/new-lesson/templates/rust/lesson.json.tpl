{
  "id": "{{id}}",
  "title": "{{title}}",
  "language": "rust",
  "prerequisites": [],
  "difficulty": 1,
  "toolchain": ["rust", "node"],
  "demo": {
    "command": ["cargo", "run", "--locked", "--quiet"],
    "cwd": "{target}",
    "port": null,
    "needsMockLlm": false
  },
  "test": {
    "command": [
      "node",
      "{lesson}/../../../packages/lesson-cli/src/cargo.ts",
      "{target}",
      "{tests}",
      "{report}"
    ],
    "reporter": "cargo"
  }
}
