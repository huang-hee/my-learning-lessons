package demo.nplusone;

import jakarta.persistence.CascadeType;
import jakarta.persistence.Entity;
import jakarta.persistence.Id;
import jakarta.persistence.OneToMany;
import jakarta.persistence.Table;
import java.util.ArrayList;
import java.util.List;

@Entity
@Table(name = "sessions")
public class Session {
    @Id
    private String id;

    private String title;

    // region messages
    @OneToMany(mappedBy = "session", cascade = CascadeType.PERSIST)
    private List<Message> messages = new ArrayList<>();
    // endregion messages

    protected Session() {}

    public Session(String id, String title) {
        this.id = id;
        this.title = title;
    }

    public void add(String content) {
        messages.add(new Message(id + "-" + messages.size(), this, content));
    }

    public String getTitle() {
        return title;
    }

    public List<Message> getMessages() {
        return messages;
    }
}
