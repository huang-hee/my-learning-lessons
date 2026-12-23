package com.mll.sessions;

import jakarta.persistence.Entity;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import java.time.Instant;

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
}
