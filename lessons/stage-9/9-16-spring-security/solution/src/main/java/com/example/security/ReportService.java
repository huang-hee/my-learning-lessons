package com.example.security;

import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.stereotype.Service;

@Service
public class ReportService {
  @PreAuthorize("hasRole('ADMIN') or (hasRole('USER') and #owner == authentication.name)")
  public String read(String owner, String report) {
    return report;
  }
}
