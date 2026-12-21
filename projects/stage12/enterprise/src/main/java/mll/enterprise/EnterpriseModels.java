package mll.enterprise;

import java.util.List;

final class EnterpriseModels {
    static final String CONNECTOR_NAME = "华东审批中心";
    static final String EXAMPLE_TICKET = "WO-1001";
    static final String EXAMPLE_TITLE = "上海住宿超标复核";

    record Owner(String tenantId, String subjectId, String workspaceId) {}

    record Submission(String runId, String ticketId, String title, String decision, String scenario) {}

    record Connector(String name, String connectedAt) {}

    record Attempt(int attempt, String occurredAt, int httpStatus, String message) {}

    record Delivery(String deliveryId, int round, String requestId, String status, String createdAt,
                    List<Attempt> attempts) {}

    record Receipt(String eventId, String workspaceId, String runId, String ticketId, String title,
                   String externalId, String customerId, String decision, String scenario,
                   String traceId, String createdAt, List<Delivery> deliveries) {}

    record Overview(Connector connector, List<Receipt> receipts) {}

    record Reservation(String eventId, boolean completed) {}

    record Created(Receipt receipt, boolean first) {}

    private EnterpriseModels() {}
}
