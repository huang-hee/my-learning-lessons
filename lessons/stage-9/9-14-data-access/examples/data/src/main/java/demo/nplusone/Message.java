package demo.nplusone;

import jakarta.persistence.Entity;
import jakarta.persistence.FetchType;
import jakarta.persistence.Id;
import jakarta.persistence.ManyToOne;
import jakarta.persistence.Table;

@Entity
@Table(name = "messages")
public class Message {
    @Id
    private String id;

    @ManyToOne(fetch = FetchType.LAZY)
    private Session session;

    private String content;

    protected Message() {}

    public Message(String id, Session session, String content) {
        this.id = id;
        this.session = session;
        this.content = content;
    }

    public String getContent() {
        return content;
    }
}
