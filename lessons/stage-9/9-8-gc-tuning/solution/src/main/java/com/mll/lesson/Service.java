package com.mll.lesson;

import java.io.IOException;
import java.io.OutputStream;
import java.util.ArrayList;
import java.util.List;

/** 模拟一个 Agent 服务：内存里常驻约 60 MB 的会话，处理 12000 个请求。 */
public final class Service {
    private Service() {}

    static final int SESSIONS = 7_000;
    static final int REQUESTS = 12_000;

    // region requests
    static void serve(List<List<Message>> sessions) throws IOException, InterruptedException {
        OutputStream nowhere = OutputStream.nullOutputStream();
        List<Message> archive = newMessages("归档", 1_500, 100);
        for (int request = 0; request < REQUESTS; request++) {
            int id = request % SESSIONS;
            sessions.set(id, newMessages("会话 " + request, 100, 1));
            TranscriptExporter.export(sessions.get(id), nowhere);
            if (request % 3_000 == 0) TranscriptExporter.export(archive, nowhere);
            if (request % 50 == 0) Thread.sleep(1);
        }
    }

    // endregion requests

    static List<Message> newMessages(String name, int count, int repeat) {
        List<Message> messages = new ArrayList<>(count);
        for (int i = 0; i < count; i++) {
            messages.add(new Message("user", name + "-" + i + "，你好".repeat(repeat)));
        }
        return messages;
    }

    public static void main(String[] args) throws IOException, InterruptedException {
        List<List<Message>> sessions = new ArrayList<>(SESSIONS);
        for (int i = 0; i < SESSIONS; i++) sessions.add(newMessages("会话 " + i, 100, 1));
        long start = System.nanoTime();
        serve(sessions);
        double seconds = (System.nanoTime() - start) / 1e9;
        System.out.printf("处理完 %d 个请求，用时 %.2f 秒%n", REQUESTS, seconds);
    }
}
