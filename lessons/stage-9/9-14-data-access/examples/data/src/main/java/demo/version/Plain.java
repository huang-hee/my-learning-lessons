package demo.version;

import jakarta.persistence.Entity;
import jakarta.persistence.Id;

/** 没有版本号。 */
@Entity
class Plain {
    @Id
    String id;

    String title;
    String tag;

    @Override
    public String toString() {
        return "title=" + title + "，tag=" + tag;
    }
}
