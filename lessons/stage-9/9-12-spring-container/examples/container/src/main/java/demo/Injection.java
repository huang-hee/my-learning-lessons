package demo;

import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.context.annotation.AnnotationConfigApplicationContext;
import org.springframework.stereotype.Component;

/** 构造器注入和字段注入，在构造器里、在容器外面各是什么样。 */
public class Injection {
    @Component
    static class NoteStore {}

    // region constructor
    @Component
    static class ByConstructor {
        private final NoteStore notes; // 能写 final

        ByConstructor(NoteStore notes) {
            this.notes = notes;
            System.out.println("构造器注入，构造器里：" + (notes != null));
        }
    }
    // endregion constructor

    // region field
    @Component
    static class ByField {
        @Autowired private NoteStore notes; // 容器用反射写进来，不能写 final

        ByField() {
            System.out.println("字段注入，构造器里：" + (notes != null));
        }

        boolean ready() {
            return notes != null;
        }
    }
    // endregion field

    public static void main(String[] args) {
        try (var context =
                new AnnotationConfigApplicationContext(NoteStore.class, ByConstructor.class, ByField.class)) {
            System.out.println("字段注入，容器里取出来：" + context.getBean(ByField.class).ready());
        }
        // region outside
        System.out.println("字段注入，自己 new 出来：" + new ByField().ready());
        // new ByConstructor() 编译不过，少了参数
        // endregion outside
    }
}
