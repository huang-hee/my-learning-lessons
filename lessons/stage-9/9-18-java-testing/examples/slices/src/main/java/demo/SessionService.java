package demo;

import org.springframework.stereotype.Service;

@Service
public class SessionService {
    private final SessionRepository sessions;

    public SessionService(SessionRepository sessions) {
        this.sessions = sessions;
    }

    public String title(String id) {
        return sessions.findById(id).map(Session::getTitle).orElse("未命名");
    }
}
