{
  "id": "{{id}}",
  "title": "{{title}}",
  "language": "typescript",
  "prerequisites": [],
  "difficulty": 1,
  "toolchain": ["node", "pnpm"],
  "demo": {
    "command": ["pnpm", "exec", "vite", "--config", "{lesson}/dev/vite.config.ts", "--port", "{port}", "--strictPort"],
    "cwd": "{lesson}",
    "port": 5173,
    "needsMockLlm": false
  },
  "test": {
    "command": ["pnpm", "exec", "vitest", "run", "--config", "{lesson}/dev/vitest.config.ts", "--dir", "{tests}", "--reporter=junit", "--outputFile={report}"],
    "reporter": "junit",
    "timeoutMs": 120000
  }
}
