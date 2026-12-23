package demo;

// region imports
import static com.mll.approvals.Approval.Status.APPROVED;
import static com.mll.approvals.Approval.Status.DENIED;
import static com.mll.approvals.Approval.Status.PENDING;
import static org.assertj.core.api.Assertions.assertThat;

import com.mll.approvals.Approval;
import com.mll.approvals.ApprovalStore;
import com.mll.approvals.ApprovalsApplication;
import java.time.Instant;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIf;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.testcontainers.service.connection.ServiceConnection;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;
// endregion imports

// region container
@EnabledIf(value = "demo.Docker#available", disabledReason = Docker.SKIPPED)
@Testcontainers
@SpringBootTest(classes = ApprovalsApplication.class)
class ContainerApprovalStoreTest {
    @Container
    @ServiceConnection
    static PostgreSQLContainer<?> postgres =
            new PostgreSQLContainer<>("postgres:17-alpine");

    @Test
    @DisplayName("决定过的不能再改")
    void decidesOnce(@Autowired ApprovalStore store) {
        Instant noon = Instant.parse("2026-01-02T12:00:00Z");
        store.insert(new Approval("a1", "r1", "ada", "delete_file", PENDING, noon));
        assertThat(store.decide("a1", APPROVED)).isTrue();
        assertThat(store.decide("a1", DENIED)).isFalse();
    }
}
// endregion container
