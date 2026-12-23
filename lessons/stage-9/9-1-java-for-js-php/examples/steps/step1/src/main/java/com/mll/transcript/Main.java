package com.mll.transcript;

/** 用一段对话试用这组工具。这个文件不用改。 */
public final class Main {
    private Main() {}

    public static void main(String[] args) {
        String title = args.length > 0 ? args[0] : "Travel Policy：差旅标准 2026";
        Message[] messages = {
            new Message(1001L, Role.SYSTEM, "你是公司的差旅助手。", null),
            new Message(1001L, Role.USER, "去上海出差，\n酒店每晚能报多少？", null),
            new Message(1001L, Role.ASSISTANT, "一线城市每晚上限 600 元，超出的部分需要部门负责人审批。", new Money(12)),
            new Message(1001L, Role.TOOL, "已保存笔记", new Money(3)),
        };
        System.out.println("短名：" + TextTools.slug(title));
        System.out.println(Transcript.render(messages));
        System.out.println("会话 1001 有 " + Transcript.count(messages, 1001L) + " 条消息");
        System.out.println("Role.parse(\" User \")：" + Role.parse(" User "));
    }
}
