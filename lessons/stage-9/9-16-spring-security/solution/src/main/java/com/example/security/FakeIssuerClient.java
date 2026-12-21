package com.example.security;

import java.io.IOException;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;

public final class FakeIssuerClient {
  private FakeIssuerClient() {}

  public static boolean discover(URI metadataUri, HttpClient client) throws IOException, InterruptedException {
    HttpRequest request = HttpRequest.newBuilder(metadataUri).GET().build();
    HttpResponse<String> response = client.send(request, HttpResponse.BodyHandlers.ofString());
    if (response.statusCode() != 200) return false;
    String issuer = extractIssuer(response.body());
    return SecurityPolicy.isTrustedIssuer(issuer);
  }

  private static String extractIssuer(String body) {
    String marker = "\"issuer\":\"";
    int start = body.indexOf(marker);
    if (start < 0) return "";
    start += marker.length();
    int end = body.indexOf('\"', start);
    return end < 0 ? "" : body.substring(start, end);
  }
}
