package com.mll.agentcore;

import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpServer;
import java.io.IOException;
import java.net.InetSocketAddress;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.charset.StandardCharsets;

public final class Main {
  private Main() {}

  public static void main(String[] args) throws IOException {
    int port = Integer.parseInt(System.getenv().getOrDefault("PORT", "4020"));
    Path dbPath = Path.of(System.getenv().getOrDefault("DB_PATH", "./data/agent-core.db"));
    Path parent = dbPath.getParent();
    if (parent != null) Files.createDirectories(parent);
    if (!Files.exists(dbPath)) Files.createFile(dbPath);
    HttpServer server = HttpServer.create(
        new InetSocketAddress(System.getenv().getOrDefault("HOST", "127.0.0.1"), port), 0);
    server.createContext("/healthz", Main::health);
    server.start();
  }

  private static void health(HttpExchange exchange) throws IOException {
    byte[] body = "{\"status\":\"ok\"}".getBytes(StandardCharsets.UTF_8);
    exchange.getResponseHeaders().set("Content-Type", "application/json; charset=utf-8");
    exchange.sendResponseHeaders(200, body.length);
    exchange.getResponseBody().write(body);
    exchange.close();
  }
}
