package demo.mybatis;

import java.util.List;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Select;

@Mapper
interface SessionMapper {
    record Session(String id, String ownerId, String title) {}

    // region two
    @Select("select * from sessions where owner_id = #{ownerId}")
    List<Session> byOwner(String ownerId);

    @Select("select * from sessions where owner_id = '${ownerId}'")
    List<Session> byOwnerUnsafe(String ownerId);
    // endregion two

    // region search
    @Select("""
            <script>
            select * from sessions
            <where>
              <if test="ownerId != null">and owner_id = #{ownerId}</if>
              <if test="keyword != null">and position(#{keyword} in title) > 0</if>
            </where>
            order by id
            </script>
            """)
    List<Session> search(String ownerId, String keyword);
    // endregion search
}
