package com.example;

import static org.junit.jupiter.api.Assertions.*;
import java.lang.reflect.Method;
import java.util.List;
import org.junit.jupiter.api.Test;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;
import org.springframework.test.web.servlet.request.MockMvcRequestBuilders;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.validation.beanvalidation.LocalValidatorFactoryBean;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.servlet.mvc.method.annotation.SseEmitter;

class GradeTest {
  @Test void requirement1_applicationStartsFromSpringBoot() {
    assertTrue(App.class.isAnnotationPresent(org.springframework.boot.autoconfigure.SpringBootApplication.class));
  }
  @Test void requirement2_blankPromptIsRejectedByHttpValidation() throws Exception {
    var validator = new LocalValidatorFactoryBean();
    validator.afterPropertiesSet();
    MockMvc mvc = MockMvcBuilders.standaloneSetup(new App.Controller()).setValidator(validator).build();
    mvc.perform(MockMvcRequestBuilders.post("/chat").contentType(MediaType.APPLICATION_JSON).content("{\"prompt\":\" \"}"))
        .andExpect(org.springframework.test.web.servlet.result.MockMvcResultMatchers.status().isBadRequest());
  }
  @Test void requirement3_responseEchoesPromptOverHttp() throws Exception {
    MockMvc mvc = MockMvcBuilders.standaloneSetup(new App.Controller()).build();
    mvc.perform(MockMvcRequestBuilders.post("/chat").contentType(MediaType.APPLICATION_JSON).content("{\"prompt\":\"hi\"}"))
        .andExpect(org.springframework.test.web.servlet.result.MockMvcResultMatchers.status().isOk())
        .andExpect(org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath("$.text").value("echo: hi"));
  }
  @Test void requirement4_streamUsesSseAndKeepsUnicodeOrder() throws Exception {
    Method method = App.Controller.class.getDeclaredMethod("stream", String.class);
    assertEquals(SseEmitter.class, method.getReturnType());
    assertEquals("/stream", method.getAnnotation(GetMapping.class).value()[0]);
    assertEquals(List.of("a", "🧳", "b"), new App.Controller().streamTokens("a🧳b"));
  }
  @Test void requirement5_chatIsHttpPost() throws Exception {
    Method method = App.Controller.class.getDeclaredMethod("reply", App.ChatRequest.class);
    assertEquals("/chat", method.getAnnotation(PostMapping.class).value()[0]);
  }
  @Test void requirement6_httpStreamUsesSseMediaType() throws Exception {
    MockMvc mvc = MockMvcBuilders.standaloneSetup(new App.Controller()).build();
    MvcResult result = mvc.perform(MockMvcRequestBuilders.get("/stream")
        .param("prompt", "ab").accept(MediaType.TEXT_EVENT_STREAM)).andReturn();
    assertTrue(result.getResponse().getContentType().startsWith(MediaType.TEXT_EVENT_STREAM_VALUE));
    assertTrue(result.getResponse().getContentAsString().contains("data:a"));
  }
}
