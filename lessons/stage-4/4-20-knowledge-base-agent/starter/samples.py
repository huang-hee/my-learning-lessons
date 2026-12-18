"""虚构的演示制度。不同知识库可使用相同文档 ID。"""

from policy_docs import Document

DOCUMENTS = (
    Document(
        "travel",
        "expense-policy",
        "差旅与报销",
        1,
        "# 差旅与报销\n\n## 住宿标准（TRAVEL-07）\n住宿每晚最高报销 500 元。\n\n"
        "## 报销期限\n出差结束后 15 个自然日内提交报销。\n",
    ),
    Document(
        "travel",
        "expense-policy",
        "差旅与报销",
        2,
        "# 差旅与报销 🧳\n\n## 住宿标准（TRAVEL-07）\n住宿每晚最高报销 650 元。\n\n"
        "## 报销期限\n出差结束后 15 个自然日内提交报销。\n",
    ),
    Document(
        "travel",
        "transport-policy",
        "差旅交通标准",
        1,
        "# 差旅交通标准\n\n## 高铁席别（TRANSPORT-02）\n高铁只可报销二等座。\n",
    ),
    Document(
        "finance",
        "expense-policy",
        "费用审批标准",
        1,
        "# 费用审批标准\n\n## 审批金额\n单笔超过 3000 元须财务主管审批。\n",
    ),
)
