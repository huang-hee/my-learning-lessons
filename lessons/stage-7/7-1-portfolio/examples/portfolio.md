# 差旅制度核对 · 课程项目

申请人拿着旧住宿标准问现在能报多少。财务需要找到现行条款，看过原文后再决定如何答复。

**取舍** · 引用保留知识库、文档与版本。直接引用最新页只需保存文档 ID，但制度更新后旧回答会指到新规则。信息不足或问题跨主题时，请人工确认适用条件。

**我负责** · 我执行并复核了六条课堂请求，按引用的版本和区间核对原文，并用同一组证据编排了实时演示和离线回看。

**复用** · 4.20 提供知识库服务、文档种子和教学身份。5.18 提供原文与人工确认界面，本页测的是 4.20 接口。

**边界** · 流程止于核对和人工答复。我尚未接入企业身份、报销审批或生产数据，也没有测量实际节省的时间。

## 课堂证据

4.20 默认种子 · 虚构制度 · 差旅只读教学身份。列出 6 条请求。原文区间核对一致。

- **当前住宿标准** · `current` · POST /v1/knowledge-bases/travel/ask 「过夜能报多少？」 → HTTP 200 · 住宿每晚最高报销 650 元。 · expense-policy v2 [30, 45)
- **按引用回读原文** · `cited` · GET /v1/knowledge-bases/travel/documents/expense-policy/2 → HTTP 200 · expense-policy v2 · 住宿每晚最高报销 650 元。
- **历史版本对照** · `history` · GET /v1/knowledge-bases/travel/documents/expense-policy/1 → HTTP 200 · expense-policy v1 · 住宿每晚最高报销 500 元。
- **当前库缺证据** · `missing` · POST /v1/knowledge-bases/travel/ask 「审批金额」 → HTTP 200 · no_evidence · 交给人工核对
- **问题跨主题** · `ambiguous` · POST /v1/knowledge-bases/travel/ask 「住宿标准和审批金额」 → HTTP 200 · ambiguous · 交给人工核对
- **差旅身份读财务库** · `forbidden` · GET /v1/knowledge-bases/finance/documents/expense-policy/1 → HTTP 404 · not_found

## 附录 · 完整课堂 HTTP 记录

按正文的编号查对应请求和响应。住宿回答的引用在 `current.result.citations[0]`，完整 v2 原文在 `cited.result.markdown`。

```json
{
  "current": {
    "method": "POST",
    "path": "/v1/knowledge-bases/travel/ask",
    "body": {
      "question": "过夜能报多少？"
    },
    "http": 200,
    "result": {
      "status": "answered",
      "answer": "住宿每晚最高报销 650 元。",
      "reason": null,
      "citations": [
        {
          "doc_id": "expense-policy",
          "title": "差旅与报销",
          "version": 2,
          "section": "住宿标准（TRAVEL-07）",
          "start": 30,
          "end": 45,
          "quote": "住宿每晚最高报销 650 元。"
        }
      ]
    }
  },
  "cited": {
    "method": "GET",
    "path": "/v1/knowledge-bases/travel/documents/expense-policy/2",
    "body": null,
    "http": 200,
    "result": {
      "doc_id": "expense-policy",
      "title": "差旅与报销",
      "version": 2,
      "markdown": "# 差旅与报销 🧳\n\n## 住宿标准（TRAVEL-07）\n住宿每晚最高报销 650 元。\n\n## 报销期限\n出差结束后 15 个自然日内提交报销。\n"
    }
  },
  "history": {
    "method": "GET",
    "path": "/v1/knowledge-bases/travel/documents/expense-policy/1",
    "body": null,
    "http": 200,
    "result": {
      "doc_id": "expense-policy",
      "title": "差旅与报销",
      "version": 1,
      "markdown": "# 差旅与报销\n\n## 住宿标准（TRAVEL-07）\n住宿每晚最高报销 500 元。\n\n## 报销期限\n出差结束后 15 个自然日内提交报销。\n"
    }
  },
  "missing": {
    "method": "POST",
    "path": "/v1/knowledge-bases/travel/ask",
    "body": {
      "question": "审批金额"
    },
    "http": 200,
    "result": {
      "status": "refused",
      "answer": null,
      "reason": "no_evidence",
      "citations": []
    }
  },
  "ambiguous": {
    "method": "POST",
    "path": "/v1/knowledge-bases/travel/ask",
    "body": {
      "question": "住宿标准和审批金额"
    },
    "http": 200,
    "result": {
      "status": "refused",
      "answer": null,
      "reason": "ambiguous",
      "citations": []
    }
  },
  "forbidden": {
    "method": "GET",
    "path": "/v1/knowledge-bases/finance/documents/expense-policy/1",
    "body": null,
    "http": 404,
    "result": {
      "error": "not_found"
    }
  }
}
```
