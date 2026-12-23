package demo;

/** 打开安全日志，看请求经过了哪些过滤器、停在哪里。 */
public class TraceLog {
    public static void main(String[] args) {
        String[] options = {
            "--logging.level.org.springframework.security.web.FilterChainProxy=trace",
            "--logging.level.org.springframework.security.web.access=trace",
            // 不打印堆栈，去掉行末的细节
            "--logging.pattern.console=%replace(%msg){"
                    + "'(Token|FilterChain) .*?(?= to a|$)|@[0-9a-f]+$', '$1'}%n%nopex"
        };
        try (Web app = Web.start(
                options, WhereItStops.Config.class, WhereItStops.Pages.class)) {
            System.out.println("---- 没带凭据，GET /notes");
            app.browser().get("/notes");
            System.out.println("---- ada，GET /admin/usage");
            app.browser().get("/admin/usage", WhereItStops.basic("ada", "fake-1"));
        }
    }
}
