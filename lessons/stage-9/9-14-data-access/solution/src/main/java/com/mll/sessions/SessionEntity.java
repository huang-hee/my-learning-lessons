package com.mll.sessions;

import jakarta.persistence.Entity;
import jakarta.persistence.Id;
import jakarta.persistence.OneToMany;
import jakarta.persistence.OrderBy;
import jakarta.persistence.Table;
import jakarta.persistence.Version;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;

/** sessions 表的一行。 */
@Entity
@Table(name = "sessions")
public class SessionEntity {
    @Id
    private String id;

    private String ownerId;
    private String title;
    private Instant createdAt;
    private Instant updatedAt;

    // region fields
    /** 每次修改由 Hibernate 加 1。用 Integer：null 表示还没有存过。 */
    @Version
    private Integer version;

    /** 用到时才查，由 MessageEntity.session 决定属于哪个会话。 */
    @OneToMany(mappedBy = "session")
    @OrderBy("createdAt, id")
    private List<MessageEntity> messages = new ArrayList<>();
    // endregion fields

    /** Hibernate 创建对象时用。 */
    protected SessionEntity() {}

    public SessionEntity(String id, String ownerId, String title, Instant now) {
        this.id = id;
        this.ownerId = ownerId;
        this.title = title;
        this.createdAt = now;
        this.updatedAt = now;
    }

    public String getId() {
        return id;
    }

    public String getOwnerId() {
        return ownerId;
    }

    public String getTitle() {
        return title;
    }

    public void setTitle(String title) {
        this.title = title;
    }

    public Instant getUpdatedAt() {
        return updatedAt;
    }

    // region getters
    public Integer getVersion() {
        return version;
    }

    public List<MessageEntity> getMessages() {
        return messages;
    }
    // endregion getters
}
