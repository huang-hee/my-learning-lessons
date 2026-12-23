package demo;

import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import org.springframework.context.annotation.Configuration;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.security.access.prepost.PostAuthorize;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.security.authentication.TestingAuthenticationToken;
import org.springframework.security.config.annotation.method.configuration.EnableMethodSecurity;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.stereotype.Service;

/** 方法上的规则：谁在检查、什么时候检查。 */
public class MethodRules {
    @Configuration
    @EnableMethodSecurity
    static class Config {}

    // region reports
    record Report(String id, String owner) {}

    @Service
    static class Reports {
        private final Map<String, Report> saved = new ConcurrentHashMap<>();

        public Map<String, Report> saved() {
            return saved;
        }

        @PreAuthorize("hasRole('ADMIN')")
        public int count() {
            return saved.size();
        }

        /** 自己调自己。 */
        public String summary() {
            return "一共 " + count() + " 份";
        }

        /** owner 是调用方传进来的，它说是谁就是谁。 */
        @PreAuthorize("#owner == authentication.name")
        public Report readAs(String owner, String id) {
            return saved.get(id);
        }

        @PostAuthorize("returnObject.owner == authentication.name")
        public Report read(String id) {
            return saved.get(id);
        }

        @PostAuthorize("returnObject.owner == authentication.name")
        public Report remove(String id) {
            return saved.remove(id);
        }
    }
    // endregion reports

    public static void main(String[] args) {
        try (Web app = Web.start(Config.class, Reports.class)) {
            Reports reports = app.context.getBean(Reports.class);
            reports.saved().put("r1", new Report("r1", "ada"));
            SecurityContextHolder.getContext().setAuthentication(
                    new TestingAuthenticationToken("bob", null, "ROLE_USER"));

            System.out.println("现在是 bob，角色 USER");
            attempt("count()", reports::count);
            attempt("summary()，里面调用了 count()", reports::summary);
            attempt("readAs(\"bob\", \"r1\")", () -> reports.readAs("bob", "r1"));
            attempt("read(\"r1\")", () -> reports.read("r1"));
            attempt("remove(\"r1\")", () -> reports.remove("r1"));
            System.out.println("还剩：" + reports.saved().keySet());
            SecurityContextHolder.clearContext();
        }
    }

    private static void attempt(String title, java.util.function.Supplier<Object> call) {
        try {
            System.out.println(title + " → " + call.get());
        } catch (AccessDeniedException e) {
            System.out.println(title + " → " + e.getMessage());
        }
    }
}
