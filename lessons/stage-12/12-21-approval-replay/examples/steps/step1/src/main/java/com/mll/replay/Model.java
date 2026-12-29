package com.mll.replay;

import java.util.List;
import java.util.Set;

/** 两侧共用的数据。已经写好。 */
public final class Model {
    private Model() {}

    /** 这份数据归谁。三个编号都来自服务端验证过的登录态，不来自请求体。 */
    public record Owner(String tenantId, String userId, String workspaceId) {
        public Owner {
            for (String id : List.of(tenantId, userId, workspaceId)) {
                if (!id.matches("[A-Za-z0-9_-]+")) throw new IllegalArgumentException("归属编号不合法：" + id);
            }
        }

        /** 存进数据库的写法。编号里不会有斜杠，拼起来不会混淆。 */
        String key() {
            return tenantId + "/" + userId + "/" + workspaceId;
        }
    }

    /** 企业系统给出的审批结果。decision 是企业系统的词，例如 APPROVED。 */
    public record Approval(String eventId, String ticketId, String externalId, String decision) {}

    /** 发给工作台的一条消息。decision 是工作台的词：approved 或 rejected。 */
    public record Message(Owner owner, String eventId, String ticketId, String externalId, String decision,
            String requestId, String traceId) {}

    /** 发起重放的人，和他这一次请求的编号。 */
    public record Operator(Owner owner, String actorId, Set<String> scopes, String requestId) {}

    /** 一份回执：企业的决定，加上历次投递。traceId 从登记到恢复一直不变。 */
    public record Receipt(Approval approval, String decision, String traceId, List<Round> rounds) {}

    /** 一轮投递。status 是 pending、delivered 或 dead_letter，requestId 是开启这一轮的那次请求。 */
    public record Round(int round, String status, Long nextAt, String requestId, List<Attempt> attempts) {}

    /** 一轮里的一次尝试。error 是 null 表示送达。 */
    public record Attempt(int attempt, long at, String error) {}

    /** 一次人工重放：谁，在哪次请求里，从哪一轮开到了哪一轮。 */
    public record ReplayAudit(String actorId, String requestId, int fromRound, int toRound, long at) {}

    /** 工作台应用了一次审批结果。 */
    public record ApplyAudit(String eventId, String decision, String requestId, String traceId, long at) {}

    /** 工作台上的工单：pending、approved 或 rejected，以及审批结果写过几次。 */
    public record Ticket(String status, int changes) {}

    /** 不能照做的请求。status 用 HTTP 状态码：403 没有权限，404 找不到，409 冲突，422 不认识的内容。 */
    public static final class Problem extends RuntimeException {
        private final int status;

        public Problem(int status, String message) {
            super(message);
            this.status = status;
        }

        public int status() {
            return status;
        }
    }
}
