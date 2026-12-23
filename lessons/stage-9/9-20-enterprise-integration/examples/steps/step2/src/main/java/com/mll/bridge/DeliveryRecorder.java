package com.mll.bridge;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/** 写入一次发送的结局。单独一个类，这样从 OutboxDispatcher 调用时会经过事务代理。 */
@Service
public class DeliveryRecorder {
    private static final Logger log = LoggerFactory.getLogger(DeliveryRecorder.class);

    private final Outbox outbox;
    private final ApprovalStore approvals;
    private final AuditLog audit;

    DeliveryRecorder(Outbox outbox, ApprovalStore approvals, AuditLog audit) {
        this.outbox = outbox;
        this.approvals = approvals;
        this.audit = audit;
    }

    // region recorder
    @Transactional
    public void delivered(Outbox.Delivery delivery, EnterpriseUpdate receipt) {
        if (!outbox.delivered(delivery)) return;
        // 回调可能比这次的回答先到，那时它的序号更大，这里就不会改
        approvals.apply(receipt);
        audit.append(delivery.approvalId(), AuditLog.SYSTEM, "sync.delivered",
                "第 " + delivery.attempt() + " 次发送，企业单号 " + receipt.externalId());
    }

    @Transactional
    public void dead(Outbox.Delivery delivery, String error) {
        if (!outbox.dead(delivery, error)) return;
        approvals.syncFailed(delivery.approvalId());
        audit.append(delivery.approvalId(), AuditLog.SYSTEM, "sync.failed",
                "第 " + delivery.attempt() + " 次：" + error);
    }

    /** 对方不认我们的密钥。这张单还会再发，记一条让人看得到。 */
    public void keyRejected(Outbox.Delivery delivery, String error) {
        log.warn("企业系统不认 ENTERPRISE_API_KEY：{}。要换成新的，改好以后重启服务", error);
        audit.append(delivery.approvalId(), AuditLog.SYSTEM, "sync.key_rejected", error);
    }
    // endregion recorder
}
