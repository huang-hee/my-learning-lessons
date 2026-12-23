package demo;

import java.util.List;
import java.util.Map;
import org.springframework.beans.factory.NoUniqueBeanDefinitionException;
import org.springframework.beans.factory.UnsatisfiedDependencyException;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.context.annotation.AnnotationConfigApplicationContext;
import org.springframework.context.annotation.Primary;
import org.springframework.core.annotation.Order;
import org.springframework.stereotype.Component;

/** 同一个接口有两个实现时，容器怎么选。 */
public class Candidates {
    // region models
    interface ModelClient {}

    @Component("fast")
    @Order(2)
    static class FastModel implements ModelClient {}

    @Component("smart")
    @Order(1)
    static class SmartModel implements ModelClient {}
    // endregion models

    // region ambiguous
    @Component
    static class Planner {
        Planner(ModelClient client) {}
    }
    // endregion ambiguous

    // region resolve
    @Component
    static class ByName {
        ByName(ModelClient smart) { // 参数名和 Bean 名一致
            print("参数名 smart：", smart);
        }
    }

    @Component
    static class ByQualifier {
        ByQualifier(@Qualifier("fast") ModelClient client) {
            print("@Qualifier(\"fast\")：", client);
        }
    }

    @Component
    static class All {
        All(List<ModelClient> list, Map<String, ModelClient> byName) {
            for (ModelClient client : list) print("List 里有 ", client);
            System.out.println("Map 的键：" + byName.keySet());
        }
    }
    // endregion resolve

    // region primary
    @Primary
    @Component("default")
    static class DefaultModel implements ModelClient {}
    // endregion primary

    static void print(String label, ModelClient client) {
        System.out.println(label + client.getClass().getSimpleName());
    }

    public static void main(String[] args) {
        try (var context =
                new AnnotationConfigApplicationContext(FastModel.class, SmartModel.class, Planner.class)) {
            System.out.println("不会走到这里");
        } catch (UnsatisfiedDependencyException e) {
            if (e.getCause() instanceof NoUniqueBeanDefinitionException cause) System.out.println(cause.getMessage());
        }
        new AnnotationConfigApplicationContext(
                        FastModel.class, SmartModel.class, ByName.class, ByQualifier.class, All.class)
                .close();
        try (var context =
                new AnnotationConfigApplicationContext(FastModel.class, SmartModel.class, DefaultModel.class)) {
            print("有 @Primary：", context.getBean(ModelClient.class));
        }
    }
}
