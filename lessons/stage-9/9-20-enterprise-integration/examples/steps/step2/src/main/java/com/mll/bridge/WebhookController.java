package com.mll.bridge;

// region imports
import com.fasterxml.jackson.databind.ObjectMapper;
import jakarta.validation.Validator;
import java.io.IOException;
import java.util.List;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RestController;
// endregion imports

/** 企业系统的回调从这里进来。 */
@RestController
public class WebhookController {
    /** duplicate 为 true 表示这个事件以前收到过。 */
    record Receipt(boolean duplicate) {}

    private final WebhookVerifier verifier;
    private final Inbox inbox;
    private final ObjectMapper json;
    private final Validator validator;

    WebhookController(
            WebhookVerifier verifier, Inbox inbox, ObjectMapper json, Validator validator) {
        this.verifier = verifier;
        this.inbox = inbox;
        this.json = json;
        this.validator = validator;
    }

    /** 验签、解析、记进收件箱就返回，处理交给后台。 */
    @PostMapping(path = "/webhooks/enterprise", consumes = MediaType.APPLICATION_JSON_VALUE)
    ResponseEntity<Receipt> receive(
            @RequestHeader(name = "X-Webhook-Timestamp", required = false)
                    String timestamp,
            @RequestHeader(name = "X-Webhook-Signature", required = false)
                    String signature,
            @RequestBody(required = false) byte[] body) {
        // TODO 第 4 步：先验签，再解析，记下来就回答：第一次 202，重放 200
        throw new ApiException(
                HttpStatus.NOT_IMPLEMENTED, "not_implemented", "第 4 步还没写");
    }

    // TODO 第 4 步：不是 JSON 抛 invalidJson()，字段不对抛 ApiException.invalidFields

    private static ApiException invalidJson() {
        return new ApiException(
                HttpStatus.BAD_REQUEST, "invalid_json", "请求体不是合法的 JSON");
    }
}
