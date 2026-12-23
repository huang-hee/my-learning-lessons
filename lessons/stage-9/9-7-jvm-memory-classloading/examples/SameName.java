import java.io.IOException;
import java.io.InputStream;

/** 同一份字节码，两个加载器各加载一次，得到两个类。 */
public class SameName {
    public static class Note {}

    // region loader
    static class CopyLoader extends ClassLoader {
        CopyLoader(String name) {
            super(name, SameName.class.getClassLoader());
        }

        Class<?> copy(Class<?> type) throws IOException {
            String file = type.getName().replace('.', '/') + ".class";
            try (InputStream in = getResourceAsStream(file)) {
                byte[] bytes = in.readAllBytes();
                return defineClass(type.getName(), bytes, 0, bytes.length);
            }
        }
    }
    // endregion loader

    public static void main(String[] args) throws Exception {
        // region compare
        Class<?> copied = new CopyLoader("插件").copy(Note.class);
        Object note = copied.getDeclaredConstructor().newInstance();
        System.out.println("名字相同：" + copied.getName().equals(Note.class.getName()));
        System.out.println("是同一个类：" + (copied == Note.class));
        System.out.println("instanceof：" + (note instanceof Note));
        // endregion compare
        // region cast
        try {
            Note same = (Note) note;
            System.out.println(same);
        } catch (ClassCastException error) {
            System.out.println(error.getMessage());
        }
        // endregion cast
    }
}
