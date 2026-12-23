import java.util.List;

class Erased<T> {
    // region code
    T create() {
        return new T();
    }

    T[] createMany() {
        return new T[10];
    }

    boolean check(Object value) {
        return value instanceof List<String>;
    }

    void use(List<String> names) {}

    void use(List<Integer> counts) {}

    static T shared;
    // endregion code
}
