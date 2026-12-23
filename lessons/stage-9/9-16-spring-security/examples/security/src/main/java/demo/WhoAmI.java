package demo;

import java.util.concurrent.CompletableFuture;
import org.springframework.context.annotation.Import;
import org.springframework.security.core.Authentication;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RestController;

/** 认证的结果放在哪里、长什么样。 */
public class WhoAmI {
    // region controller
    @RestController
    static class Pages {
        @GetMapping("/whoami")
        String whoami() {
            Authentication who = current();
            String elsewhere = CompletableFuture
                    .supplyAsync(() -> String.valueOf(current()))
                    .join();
            return """
                    类型：%s
                       名字：%s
                       权限：%s
                       已认证：%s
                       别的线程里：%s"""
                    .formatted(who.getClass().getSimpleName(), who.getName(),
                            who.getAuthorities(), who.isAuthenticated(),
                            elsewhere);
        }

        private static Authentication current() {
            return SecurityContextHolder.getContext().getAuthentication();
        }

        @GetMapping("/health")
        String health() {
            return whoami();
        }
    }
    // endregion controller

    @Import(WhereItStops.Config.class)
    static class Config {}

    public static void main(String[] args) {
        try (Web app = Web.start(Config.class, Pages.class)) {
            System.out.println("ada 登录后");
            System.out.println("   " + app.browser()
                    .get("/whoami", WhereItStops.basic("ada", "fake-1")).body());
            System.out.println("没有登录，访问公开的地址");
            System.out.println("   " + app.browser().get("/health").body());
        }
    }
}
