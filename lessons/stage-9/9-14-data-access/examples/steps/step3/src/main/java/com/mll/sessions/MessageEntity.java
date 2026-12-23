package com.mll.sessions;

import jakarta.persistence.Entity;
import jakarta.persistence.FetchType;
import jakarta.persistence.Id;
import jakarta.persistence.ManyToOne;
import jakarta.persistence.Table;
import java.time.Instant;

/** messages 表的一行。 */
@Entity
@Table(name = "messages")
public class MessageEntity {
    @Id
    private String id;

    /** 对应 session_id 列。 */
    @ManyToOne(fetch = FetchType.LAZY)
    private SessionEntity session;

    private String role;
    private String content;
    private Instant createdAt;

    /** Hibernate 创建对象时用。 */
    protected MessageEntity() {}

    public MessageEntity(SessionEntity session, Message message) {
        this.id = message.id();
        this.session = session;
        this.role = message.role();
        this.content = message.content();
        this.createdAt = message.createdAt();
    }

    public Message toMessage() {
        return new Message(id, role, content, createdAt);
    }
}
