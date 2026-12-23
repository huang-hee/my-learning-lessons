package demo.lazy;

import demo.nplusone.Session;
import jakarta.persistence.EntityManager;
import java.util.List;
import org.hibernate.LazyInitializationException;
import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;
import org.springframework.boot.autoconfigure.domain.EntityScan;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/** 事务结束以后，再去读还没有加载的关联。 */
@SpringBootApplication
@EntityScan(basePackageClasses = Session.class)
public class LazyMessages {
    @Service
    static class SessionService {
        private final EntityManager entities;

        SessionService(EntityManager entities) {
            this.entities = entities;
        }

        @Transactional
        public void save() {
            Session session = new Session("s1", "周报");
            session.add("帮我写周报");
            entities.persist(session);
        }

        // region entity
        /** 把实体交出去。 */
        @Transactional(readOnly = true)
        public Session entity(String id) {
            return entities.find(Session.class, id);
        }
        // endregion entity

        // region view
        record SessionView(String title, List<String> messages) {}

        /** 事务里就把要用的东西取齐，交出去的是普通的 record。 */
        @Transactional(readOnly = true)
        public SessionView view(String id) {
            Session session = entities.find(Session.class, id);
            List<String> messages =
                    session.getMessages().stream().map(m -> m.getContent()).toList();
            return new SessionView(session.getTitle(), messages);
        }
        // endregion view
    }

    public static void main(String[] args) {
        try (var app = SpringApplication.run(LazyMessages.class, args)) {
            SessionService service = app.getBean(SessionService.class);
            service.save();
            Session session = service.entity("s1");
            System.out.println("① 标题：" + session.getTitle());
            try {
                System.out.println(session.getMessages().size());
            } catch (LazyInitializationException e) {
                System.out.println("   消息：" + e.getClass().getSimpleName());
                System.out.println("   " + e.getMessage());
            }
            System.out.println("② " + service.view("s1"));
        }
    }
}
