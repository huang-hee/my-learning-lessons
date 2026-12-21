package com.example;

import java.io.IOException;
import java.util.List;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;
import org.springframework.http.MediaType;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.servlet.mvc.method.annotation.SseEmitter;

@SpringBootApplication
public class App {
  public record ChatRequest(@NotBlank String prompt) {}
  public record ChatResponse(String text) {}

  @RestController
  static final class Controller {
    @PostMapping("/chat")
    ChatResponse reply(@Valid @RequestBody ChatRequest request) {
      return new ChatResponse("echo: " + request.prompt());
    }

    @GetMapping(value = "/stream", produces = MediaType.TEXT_EVENT_STREAM_VALUE)
    SseEmitter stream(@RequestParam String prompt) {
      var emitter = new SseEmitter();
      try {
        for (String token : streamTokens(prompt)) {
          emitter.send(SseEmitter.event().name("token").data(token));
        }
        emitter.complete();
      } catch (IOException error) {
        emitter.completeWithError(error);
      }
      return emitter;
    }

    List<String> streamTokens(String prompt) {
      return prompt.codePoints().mapToObj(codePoint -> new String(Character.toChars(codePoint))).toList();
    }
  }

  public static void main(String[] args) { SpringApplication.run(App.class, args); }
}
