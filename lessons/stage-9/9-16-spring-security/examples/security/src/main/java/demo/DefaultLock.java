package demo;

import org.springframework.security.web.FilterChainProxy;
import org.springframework.security.web.SecurityFilterChain;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RestController;

/** 只加上依赖，一行安全配置都没写。 */
public class DefaultLock {
    // region controller
    @RestController
    static class Hello {
        @GetMapping("/hello")
        String hello() {
            return "你好";
        }
    }
    // endregion controller

    public static void main(String[] args) {
        try (Web app = Web.start(Hello.class)) {
            Browser browser = app.browser();
            System.out.println("GET /hello：" + browser.get("/hello").statusCode());
            System.out.println("浏览器打开网页时：302，跳到 "
                    + Browser.location(browser.get("/hello", "Accept", "text/html"))
                            .replace(app.url(), ""));

            FilterChainProxy proxy = app.context.getBean(FilterChainProxy.class);
            for (SecurityFilterChain chain : proxy.getFilterChains()) {
                System.out.println("这条链上的过滤器，按执行的顺序：");
                chain.getFilters().forEach(filter ->
                        System.out.println("  " + filter.getClass().getSimpleName()));
            }
        }
    }
}
