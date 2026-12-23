package com.mll.agentcore.domain;

import com.fasterxml.jackson.annotation.JsonIgnore;

/** 一次任务。owner 是调用方密钥的哈希，requestHash 用来比较幂等请求，两者都不对外返回。 */
public record Run(
        String id,
        @JsonIgnore String owner,
        String sessionId,
        RunStatus status,
        String input,
        String output,
        RunError error,
        long lastSeq,
        int steps,
        @JsonIgnore String requestHash,
        String createdAt,
        String updatedAt,
        String endedAt) {}
