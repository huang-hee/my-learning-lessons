package com.mll.lesson;

/** 读取导出的会话文件，每行一条消息：角色|token 数|内容 */
public final class SessionReader {
    private final SessionSource source;

    public SessionReader(SessionSource source) {
        this.source = source;
    }

    // region parse-line
    static Message parseLine(String line, int number) {
        // 最多切成 3 段：内容里可以有竖线
        String[] parts = line.split("\\|", 3);
        if (parts.length < 3) {
            throw new AgentException(ErrorCode.SESSION_CORRUPTED, "第 " + number + " 行应当是「角色|token 数|内容」");
        }
        try {
            return new Message(parts[0], Integer.parseInt(parts[1]), parts[2]);
        } catch (NumberFormatException e) {
            throw new AgentException(ErrorCode.SESSION_CORRUPTED, "第 " + number + " 行的 token 数不是整数", e);
        }
    }
    // endregion parse-line

    public Session load(String id) {
        return null;
    }
}
