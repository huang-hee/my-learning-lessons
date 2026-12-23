package com.mll.lesson;

import java.io.BufferedReader;
import java.io.FileNotFoundException;
import java.io.IOException;
import java.nio.file.NoSuchFileException;
import java.util.ArrayList;
import java.util.List;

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

    // region load
    public Session load(String id) {
        try (BufferedReader reader = new BufferedReader(source.open(id))) {
            List<Message> messages = new ArrayList<>();
            String line;
            while ((line = reader.readLine()) != null) {
                messages.add(parseLine(line, messages.size() + 1));
            }
            return new Session(id, messages);
        } catch (NoSuchFileException | FileNotFoundException e) {
            throw new AgentException(ErrorCode.SESSION_NOT_FOUND, "会话 " + id + " 不存在", e);
        } catch (IOException e) {
            throw new AgentException(ErrorCode.SESSION_UNAVAILABLE, "读取会话 " + id + " 失败", e);
        }
    }
    // endregion load
}
