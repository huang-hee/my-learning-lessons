package com.example.security;

import org.springframework.stereotype.Service;

@Service
public class ReportService {
  public String read(String owner, String report) {
    return report;
  }
}
