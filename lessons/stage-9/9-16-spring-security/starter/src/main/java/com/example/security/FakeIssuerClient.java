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
    return response.statusCode() == 200 && response.body().contains("\"issuer\":\"https://fake-idp.local\"");
  }
}
