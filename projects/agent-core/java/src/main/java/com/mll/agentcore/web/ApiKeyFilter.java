package com.mll.agentcore.web;

import com.mll.agentcore.domain.Hashes;
import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import java.util.List;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.stream.Collectors;
import org.springframework.security.core.context.SecurityContext;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.security.web.authentication.preauth.PreAuthenticatedAuthenticationToken;
import org.springframework.web.filter.OncePerRequestFilter;

// region 密钥鉴权
/**
 * 认出调用方是谁，写进 SecurityContext；认不出时什么都不做，由后面的授权规则返回 401。
 *
 * <p>只保存密钥的 SHA-256，它同时就是数据的归属（owner）。比较的是哈希，
 * 攻击者没法通过响应时间一位一位地试出密钥。
 */
class ApiKeyFilter extends OncePerRequestFilter {

    private static final Pattern BEARER = Pattern.compile("bearer +(.+)", Pattern.CASE_INSENSITIVE);

    private final Set<String> owners;

    ApiKeyFilter(List<String> apiKeys) {
        this.owners = apiKeys.stream().map(Hashes::sha256).collect(Collectors.toUnmodifiableSet());
    }

    @Override
    protected void doFilterInternal(
            HttpServletRequest request, HttpServletResponse response, FilterChain chain)
            throws ServletException, IOException {
        String header = request.getHeader("Authorization");
        Matcher bearer = BEARER.matcher(header == null ? "" : header);
        if (bearer.matches()) {
            String owner = Hashes.sha256(bearer.group(1).strip());
            if (owners.contains(owner)) {
                SecurityContext context = SecurityContextHolder.createEmptyContext();
                context.setAuthentication(
                        new PreAuthenticatedAuthenticationToken(owner, null, List.of()));
                SecurityContextHolder.setContext(context);
            }
        }
        chain.doFilter(request, response);
    }
}
// endregion 密钥鉴权
