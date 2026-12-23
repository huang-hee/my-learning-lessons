package demo.version;

import jakarta.persistence.Entity;
import jakarta.persistence.Id;
import jakarta.persistence.Version;

@Entity
class Versioned {
    @Id
    String id;

    String title;
    String tag;

    // region version
    @Version
    Integer version;
    // endregion version

    @Override
    public String toString() {
        return "title=" + title + "，tag=" + tag + "，version=" + version;
    }
}
