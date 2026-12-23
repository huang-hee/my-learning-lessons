package demo;

import demo.FakeIdp.Tamper;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.core.AuthenticationException;
import org.springframework.security.oauth2.core.OAuth2AuthenticationException;
import org.springframework.security.web.SecurityFilterChain;

/** 每次让身份提供方在一个地方出错，看登录停在哪一项检查。 */
public class Tampered {
    // region config
    @Configuration
    static class Config {
        @Bean
        SecurityFilterChain chain(HttpSecurity http) throws Exception {
            return http
                    .authorizeHttpRequests(rules -> rules.anyRequest().authenticated())
                    .oauth2Login(login -> login
                            .failureHandler((request, response, error) -> {
                                response.setStatus(401);
                                response.setContentType("text/plain;charset=UTF-8");
                                response.getWriter().write(reason(error));
                            }))
                    .build();
        }
    }
    // endregion config

    private static String reason(AuthenticationException error) {
        String text = error instanceof OAuth2AuthenticationException oauth
                ? oauth.getError().getErrorCode() + " " + oauth.getError().getDescription()
                : error.toString();
        return text.replaceAll("An error occurred while attempting to decode the Jwt: |"
                + "This is explained in the.*|: http\\S+/other-company|\\{exp=.*?\\}", "");
    }

    public static void main(String[] args) throws Exception {
        try (FakeIdp idp = FakeIdp.start(0);
                Web app = Web.start(LoginSteps.client(idp), Config.class, LoginSteps.Me.class)) {
            for (Tamper tamper : Tamper.values()) {
                idp.tamper = tamper;
                System.out.println(tamper + " → " + login(app, idp, false));
            }
            idp.tamper = Tamper.NONE;
            int before = idp.tokenRequests.get();
            System.out.println("改掉回调里的 state → " + login(app, idp, true));
            System.out.println("   请求令牌端点的次数：" + (idp.tokenRequests.get() - before));
        }
    }

    private static String login(Web app, FakeIdp idp, boolean changeState) {
        Browser browser = app.browser();
        String authorize = Browser.location(browser.get("/oauth2/authorization/company"));
        String callback = Browser.location(browser.get(authorize + "&user=ada"));
        if (changeState) callback = callback.replaceAll("state=.*", "state=made-up");
        var response = browser.get(callback);
        return response.statusCode() == 302 ? "登录成功" : response.statusCode() + " " + response.body();
    }
}
