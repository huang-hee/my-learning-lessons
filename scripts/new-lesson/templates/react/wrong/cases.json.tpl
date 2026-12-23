{
  "cases": [
    {
      "mistake": "标题看得见，读屏软件却找不到",
      "edits": [
        {
          "file": "src/App.tsx",
          "find": "<h1>{{title}}</h1>",
          "replace": "<div>{{title}}</div>"
        }
      ],
      "fails": [
        "页面显示课程标题"
      ]
    },
    {
      "shortcut": "只留一个空标题",
      "edits": [
        {
          "file": "src/App.tsx",
          "find": "<h1>{{title}}</h1>",
          "replace": "<h1> </h1>"
        }
      ],
      "fails": [
        "页面显示课程标题"
      ]
    }
  ]
}
