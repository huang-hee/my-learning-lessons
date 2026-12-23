package com.mll.bridge;

// region imports
import java.time.Clock;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.List;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
// endregion imports

/** 申请单的业务：提交、查看、决定、过期。 */
@Service
public class ApprovalService {
    /** fresh 为 false 时，approval 是同一个幂等键以前创建的那张。 */
    public record Creation(Approval approval, boolean fresh) {}

    private final ApprovalStore store;
    private final Outbox outbox;
    private final AuditLog audit;
    private final BridgeProperties settings;
    private final Clock clock;

    ApprovalService(
            ApprovalStore store,
            Outbox outbox,
            AuditLog audit,
            BridgeProperties settings,
            Clock clock) {
        this.store = store;
        this.outbox = outbox;
        this.audit = audit;
        this.settings = settings;
        this.clock = clock;
    }

    /** 提交申请。同一个人用同一个幂等键再提交同样的内容，得到原来那张。 */
    public Creation create(String applicant, String idempotencyKey, ApprovalDraft draft) {
        // TODO 第 2 步：新增、记审计；幂等键用过时比较内容
        throw new ApiException(
                HttpStatus.NOT_IMPLEMENTED, "not_implemented", "第 2 步还没写");
    }

    public List<Approval> list(Caller caller) {
        return store.list(caller);
    }

    /** 只有申请人自己和批准人看得到，别人得到的回答和不存在一样。 */
    public Approval read(Caller caller, String id) {
        // TODO 第 2 步：按申请人和角色决定能不能看
        throw new ApiException(
                HttpStatus.NOT_IMPLEMENTED, "not_implemented", "第 2 步还没写");
    }

    public List<AuditLog.Entry> audit(Caller caller, String id) {
        // TODO 第 2 步：看得到申请单，才看得到它的审计
        throw new ApiException(
                HttpStatus.NOT_IMPLEMENTED, "not_implemented", "第 2 步还没写");
    }

    /** 批准或拒绝。状态、发件箱、审计在同一个事务里。 */
    public Approval decide(Caller caller, String id, Decision decision) {
        // TODO 第 2 步：检查权限，改状态，写发件箱和审计
        throw new ApiException(
                HttpStatus.NOT_IMPLEMENTED, "not_implemented", "第 2 步还没写");
    }

    /** 清理到期的申请，返回这次清理了几张。 */
    public int expireOverdue() {
        // TODO 第 2 步：改状态，给每一张记审计
        return 0;
    }

    /** PostgreSQL 只存到微秒，先截掉，存进去和取出来才相等。 */
    private Instant now() {
        return clock.instant().truncatedTo(ChronoUnit.MICROS);
    }
}
