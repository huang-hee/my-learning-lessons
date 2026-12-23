package com.mll.desk;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.csrf;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.jwt;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.oidcLogin;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.mll.desk.FakeIdp.Tamper;
import java.io.IOException;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.SpringBootTest.WebEnvironment;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.http.MediaType;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.JwtRequestPostProcessor;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.web.servlet.MockMvc;

@SpringBootTest(
        webEnvironment = WebEnvironment.RANDOM_PORT,
        properties = "server.address=127.0.0.1")
@AutoConfigureMockMvc
class DeskSecurityTest {
    // region idp
    private static FakeIdp idp;

    @DynamicPropertySource
    static void company(DynamicPropertyRegistry registry) throws IOException {
        idp = FakeIdp.start(0);
        registry.add("idp.issuer", idp::issuer);
    }
    // endregion idp

    @Autowired
    MockMvc mvc;

    @Autowired
    NoteStore store;

    @LocalServerPort
    int port;

    // region as
    /** 直接指定是谁，不经过令牌的校验。 */
    private static JwtRequestPostProcessor as(String user, String role) {
        return jwt().jwt(token -> token.subject(user))
                .authorities(new SimpleGrantedAuthority("ROLE_" + role));
    }
    // endregion as

    // region tokens
    @Test
    void refusesTokensThatAreNotForUs() throws Exception {
        mvc.perform(get("/api/notes")).andExpect(status().isUnauthorized());
        mvc.perform(get("/api/notes").header("Authorization",
                        "Bearer " + idp.accessToken("ada", Tamper.NONE)))
                .andExpect(status().isOk());
        for (Tamper tamper : new Tamper[] {
            Tamper.SIGNATURE, Tamper.ISSUER, Tamper.AUDIENCE, Tamper.EXPIRED
        }) {
            mvc.perform(get("/api/notes").header("Authorization",
                            "Bearer " + idp.accessToken("ada", tamper)))
                    .andExpect(status().isUnauthorized());
        }
    }
    // endregion tokens

    // region others
    @Test
    void cannotReadOthers() throws Exception {
        Note note = store.insert("ada", "合同");
        mvc.perform(get("/api/notes/" + note.id()).with(as("ada", "USER")))
                .andExpect(status().isOk());
        mvc.perform(get("/api/notes/" + note.id()).with(as("bob", "USER")))
                .andExpect(status().isNotFound());
    }

    @Test
    void cannotDeleteOthers() throws Exception {
        Note note = store.insert("ada", "合同");
        mvc.perform(delete("/api/notes/" + note.id()).with(as("bob", "USER")))
                .andExpect(status().isNotFound());
        assertTrue(store.find(note.id()).isPresent());
    }
    // endregion others

    // region usage
    @Test
    void onlyAdminsSeeUsage() throws Exception {
        mvc.perform(get("/api/admin/usage").with(as("root", "ADMIN")))
                .andExpect(status().isOk());
        mvc.perform(get("/api/admin/usage").with(as("ada", "USER")))
                .andExpect(status().isForbidden());
        mvc.perform(get("/desk/usage").with(oidcLogin()))
                .andExpect(status().isForbidden());
    }
    // endregion usage

    // region csrf
    @Test
    void pagesNeedCsrfToken() throws Exception {
        var create = post("/desk/notes")
                .contentType(MediaType.APPLICATION_JSON)
                .content("""
                        {"text":"页面上写的"}""");
        mvc.perform(create.with(oidcLogin())).andExpect(status().isForbidden());
        mvc.perform(create.with(csrf())).andExpect(status().isCreated());
    }
    // endregion csrf

    // region login
    @Test
    void logsInWithCompanyAccount() {
        Browser browser = new Browser("http://127.0.0.1:" + port);
        String next = "/me";
        for (int hops = 0; hops < 10; hops++) {
            var response = browser.get(next, "Accept", "text/html,*/*;q=0.8");
            if (response.statusCode() != 302) {
                String expected = """
                        {"name":"root","roles":["ROLE_ADMIN","ROLE_USER"]}""";
                assertEquals(expected, response.body());
                return;
            }
            next = Browser.location(response);
            if (next.startsWith(idp.issuer() + "/authorize")) {
                next += "&user=root";
            }
        }
        throw new AssertionError("一直在跳转，最后一次是 " + next);
    }
    // endregion login
}
