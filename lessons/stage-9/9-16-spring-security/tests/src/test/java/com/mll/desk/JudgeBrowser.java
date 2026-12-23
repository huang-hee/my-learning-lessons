package com.mll.desk;

import java.io.IOException;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpRequest.BodyPublishers;
import java.net.http.HttpResponse;
import java.net.http.HttpResponse.BodyHandlers;
import java.time.Duration;
import java.util.Map;
import java.util.TreeMap;

/** 一个最简单的浏览器：记住 Cookie，跳转要一步一步自己跟。 */
final class JudgeBrowser {
    private static final HttpClient CLIENT = HttpClient.newHttpClient();

    private final String site;
    final Map<String, String> cookies = new TreeMap<>();

    JudgeBrowser(String site) {
        this.site = site;
    }

    /** headers 是一个名字、一个值地排下去。 */
    HttpResponse<String> send(String method, String url, String body, String... headers) {
        URI uri = URI.create(url.startsWith("http") ? url : site + url);
        HttpRequest.Builder request = HttpRequest.newBuilder(uri)
                .timeout(Duration.ofSeconds(10))
                .method(method, body == null ? BodyPublishers.noBody() : BodyPublishers.ofString(body));
        if (headers.length > 0) request.headers(headers);
        boolean own = uri.toString().startsWith(site);
        if (own && !cookies.isEmpty()) {
            request.header("Cookie", String.join("; ", cookies.entrySet().stream()
                    .map(cookie -> cookie.getKey() + "=" + cookie.getValue())
                    .toList()));
        }
        try {
            HttpResponse<String> response = CLIENT.send(request.build(), BodyHandlers.ofString());
            if (own) response.headers().allValues("Set-Cookie").forEach(this::remember);
            return response;
        } catch (IOException e) {
            throw new IllegalStateException(method + " " + uri + " 没有得到回答", e);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new IllegalStateException(e);
        }
    }

    HttpResponse<String> get(String url, String... headers) {
        return send("GET", url, null, headers);
    }

    HttpResponse<String> post(String url, String... headers) {
        return send("POST", url, "", headers);
    }

    private void remember(String line) {
        String[] pair = line.split(";")[0].split("=", 2);
        if (pair[1].isEmpty()) {
            cookies.remove(pair[0]);
        } else {
            cookies.put(pair[0], pair[1]);
        }
    }

    static String location(HttpResponse<?> response) {
        return response.headers().firstValue("Location").orElse("");
    }

    static String header(HttpResponse<?> response, String name) {
        return response.headers().firstValue(name).orElse("（没有）");
    }
}
