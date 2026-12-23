{
  "cases": [
    {
      "mistake": "问候语里没有名字",
      "edits": [
        {
          "file": "greeting.py",
          "find": "return f\"你好，{name}\"",
          "replace": "return \"你好，\""
        }
      ],
      "fails": [
        "greet 返回带名字的问候语"
      ]
    },
    {
      "shortcut": "写死输出：不管传什么名字都返回同一句",
      "edits": [
        {
          "file": "greeting.py",
          "find": "return f\"你好，{name}\"",
          "replace": "return \"你好，小明\""
        }
      ],
      "fails": [
        "greet 返回带名字的问候语"
      ]
    }
  ]
}
