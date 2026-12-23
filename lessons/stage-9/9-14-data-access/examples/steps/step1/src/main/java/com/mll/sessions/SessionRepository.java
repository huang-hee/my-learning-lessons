package com.mll.sessions;

import org.springframework.data.jpa.repository.JpaRepository;

/** 只写接口，实现由 Spring Data 在启动时生成。 */
public interface SessionRepository extends JpaRepository<SessionEntity, String> {
}
