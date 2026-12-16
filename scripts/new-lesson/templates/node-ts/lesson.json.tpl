{
  "id": "{{id}}",
  "title": "{{title}}",
  "language": "typescript",
  "prerequisites": [],
  "difficulty": 1,
  "toolchain": ["node", "pnpm"],
  "demo": {
    "command": ["node", "src/demo.ts"],
    "cwd": "{target}",
    "port": null,
    "needsMockLlm": false
  },
  "test": {
    "command": ["pnpm", "exec", "vitest", "run", "--config", "{lesson}/dev/vitest.config.ts", "--dir", "{tests}", "--reporter=junit", "--outputFile={report}"],
    "reporter": "junit",
    "timeoutMs": 120000
  }
}
