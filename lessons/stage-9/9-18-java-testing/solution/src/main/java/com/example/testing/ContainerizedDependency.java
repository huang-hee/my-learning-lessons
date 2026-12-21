package com.example.testing;

public record ContainerizedDependency(String image, int port) {
  public ContainerizedDependency {
    if (image == null || image.isBlank()) throw new IllegalArgumentException("image is required");
    if (port < 1 || port > 65535) throw new IllegalArgumentException("port must be between 1 and 65535");
  }

  public String jdbcUrl() {
    return "jdbc:postgresql://localhost:" + port + "/lesson";
  }
}
