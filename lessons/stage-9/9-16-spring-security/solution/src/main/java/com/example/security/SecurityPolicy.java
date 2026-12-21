package com.example.security;

public final class SecurityPolicy {
  private SecurityPolicy() {}
  public static boolean canReadReport(String role, String owner, String subject) {
    return "ADMIN".equals(role) || ("USER".equals(role) && owner != null && owner.equals(subject));
  }
  public static boolean isTrustedIssuer(String issuer) {
    return "https://fake-idp.local".equals(issuer);
  }
  public static boolean isPublicPath(String path) { return path != null && path.startsWith("/public/"); }
  public static String redirectAfterLogin(String requested) {
    if (requested == null || requested.isBlank()) return "/";
    if (!requested.startsWith("/") || requested.startsWith("//") || requested.startsWith("/\\")) return "/";
    for (int i = 0; i < requested.length(); i++) {
      if (Character.isISOControl(requested.charAt(i))) return "/";
    }
    return requested;
  }
}
