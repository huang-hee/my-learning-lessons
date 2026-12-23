package com.mll.desk;

import com.nimbusds.jwt.JWTParser;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.security.oauth2.client.oidc.authentication.OidcIdTokenValidator;
import org.springframework.security.oauth2.client.registration.ClientRegistration;
import org.springframework.security.oauth2.jwt.BadJwtException;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.security.oauth2.jwt.JwtDecoderFactory;
import org.springframework.security.oauth2.jwt.MappedJwtClaimSetConverter;

@Configuration
class LoginOptions {
    @Bean
    JwtDecoderFactory<ClientRegistration> idTokenDecoders() {
        return client -> value -> {
            try {
                var parsed = JWTParser.parse(value);
                var claims = MappedJwtClaimSetConverter.withDefaults(java.util.Map.of())
                        .convert(parsed.getJWTClaimsSet().getClaims());
                Jwt token = Jwt.withTokenValue(value)
                        .header("alg", "RS256")
                        .claims(all -> all.putAll(claims))
                        .build();
                if (new OidcIdTokenValidator(client).validate(token).hasErrors()) {
                    throw new BadJwtException("invalid");
                }
                return token;
            } catch (java.text.ParseException e) {
                throw new BadJwtException("invalid", e);
            }
        };
    }
}
