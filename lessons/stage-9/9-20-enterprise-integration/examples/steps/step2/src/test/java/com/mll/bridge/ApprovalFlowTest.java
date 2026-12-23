package com.mll.bridge;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.csrf;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.oidcLogin;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.jayway.jsonpath.JsonPath;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.ResultActions;
import org.springframework.test.web.servlet.request.RequestPostProcessor;

/** 数据库的地址从环境变量来，用 examples/test.mjs 运行。 */
@SpringBootTest(properties = "bridge.workers=false")
@AutoConfigureMockMvc
class ApprovalFlowTest {
    @Autowired
    MockMvc mvc;

    @Autowired
    JdbcClient jdbc;

    @DynamicPropertySource
    static void secrets(DynamicPropertyRegistry registry) {
        registry.add("IDP_CLIENT_SECRET", () -> TestClock.secret().value());
        registry.add("ENTERPRISE_API_KEY", () -> TestClock.secret().value());
        registry.add("WEBHOOK_SECRET", () -> TestClock.secret().value());
    }

    @BeforeEach
    void clean() {
        jdbc.sql("truncate approvals, outbox, inbox, audit").update();
    }

    private static RequestPostProcessor as(String name, String... roles) {
        SimpleGrantedAuthority[] authorities = java.util.Arrays.stream(roles)
                .map(role -> new SimpleGrantedAuthority("ROLE_" + role))
                .toArray(SimpleGrantedAuthority[]::new);
        return oidcLogin()
                .idToken(token -> token.subject(name))
                .authorities(authorities);
    }

    private ResultActions submit(RequestPostProcessor who, String key, String title)
            throws Exception {
        return mvc.perform(post("/api/approvals").with(who).with(csrf())
                .header("Idempotency-Key", key)
                .contentType(MediaType.APPLICATION_JSON)
                .content("{\"ticketId\":\"WO-1001\",\"title\":\"" + title + "\"}"));
    }

    private ResultActions approve(RequestPostProcessor who, String id) throws Exception {
        return mvc.perform(post("/api/approvals/" + id + "/decision").with(who).with(csrf())
                .contentType(MediaType.APPLICATION_JSON)
                .content("{\"decision\":\"APPROVED\"}"));
    }

    private static String id(ResultActions created) throws Exception {
        return JsonPath.read(created.andReturn().getResponse().getContentAsString(), "$.id");
    }

    private int waiting() {
        return jdbc.sql("select count(*) from outbox").query(Integer.class).single();
    }

    // region flow-test
    @Test
    void sameKeySameApproval() throws Exception {
        String first = id(submit(as("ada"), "k1", "住宿").andExpect(status().isCreated()));
        submit(as("ada"), "k1", "住宿")
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.id").value(first));
        submit(as("ada"), "k1", "机票").andExpect(status().isConflict());
        submit(as("dan"), "k1", "机票").andExpect(status().isCreated());
    }

    @Test
    void someoneElseApproves() throws Exception {
        String id = id(submit(as("bob", "APPROVER"), "k1", "住宿"));
        approve(as("bob", "APPROVER"), id).andExpect(status().isForbidden());
        approve(as("dan"), id).andExpect(status().isNotFound());
        assertEquals(0, waiting());
        approve(as("carol", "APPROVER"), id)
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.decidedBy").value("carol"));
        assertEquals(1, waiting());
    }
    // endregion flow-test
}
