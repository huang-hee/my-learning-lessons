package com.mll.sessions;

// region imports
import java.time.Instant;
import java.util.List;
import java.util.Optional;
import org.springframework.data.jpa.repository.EntityGraph;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
// endregion imports

/** 只写接口，实现由 Spring Data 在启动时生成。 */
public interface SessionRepository extends JpaRepository<SessionEntity, String> {
    // region detail
    /** 会话和消息用一条 SQL 查出来。 */
    @EntityGraph(attributePaths = "messages")
    Optional<SessionEntity> findWithMessagesById(String id);

    /** 直接执行 update，不经过实体，所以版本号不变。返回改了几行。 */
    @Modifying
    @Query("update SessionEntity s set s.updatedAt = :now where s.id = :id")
    int touch(String id, Instant now);
    // endregion detail

    // region list
    @Query("""
            select new com.mll.sessions.SessionSummary(
                s.id, s.title, s.version, s.updatedAt, last.content)
            from SessionEntity s
            left join lateral (
                select m.content as content
                from MessageEntity m
                where m.session = s
                order by m.createdAt desc, m.id desc
                limit 1
            ) last on true
            where (:ownerId is null or s.ownerId = :ownerId)
              and (:keyword is null
                or locate(cast(:keyword as string), s.title) > 0)
            order by s.updatedAt desc, s.id desc
            limit :limit
            """)
    List<SessionSummary> list(String ownerId, String keyword, int limit);
    // endregion list
}
