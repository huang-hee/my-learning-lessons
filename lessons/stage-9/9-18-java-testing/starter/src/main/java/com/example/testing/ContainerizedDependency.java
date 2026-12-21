package com.example.testing;

public record ContainerizedDependency(String image, int port) {
  public String jdbcUrl() { return "jdbc:postgresql://localhost:" + port + "/lesson"; }
}
