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

    // region receive
    /** 验签、解析、记进收件箱就返回，处理交给后台。 */
    @PostMapping(
            path = "/webhooks/enterprise",
            consumes = MediaType.APPLICATION_JSON_VALUE)
    ResponseEntity<Receipt> receive(
            @RequestHeader(name = "X-Webhook-Timestamp", required = false)
                    String timestamp,
            @RequestHeader(name = "X-Webhook-Signature", required = false)
                    String signature,
            @RequestBody(required = false) byte[] body) {
        byte[] raw = body == null ? new byte[0] : body;
        verifier.verify(timestamp, signature, raw);
        boolean first = inbox.save(parse(raw));
        return ResponseEntity
                .status(first ? HttpStatus.ACCEPTED : HttpStatus.OK)
                .body(new Receipt(!first));
    }
    // endregion receive

    // region parse
    private EnterpriseEvent parse(byte[] raw) {
        EnterpriseEvent event;
        try {
            event = json.readValue(raw, EnterpriseEvent.class);
        } catch (IOException e) {
            throw invalidJson();
        }
        // 请求体是 null 这四个字母时，读出来就是 null
        if (event == null) throw invalidJson();
        List<String> wrong = validator.validate(event).stream()
                .map(violation -> violation.getPropertyPath().toString())
                .distinct()
                .sorted()
                .toList();
        if (!wrong.isEmpty()) throw ApiException.invalidFields(wrong);
        return event;
    }
    // endregion parse

    private static ApiException invalidJson() {
        return new ApiException(
                HttpStatus.BAD_REQUEST, "invalid_json", "请求体不是合法的 JSON");
    }
}
