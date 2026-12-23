package demo.nplusone;

import java.util.List;
import org.springframework.data.domain.Limit;
import org.springframework.data.jpa.repository.EntityGraph;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;

interface Sessions extends JpaRepository<Session, String> {
    // region queries
    @Query("select s from Session s")
    List<Session> all();

    @Query("select s from Session s left join fetch s.messages")
    List<Session> allWithJoinFetch();

    @EntityGraph(attributePaths = "messages")
    @Query("select s from Session s")
    List<Session> allWithEntityGraph();
    // endregion queries

    // region limit
    @Query("select s from Session s left join fetch s.messages")
    List<Session> firstWithJoinFetch(Limit limit);
    // endregion limit
}
