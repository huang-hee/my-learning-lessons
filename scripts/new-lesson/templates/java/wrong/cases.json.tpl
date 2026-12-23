{
  "cases": [
    {
      "mistake": "问候语里没有名字",
      "edits": [
        {
          "file": "src/main/java/com/mll/lesson/App.java",
          "find": "return \"你好，\" + name;",
          "replace": "return \"你好，\";"
        }
      ],
      "fails": [
        "greet 返回带名字的问候"
      ]
    },
    {
      "shortcut": "写死输出：不管传什么名字都返回同一句",
      "edits": [
        {
          "file": "src/main/java/com/mll/lesson/App.java",
          "find": "return \"你好，\" + name;",
          "replace": "return \"你好，小明\";"
        }
      ],
      "fails": [
        "greet 返回带名字的问候"
      ]
    }
  ]
}
