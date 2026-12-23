package com.mll.lesson;

import com.sun.net.httpserver.HttpServer;
import java.io.IOException;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse.BodyHandlers;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.Executors;

/** 本机上的假上游，/slow/500?q=abc 表示等 500 毫秒再返回，供示例程序调用。 */
public class FakeUpstreams implements AutoCloseable {
    private final HttpServer server;
    private final String address;
    private final HttpClient client = HttpClient.newHttpClient();

    public FakeUpstreams() throws IOException {
        server = HttpServer.create(new InetSocketAddress(InetAddress.getLoopbackAddress(), 0), 0);
        server.setExecutor(Executors.newVirtualThreadPerTaskExecutor());
        server.createContext("/slow/", exchange -> {
            String path = exchange.getRequestURI().getPath();
            try {
                Thread.sleep(Long.parseLong(path.substring("/slow/".length())));
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
            }
            String text = "关于“" + exchange.getRequestURI().getQuery() + "”的结果";
            byte[] body = text.getBytes(StandardCharsets.UTF_8);
            exchange.sendResponseHeaders(200, body.length);
            exchange.getResponseBody().write(body);
            exchange.close();
        });
        server.start();
        address = "http://127.0.0.1:" + server.getAddress().getPort();
    }

    /** 阻塞式的 HTTP 调用：响应回来之前，当前线程就停在 send 上。 */
    // region call
    public String call(int millis, String input)
            throws IOException, InterruptedException {
        URI uri = URI.create(address + "/slow/" + millis + "?" + input);
        HttpRequest request = HttpRequest.newBuilder(uri).build();
        return client.send(request, BodyHandlers.ofString()).body();
    }
    // endregion call

    @Override
    public void close() {
        client.shutdownNow();
        server.stop(0);
    }
}
