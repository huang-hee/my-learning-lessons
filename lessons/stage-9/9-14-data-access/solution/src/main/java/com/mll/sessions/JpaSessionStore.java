package com.mll.sessions;

// region imports
import jakarta.persistence.EntityManager;
import java.time.Instant;
import java.util.List;
import org.springframework.orm.ObjectOptimisticLockingFailureException;
import org.springframework.stereotype.Repository;
import org.springframework.transaction.annotation.Transactional;
// endregion imports

@Repository
public class JpaSessionStore implements SessionStore {
    // region basic
    private final SessionRepository sessions;
    private final EntityManager entities;

    public JpaSessionStore(SessionRepository sessions, EntityManager entities) {
        this.sessions = sessions;
        this.entities = entities;
    }

    @Override
    @Transactional
    public void create(String id, String ownerId, String title, Instant now) {
        entities.persist(new SessionEntity(id, ownerId, title, now));
    }

    @Override
    @Transactional
    public void append(String sessionId, Message message) {
        if (sessions.touch(sessionId, message.createdAt()) == 0) {
            throw new SessionNotFoundException(sessionId);
        }
        // 只要一个引用填外键，不用把会话查出来
        SessionEntity session = sessions.getReferenceById(sessionId);
        entities.persist(new MessageEntity(session, message));
    }
    // endregion basic

    // region detail
    @Override
    @Transactional(readOnly = true)
    public SessionDetail detail(String id) {
        SessionEntity session = sessions.findWithMessagesById(id)
                .orElseThrow(() -> new SessionNotFoundException(id));
        List<Message> messages = session.getMessages().stream()
                .map(MessageEntity::toMessage)
                .toList();
        return new SessionDetail(
                session.getId(),
                session.getOwnerId(),
                session.getTitle(),
                session.getVersion(),
                session.getUpdatedAt(),
                messages);
    }
    // endregion detail

    // region list
    @Override
    @Transactional(readOnly = true)
    public List<SessionSummary> list(SessionFilter filter) {
        return sessions.list(filter.ownerId(), filter.keyword(), filter.limit());
    }
    // endregion list

    // region rename
    @Override
    @Transactional
    public int rename(String id, int expectedVersion, String title) {
        SessionEntity session = sessions.findById(id)
                .orElseThrow(() -> new SessionNotFoundException(id));
        // 读出来的时候就已经不是那个版本了
        if (session.getVersion() != expectedVersion) {
            throw new SessionConflictException(id);
        }
        session.setTitle(title);
        try {
            // 马上执行 update，冲突才会在这里抛出来
            sessions.flush();
        } catch (ObjectOptimisticLockingFailureException e) {
            throw new SessionConflictException(id);
        }
        return session.getVersion();
    }
    // endregion rename
}
