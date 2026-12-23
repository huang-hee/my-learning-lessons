package demo;

import org.springframework.beans.factory.config.BeanDefinition;
import org.springframework.beans.factory.config.ConfigurableListableBeanFactory;
import org.springframework.context.annotation.AnnotationConfigApplicationContext;
import org.springframework.stereotype.Component;

/** 先登记 Bean 定义，refresh 时才创建对象。 */
public class Definitions {
    // region beans
    @Component
    static class NoteStore {
        NoteStore() {
            System.out.println("  创建 NoteStore");
        }
    }

    @Component
    static class SearchTool {
        SearchTool(NoteStore notes) {
            System.out.println("  创建 SearchTool");
        }
    }
    // endregion beans

    public static void main(String[] args) {
        // region refresh
        var context = new AnnotationConfigApplicationContext();
        context.register(SearchTool.class, NoteStore.class);
        System.out.println("登记之后：");
        ConfigurableListableBeanFactory factory = context.getBeanFactory();
        for (String name : factory.getBeanDefinitionNames()) {
            if (name.startsWith("org.")) continue; // 容器自己用的
            BeanDefinition definition = factory.getBeanDefinition(name);
            System.out.println("  " + name + "：" + definition.getScope());
        }

        System.out.println("refresh：");
        context.refresh();
        Object byType = context.getBean(NoteStore.class);
        Object byName = context.getBean("definitions.NoteStore");
        System.out.println("按类型和按名字取到同一个：" + (byType == byName));
        // endregion refresh
        context.close();
    }
}
