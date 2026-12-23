package mini;

import java.net.URL;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.stream.Stream;

/** 迷你容器：扫描、按构造器参数递归创建、每个类只留一个实例。 */
public class MiniContainer {
    private final List<Class<?>> components = new ArrayList<>();
    private final Map<Class<?>, Object> singletons = new HashMap<>();

    // region scan
    /** 找出某个包里全部贴了 @Component 的类。只记下类，还不创建对象。 */
    public MiniContainer(String packageName) throws Exception {
        ClassLoader loader = MiniContainer.class.getClassLoader();
        URL url = loader.getResource(packageName.replace('.', '/'));
        Path dir = Path.of(url.toURI());
        try (Stream<Path> files = Files.list(dir)) {
            for (Path file : files.sorted().toList()) {
                String name = file.getFileName().toString();
                if (!name.endsWith(".class")) continue;
                String simple = name.replace(".class", "");
                Class<?> type = loader.loadClass(packageName + "." + simple);
                if (type.isAnnotationPresent(Component.class)) {
                    components.add(type);
                }
            }
        }
    }
    // endregion scan

    // region get
    public <T> T get(Class<T> type) throws Exception {
        for (Class<?> component : components) {
            if (type.isAssignableFrom(component)) {
                return type.cast(create(component));
            }
        }
        String name = type.getSimpleName();
        throw new IllegalStateException("没有组件：" + name);
    }

    private Object create(Class<?> component) throws Exception {
        Object existing = singletons.get(component);
        if (existing != null) return existing;

        var constructor = component.getDeclaredConstructors()[0];
        List<Object> arguments = new ArrayList<>();
        for (Class<?> parameter : constructor.getParameterTypes()) {
            arguments.add(get(parameter)); // 依赖也是组件，先把它创建出来
        }
        Object created = constructor.newInstance(arguments.toArray());
        singletons.put(component, created);
        System.out.println("创建了 " + component.getSimpleName());
        return created;
    }
    // endregion get
}
