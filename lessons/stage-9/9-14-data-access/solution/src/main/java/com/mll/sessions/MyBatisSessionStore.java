package com.mll.sessions;

// region imports
import java.time.Instant;
import java.util.List;
import org.springframework.stereotype.Repository;
import org.springframework.transaction.annotation.Transactional;
// endregion imports

@Repository
public class MyBatisSessionStore implements SessionStore {
    // region basic
    private final SessionMapper mapper;

    public MyBatisSessionStore(SessionMapper mapper) {
        this.mapper = mapper;
    }

    @Override
    public void create(String id, String ownerId, String title, Instant now) {
        mapper.insert(id, ownerId, title, now);
    }

    @Override
    @Transactional
    public void append(String sessionId, Message message) {
        if (mapper.touch(sessionId, message.createdAt()) == 0) {
            throw new SessionNotFoundException(sessionId);
        }
        mapper.insertMessage(sessionId, message);
    }

    @Override
    @Transactional(readOnly = true)
    public SessionDetail detail(String id) {
        SessionMapper.Row row = mapper.find(id);
        if (row == null) {
            throw new SessionNotFoundException(id);
        }
        return new SessionDetail(
                row.id(),
                row.ownerId(),
                row.title(),
                row.version(),
                row.updatedAt(),
                mapper.messages(id));
    }
    // endregion basic

    // region list
    @Override
    public List<SessionSummary> list(SessionFilter filter) {
        return mapper.list(filter);
    }
    // endregion list

    // region rename
    @Override
    @Transactional
    public int rename(String id, int expectedVersion, String title) {
        if (mapper.rename(id, expectedVersion, title) == 1) {
            return expectedVersion + 1;
        }
        // 一行也没改：要么会话不存在，要么版本号对不上
        if (mapper.find(id) == null) {
            throw new SessionNotFoundException(id);
        }
        throw new SessionConflictException(id);
    }
    // endregion rename
}
