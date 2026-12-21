package com.example;

import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.http.MediaType;
import org.springframework.web.servlet.mvc.method.annotation.SseEmitter;
import java.util.List;

@SpringBootApplication
public class App {
  public record ChatRequest(@NotBlank String prompt) {}
  public record ChatResponse(String text) {}
  @RestController static final class Controller {
    @PostMapping("/chat") ChatResponse reply(@Valid @RequestBody ChatRequest request) { return new ChatResponse(""); }
    @GetMapping(value = "/stream", produces = MediaType.TEXT_EVENT_STREAM_VALUE)
    SseEmitter stream(@RequestParam String prompt) { return new SseEmitter(); }
    List<String> streamTokens(String prompt) { return List.of(); }
  }
  public static void main(String[] args) { SpringApplication.run(App.class, args); }
}
