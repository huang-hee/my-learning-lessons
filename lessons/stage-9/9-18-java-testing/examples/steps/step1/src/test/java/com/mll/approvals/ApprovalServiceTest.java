package com.mll.approvals;

// region imports
import static com.mll.approvals.Approval.Status.APPROVED;
import static com.mll.approvals.Approval.Status.PENDING;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.verifyNoMoreInteractions;
import static org.mockito.Mockito.when;

import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.Optional;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
// endregion imports

/** 审批的规则：不启动 Spring，不连数据库。 */
class ApprovalServiceTest {
    // region setup
    private static final Instant NOON = Instant.parse("2026-01-02T12:00:00Z");

    private final ApprovalStore store = new FakeApprovalStore();
    private final RunResumer resumer = mock(RunResumer.class);
    private Approval approval;

    /** 中午十二点，ada 的运行 r1 想删除文件。 */
    @BeforeEach
    void request() {
        approval = at(NOON).request("r1", "ada", "delete_file");
    }

    /** 时间停在 now 的服务。 */
    private ApprovalService at(Instant now) {
        return new ApprovalService(store, resumer, Clock.fixed(now, ZoneOffset.UTC));
    }

    private Approval.Status status() {
        return store.find(approval.id()).orElseThrow().status();
    }
    // endregion setup

    // region resume
    @ParameterizedTest(name = "approved = {0}")
    @CsvSource({"true, APPROVED", "false, DENIED"})
    @DisplayName("决定被记下来，运行按这个决定继续")
    void resumesWithTheDecision(boolean approved, Approval.Status expected) {
        Approval decided = at(NOON).decide(approval.id(), "ada", approved);

        assertThat(decided.status()).isEqualTo(expected);
        assertThat(status()).isEqualTo(expected);
        verify(resumer).resume("r1", approved);
        verifyNoMoreInteractions(resumer);
    }
    // endregion resume

    // region expiry
    @Test
    @DisplayName("到期前一毫秒还能批准")
    void justBeforeExpiry() {
        Instant justBefore = approval.expiresAt().minusMillis(1);
        at(justBefore).decide(approval.id(), "ada", true);
        assertThat(status()).isEqualTo(APPROVED);
    }

    @Test
    @DisplayName("到期的那一刻就不能批准了，运行也不会继续")
    void exactlyAtExpiry() {
        Instant expiry = NOON.plusSeconds(600);
        assertThat(approval.expiresAt()).isEqualTo(expiry);
        assertThatThrownBy(() -> at(expiry).decide(approval.id(), "ada", true))
                .isInstanceOf(ApprovalExpiredException.class);
        assertThat(status()).isEqualTo(PENDING);
        verifyNoInteractions(resumer);
    }
    // endregion expiry

    // region owner
    @Test
    @DisplayName("别人来决定，和审批不存在一样")
    void someoneElse() {
        assertThatThrownBy(() -> at(NOON).decide(approval.id(), "bob", true))
                .isInstanceOf(ApprovalNotFoundException.class);
        assertThat(status()).isEqualTo(PENDING);
        verifyNoInteractions(resumer);
    }
    // endregion owner

    // region repeat
    @Test
    @DisplayName("同一个决定提交两次，运行只恢复一次")
    void sameDecisionTwice() {
        at(NOON).decide(approval.id(), "ada", true);
        Approval again = at(NOON).decide(approval.id(), "ada", true);

        assertThat(again.status()).isEqualTo(APPROVED);
        // verify 不写次数就是「正好一次」
        verify(resumer).resume("r1", true);
    }

    @Test
    @DisplayName("批准以后又拒绝，报冲突，结果不变")
    void changeOfMind() {
        at(NOON).decide(approval.id(), "ada", true);
        assertThatThrownBy(() -> at(NOON).decide(approval.id(), "ada", false))
                .isInstanceOf(ApprovalConflictException.class);
        assertThat(status()).isEqualTo(APPROVED);
        verify(resumer).resume("r1", true);
        verifyNoMoreInteractions(resumer);
    }
    // endregion repeat

    // region race
    @Test
    @DisplayName("查的时候还在等待，改的时候被抢先了，运行不会再恢复一次")
    void someoneWasFaster() {
        ApprovalStore busy = mock(ApprovalStore.class);
        when(busy.find(approval.id())).thenReturn(Optional.of(approval));
        when(busy.decide(approval.id(), APPROVED)).thenReturn(false);
        var clock = Clock.fixed(NOON, ZoneOffset.UTC);
        var service = new ApprovalService(busy, resumer, clock);

        assertThatThrownBy(() -> service.decide(approval.id(), "ada", true))
                .isInstanceOf(ApprovalConflictException.class);
        verifyNoInteractions(resumer);
    }
    // endregion race
}
