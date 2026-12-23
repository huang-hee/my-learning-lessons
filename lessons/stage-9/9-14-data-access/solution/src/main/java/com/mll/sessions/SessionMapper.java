package com.mll.sessions;

// region imports
import java.time.Instant;
import java.util.List;
import org.apache.ibatis.annotations.Insert;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Select;
import org.apache.ibatis.annotations.Update;
// endregion imports

/** 每个方法对应一条 SQL，实现由 MyBatis 在启动时生成。 */
@Mapper
public interface SessionMapper {
    // region basic
    /** 会话表的一行。 */
    record Row(
            String id, String ownerId, String title, int version, Instant updatedAt) {}

    @Insert("""
            insert into sessions (id, owner_id, title, created_at, updated_at)
            values (#{id}, #{ownerId}, #{title}, #{now}, #{now})
            """)
    void insert(String id, String ownerId, String title, Instant now);

    @Update("update sessions set updated_at = #{now} where id = #{id}")
    int touch(String id, Instant now);

    @Insert("""
            insert into messages (id, session_id, role, content, created_at)
            values (#{m.id}, #{sessionId}, #{m.role}, #{m.content}, #{m.createdAt})
            """)
    void insertMessage(String sessionId, Message m);

    /** 查不到时返回 null。 */
    @Select("""
            select id, owner_id, title, version, updated_at
            from sessions where id = #{id}
            """)
    Row find(String id);

    @Select("""
            select id, role, content, created_at
            from messages where session_id = #{sessionId}
            order by created_at, id
            """)
    List<Message> messages(String sessionId);
    // endregion basic

    // region list
    /** SQL 在 mapper/SessionMapper.xml 里。 */
    List<SessionSummary> list(SessionFilter filter);
    // endregion list

    // region rename
    /** 版本号对得上才改。返回改了几行。 */
    @Update("""
            update sessions set title = #{title}, version = version + 1
            where id = #{id} and version = #{expectedVersion}
            """)
    int rename(String id, int expectedVersion, String title);
    // endregion rename
}
