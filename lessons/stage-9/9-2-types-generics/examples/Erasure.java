import java.util.ArrayList;
import java.util.List;

class Erasure {
    // region box
    static class Box<T extends Comparable<T>> {
        private T value;

        void set(T value) {
            this.value = value;
        }

        T get() {
            return value;
        }
    }
    // endregion box

    // region bridge
    static class NameBox extends Box<String> {
        @Override
        void set(String value) {
            super.set(value.strip());
        }
    }
    // endregion bridge

    // region read
    static int length(Box<String> box) {
        return box.get().length();
    }
    // endregion read

    public static void main(String[] args) throws Exception {
        // region same-class
        List<String> names = new ArrayList<>();
        List<Integer> counts = new ArrayList<>();
        System.out.println(names.getClass() == counts.getClass());
        System.out.println(names.getClass());
        // endregion same-class

        // region signature
        var length = Erasure.class.getDeclaredMethod("length", Box.class);
        System.out.println(length.getParameterTypes()[0]);
        System.out.println(length.getGenericParameterTypes()[0]);
        // endregion signature

        NameBox box = new NameBox();
        box.set(" claude ");
        System.out.println(length(box));
        for (var method : NameBox.class.getDeclaredMethods()) {
            System.out.println(method + (method.isBridge() ? "  <- 桥方法" : ""));
        }
    }
}
