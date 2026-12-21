package com.example.security;
import org.junit.jupiter.api.*; import static org.junit.jupiter.api.Assertions.*;
class SecurityPolicyTest {
 @Test @DisplayName("管理员可读任意报告") void admin(){ assertTrue(SecurityPolicy.canReadReport("ADMIN","alice","bob")); }
 @Test @DisplayName("普通用户只能读自己的报告") void owner(){ assertTrue(SecurityPolicy.canReadReport("USER","alice","alice")); assertFalse(SecurityPolicy.canReadReport("USER","alice","bob")); }
 @Test @DisplayName("只信任配置的 issuer") void issuer(){ assertTrue(SecurityPolicy.isTrustedIssuer("https://fake-idp.local")); assertFalse(SecurityPolicy.isTrustedIssuer("https://evil.local")); }
 @Test @DisplayName("拒绝外部登录后跳转") void redirect(){ assertEquals("/",SecurityPolicy.redirectAfterLogin("https://evil.local")); assertEquals("/reports",SecurityPolicy.redirectAfterLogin("/reports")); }
}
