package com.mll.agentcore.web;

import java.util.Map;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RestController;

/** 健康检查，不需要密钥。端口打开时恢复工作已经做完，能回答就说明已经就绪。 */
@RestController
public class HealthController {

    @GetMapping("/healthz")
    Map<String, String> health() {
        return Map.of("status", "ok");
    }
}
