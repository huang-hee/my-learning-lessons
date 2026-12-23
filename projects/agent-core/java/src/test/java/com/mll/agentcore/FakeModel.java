package com.mll.agentcore;

import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpServer;
import java.io.IOException;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.util.Queue;
import java.util.concurrent.ConcurrentLinkedQueue;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;

/** 测试用的模型服务：按顺序给出准备好的回复，队列空了就一直不回答。随测试进程一起结束。 */
final class FakeModel {

    private final Queue<String> replies = new ConcurrentLinkedQueue<>();
    private final HttpServer server;

    FakeModel() {
        try {
            server = HttpServer.create(
                    new InetSocketAddress(InetAddress.getLoopbackAddress(), 0), 0);
        } catch (IOException e) {
            throw new IllegalStateException(e);
        }
        server.setExecutor(Executors.newVirtualThreadPerTaskExecutor());
        server.createContext("/v1/chat/completions", this::handle);
        server.start();
    }

    String baseUrl() {
        return "http://127.0.0.1:" + server.getAddress().getPort() + "/v1";
    }

    void replyText(String text) {
        replies.add("{\"content\":\"" + text + "\"}");
    }

    void replyToolCall(String name, String arguments) {
        replies.add("""
                {"tool_calls":[{"index":0,"id":"m","function":{"name":"%s","arguments":"%s"}}]}
                """.formatted(name, arguments.replace("\"", "\\\"")).strip());
    }

    private void handle(HttpExchange exchange) throws IOException {
        exchange.getRequestBody().readAllBytes();
        String delta = replies.poll();
        if (delta == null) {
            waitForever();
        }
        exchange.getResponseHeaders().set("Content-Type", "text/event-stream");
        exchange.sendResponseHeaders(200, 0);
        try (var out = exchange.getResponseBody()) {
            out.write(("data: {\"choices\":[{\"index\":0,\"delta\":" + delta + "}]}\n\ndata: [DONE]\n\n")
                    .getBytes(StandardCharsets.UTF_8));
        }
    }

    private static void waitForever() {
        try {
            new CountDownLatch(1).await();
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
        }
    }
}
