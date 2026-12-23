package com.mll.approvals;

// region imports
import static org.junit.jupiter.params.provider.Arguments.arguments;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyBoolean;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import java.time.Instant;
import java.util.stream.Stream;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.Arguments;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.MethodSource;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.WebMvcTest;
import org.springframework.http.MediaType;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.ResultActions;
// endregion imports

/** HTTP 这一层：路径、校验、状态码。业务规则换成替身。 */
// region setup
@WebMvcTest(ApprovalController.class)
class ApprovalControllerTest {
    @Autowired
    private MockMvc mvc;

    @MockitoBean
    private ApprovalService approvals;

    private ResultActions decide(String body) throws Exception {
        return mvc.perform(post("/api/approvals/a1/decision")
                .header("X-User-Id", "ada")
                .contentType(MediaType.APPLICATION_JSON)
                .content(body));
    }
    // endregion setup

    // region ok
    @ParameterizedTest
    @CsvSource({"true, APPROVED", "false, DENIED"})
    @DisplayName("把编号、用户、决定原样交给服务，返回结果")
    void passesOn(boolean approved, Approval.Status result) throws Exception {
        var decided = new Approval(
                "a1", "r1", "ada", "delete_file", result, Instant.EPOCH);
        when(approvals.decide("a1", "ada", approved)).thenReturn(decided);

        decide("{\"approved\": " + approved + "}")
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value(result.name()));
    }
    // endregion ok

    // region missing
    @ParameterizedTest
    @ValueSource(strings = {"{}", "{\"approved\": null}", "{\"approve\": true}"})
    @DisplayName("没写清楚批准还是拒绝，返回 400，不替用户做决定")
    void missingDecision(String body) throws Exception {
        decide(body).andExpect(status().isBadRequest());
        verifyNoInteractions(approvals);
    }
    // endregion missing

    // region errors
    static Stream<Arguments> errors() {
        return Stream.of(
                arguments(new ApprovalNotFoundException("a1"), 404),
                arguments(new ApprovalConflictException("a1"), 409),
                arguments(new ApprovalExpiredException("a1"), 410));
    }

    @ParameterizedTest(name = "{1}")
    @MethodSource("errors")
    @DisplayName("服务抛出的三种异常，各有各的状态码")
    void errorStatus(RuntimeException error, int expected) throws Exception {
        when(approvals.decide(any(), any(), anyBoolean())).thenThrow(error);
        decide("{\"approved\": true}").andExpect(status().is(expected));
    }
    // endregion errors
}
