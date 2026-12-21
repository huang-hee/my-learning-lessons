{
  "id": "{{id}}",
  "title": "{{title}}",
  "language": "java",
  "prerequisites": [],
  "difficulty": 1,
  "toolchain": ["java", "maven"],
  "demo": {
    "command": ["mvn", "-q", "-f", "{target}/pom.xml", "compile"],
    "cwd": "{target}",
    "port": null,
    "needsMockLlm": false
  },
  "test": {
    "command": [
      "node",
      "{lesson}/../../../packages/lesson-cli/src/java.ts",
      "{target}",
      "{tests}",
      "{report}"
    ],
    "reporter": "junit",
    "timeoutMs": 120000
  }
}
