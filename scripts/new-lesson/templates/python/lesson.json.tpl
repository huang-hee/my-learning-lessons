{
  "id": "{{id}}",
  "title": "{{title}}",
  "language": "python",
  "prerequisites": [],
  "difficulty": 1,
  "toolchain": ["python", "uv"],
  "demo": {
    "command": ["uv", "run", "--project", "{lesson}", "python", "demo.py"],
    "cwd": "{target}",
    "port": null,
    "needsMockLlm": false
  },
  "test": {
    "command": ["uv", "run", "--project", "{lesson}", "pytest", "-c", "{lesson}/pyproject.toml", "{tests}", "--junitxml", "{report}"],
    "reporter": "junit",
    "timeoutMs": 120000
  }
}
