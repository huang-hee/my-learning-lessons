package com.example.security;

public final class SecurityConfig {
  private SecurityConfig() {}

  public static boolean authenticatedEndpoint(boolean authenticated) {
    return true;
  }
}
