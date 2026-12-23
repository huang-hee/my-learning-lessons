package com.mll.agentcore.web;

import com.mll.agentcore.domain.Run;
import com.mll.agentcore.service.ApiException;
import com.mll.agentcore.service.ApprovalRequest;
import com.mll.agentcore.service.CreateRunRequest;
import com.mll.agentcore.service.RunService;
import com.mll.agentcore.store.RunStore;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/** 控制器只负责 HTTP：读参数、调用业务方法、选状态码。owner 是鉴权过滤器认出的调用方。 */
@RestController
@RequestMapping("/v1/runs")
public class RunController {

    record RunBody(Run run) {}

    private final RunService service;
    private final RunStore runs;
    private final RequestBodies bodies;

    public RunController(RunService service, RunStore runs, RequestBodies bodies) {
        this.service = service;
        this.runs = runs;
        this.bodies = bodies;
    }

    // region 任务接口
    @PostMapping
    ResponseEntity<RunBody> create(
            @AuthenticationPrincipal String owner,
            @RequestHeader(name = "Idempotency-Key", required = false) String idempotencyKey,
            HttpServletRequest request) {
        RunService.CreateRunResult result = service.create(
                owner, CreateRunRequest.parse(bodies.readObject(request), idempotencyKey));
        return ResponseEntity.status(result.created() ? HttpStatus.CREATED : HttpStatus.OK)
                .body(new RunBody(result.run()));
    }

    @GetMapping("/{runId}")
    RunBody get(@AuthenticationPrincipal String owner, @PathVariable String runId) {
        return new RunBody(
                runs.find(runId, owner).orElseThrow(() -> ApiException.notFound("任务")));
    }

    @PostMapping("/{runId}/cancel")
    RunBody cancel(@AuthenticationPrincipal String owner, @PathVariable String runId) {
        return new RunBody(service.cancel(owner, runId));
    }

    @PostMapping("/{runId}/approvals/{callId}")
    RunBody approve(
            @AuthenticationPrincipal String owner,
            @PathVariable String runId,
            @PathVariable String callId,
            HttpServletRequest request) {
        // 规格要求不存在时一律 404，不管请求体是否合法，所以先查一次再读请求体
        service.requireToolCall(owner, runId, callId);
        ApprovalRequest approval = ApprovalRequest.parse(bodies.readObject(request));
        return new RunBody(service.approve(owner, runId, callId, approval));
    }
    // endregion 任务接口
}
