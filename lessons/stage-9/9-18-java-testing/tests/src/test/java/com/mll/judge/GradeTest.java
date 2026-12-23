package com.mll.judge;

import com.mll.judge.Mutants.Mutant;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.MethodOrderer;
import org.junit.jupiter.api.Order;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.TestMethodOrder;

@TestMethodOrder(MethodOrderer.OrderAnnotation.class)
class GradeTest {
    private static final String SERVICE = "ApprovalService.java";
    private static final String CONTROLLER = "ApprovalController.java";
    private static final String STORE = "JdbcApprovalStore.java";

    @Test
    @Order(1)
    @DisplayName("ApprovalServiceTest 在正确的实现上全部通过，换一种写法也通过")
    void serviceTestsPass() throws Exception {
        Mutants.passesOnCorrect("ApprovalServiceTest");
        Mutants.passesOnVariant("ApprovalServiceTest", SERVICE);
    }

    @Test
    @Order(2)
    @DisplayName("ApprovalServiceTest 能发现期限算错")
    void expiry() throws Exception {
        String check = "!clock.instant().isBefore(approval.expiresAt())";
        Mutants.catches(
                "ApprovalServiceTest",
                new Mutant("过了期限还能批准", SERVICE, check, "approval.expiresAt() == null"),
                new Mutant("正好到期的那一刻还能批准", SERVICE, check, "clock.instant().isAfter(approval.expiresAt())"),
                new Mutant("有效期从 10 分钟变成了 10 小时", SERVICE, "Duration.ofMinutes(10)", "Duration.ofHours(10)"));
    }

    @Test
    @Order(3)
    @DisplayName("ApprovalServiceTest 能发现别人也能决定，或者决定传错了")
    void decision() throws Exception {
        String resume = "resumer.resume(approval.runId(), approved);";
        Mutants.catches(
                "ApprovalServiceTest",
                new Mutant(
                        "不是这个用户的审批也能决定",
                        SERVICE,
                        ".filter(found -> found.ownerId().equals(userId))",
                        ""),
                new Mutant("用户拒绝了，运行收到的却是批准", SERVICE, resume, "resumer.resume(approval.runId(), true);"),
                new Mutant("决定记下来了，运行没有继续", SERVICE, resume, ""));
    }

    @Test
    @Order(4)
    @DisplayName("ApprovalServiceTest 能发现重复提交处理错")
    void repeat() throws Exception {
        String same = "if (approval.status() == wanted) return approval;";
        String different = "throw new ApprovalConflictException(id);\n        }";
        Mutants.catches(
                "ApprovalServiceTest",
                new Mutant(
                        "同一个决定提交两次，运行恢复了两次",
                        SERVICE,
                        same,
                        "if (approval.status() == wanted) { resumer.resume(approval.runId(), approved); return approval; }"),
                new Mutant("同一个决定提交第二次，报了冲突", SERVICE, same, ""),
                new Mutant("已经批准的再来拒绝，没有报冲突", SERVICE, different, "return approval;\n        }"));
    }

    @Test
    @Order(5)
    @DisplayName("ApprovalServiceTest 能发现被抢先决定了，运行还是又恢复一次")
    void lostRace() throws Exception {
        Mutants.catches(
                "ApprovalServiceTest",
                new Mutant(
                        "store.decide 返回 false，说明别的请求抢先了，运行还是恢复了",
                        SERVICE,
                        "if (!store.decide(id, wanted)) throw new ApprovalConflictException(id);",
                        "store.decide(id, wanted);"));
    }

    @Test
    @Order(6)
    @DisplayName("ApprovalControllerTest 能发现请求里的决定没校验，或者没原样传下去")
    void requestBody() throws Exception {
        Mutants.catches(
                "ApprovalControllerTest",
                new Mutant("请求体里没写 approved，被当成了拒绝", CONTROLLER, "@Valid @RequestBody", "@RequestBody"),
                new Mutant(
                        "请求里写的是拒绝，交给服务的却是批准",
                        CONTROLLER,
                        "Boolean.TRUE.equals(decision.approved())",
                        "decision.approved() != null"));
    }

    @Test
    @Order(7)
    @DisplayName("ApprovalControllerTest 能发现错误的状态码不对")
    void statusCodes() throws Exception {
        Mutants.catches(
                "ApprovalControllerTest",
                new Mutant("审批不存在时返回 403，不是 404", CONTROLLER, "HttpStatus.NOT_FOUND", "HttpStatus.FORBIDDEN"),
                new Mutant("决定冲突时返回 400，不是 409", CONTROLLER, "HttpStatus.CONFLICT", "HttpStatus.BAD_REQUEST"),
                new Mutant("审批过期时返回 404，不是 410", CONTROLLER, "HttpStatus.GONE", "HttpStatus.NOT_FOUND"));
    }

    @Test
    @Order(8)
    @DisplayName("ApprovalFlowTest 能发现几个人同时决定，不止一个成功")
    void concurrentDecisions() throws Exception {
        Mutants.catches(
                "ApprovalFlowTest",
                new Mutant(
                        "先提交的决定被后来的盖掉（update 没带 status = 'PENDING'）",
                        STORE,
                        "where id = ? and status = 'PENDING'",
                        "where id = ?"),
                new Mutant(
                        "先查一遍再改，两个线程都查到「还在等待」，都以为自己成功了",
                        STORE,
                        "        int changed = jdbc.sql(\"\"\"\n                        update approvals set status = ?\n"
                                + "                        where id = ? and status = 'PENDING'\n",
                        // 查完以后等另一个线程也查完，两个一起往下走，不靠碰运气
                        """
                                if (find(id).orElseThrow().status() != Approval.Status.PENDING) return false;
                                interface Meet {
                                    java.util.concurrent.Exchanger<String> POINT = new java.util.concurrent.Exchanger<>();
                                }
                                try {
                                    Meet.POINT.exchange(id, 1, java.util.concurrent.TimeUnit.SECONDS);
                                } catch (Exception e) {
                                    // 没有别的线程一起来
                                }
                                int changed = jdbc.sql(\"""
                                                update approvals set status = ?
                                                where id = ?
                        """));
    }

    @Test
    @Order(9)
    @DisplayName("ApprovalFlowTest 能发现待审批列表查错")
    void pendingList() throws Exception {
        Mutants.catches(
                "ApprovalFlowTest",
                new Mutant("别人的审批也列出来了", STORE, "where owner_id = ? and", "where cast(? as text) is not null and"),
                new Mutant("决定过的还在列表里", STORE, "status = 'PENDING' and expires_at", "expires_at"),
                new Mutant("过期的还在列表里", STORE, "expires_at > ?", "cast(? as timestamptz) is not null"),
                new Mutant("快到期的排到了后面", STORE, "order by expires_at", "order by expires_at desc"));
    }
}
