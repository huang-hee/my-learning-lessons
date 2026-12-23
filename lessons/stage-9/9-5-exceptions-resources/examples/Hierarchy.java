import java.io.FileNotFoundException;
import java.io.IOException;
import java.io.UncheckedIOException;
import java.sql.SQLException;
import java.util.List;

public class Hierarchy {
    public static void main(String[] args) {
        List<Class<?>> types = List.of(
                FileNotFoundException.class,
                SQLException.class,
                InterruptedException.class,
                NullPointerException.class,
                NumberFormatException.class,
                UncheckedIOException.class,
                OutOfMemoryError.class,
                StackOverflowError.class);
        for (Class<?> type : types) {
            System.out.println((isChecked(type) ? "受检    " : "非受检  ") + chain(type));
        }
    }

    // region checked
    /** 编译器就是这样判断的：既不是 RuntimeException，也不是 Error，就是受检的。 */
    static boolean isChecked(Class<?> type) {
        return !RuntimeException.class.isAssignableFrom(type) && !Error.class.isAssignableFrom(type);
    }
    // endregion checked

    static String chain(Class<?> type) {
        String name = type.getSimpleName();
        return type == Throwable.class ? name : name + " → " + chain(type.getSuperclass());
    }
}
