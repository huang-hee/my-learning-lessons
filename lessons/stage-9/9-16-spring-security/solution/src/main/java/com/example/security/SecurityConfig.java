package com.example.security;

import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.security.config.annotation.method.configuration.EnableMethodSecurity;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.oauth2.client.registration.ClientRegistration;
import org.springframework.security.oauth2.client.registration.ClientRegistrationRepository;
import org.springframework.security.oauth2.client.registration.InMemoryClientRegistrationRepository;
import org.springframework.security.web.SecurityFilterChain;
import org.springframework.security.web.authentication.AuthenticationSuccessHandler;

@Configuration
@EnableMethodSecurity
public class SecurityConfig {
  @Bean SecurityFilterChain api(HttpSecurity http, AuthenticationSuccessHandler successHandler) throws Exception {
    return http.authorizeHttpRequests(requests -> requests.requestMatchers("/public/**").permitAll().anyRequest().authenticated())
        .oauth2Login(login -> login.successHandler(successHandler)).build();
  }

  @Bean ClientRegistrationRepository clientRegistrationRepository() {
    ClientRegistration fake = ClientRegistration.withRegistrationId("fake").clientId("lesson-client")
        .clientSecret("lesson-secret").scope("openid", "profile")
        .authorizationUri("http://localhost/oauth2/authorize").tokenUri("http://localhost/oauth2/token")
        .userInfoUri("http://localhost/userinfo").userNameAttributeName("sub")
        .redirectUri("{baseUrl}/login/oauth2/code/{registrationId}")
        .authorizationGrantType(org.springframework.security.oauth2.core.AuthorizationGrantType.AUTHORIZATION_CODE).build();
    return new InMemoryClientRegistrationRepository(fake);
  }

  @Bean AuthenticationSuccessHandler successHandler() {
    return (request, response, authentication) -> response.sendRedirect(
        SecurityPolicy.redirectAfterLogin(request.getParameter("continue")));
  }

  public static boolean authenticatedEndpoint(boolean authenticated) { return authenticated; }
}
