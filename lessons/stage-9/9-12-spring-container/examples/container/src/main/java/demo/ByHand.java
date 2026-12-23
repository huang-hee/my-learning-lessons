package demo;

import java.nio.file.Path;
import java.util.List;

/** 不用容器，自己按顺序创建对象。 */
public class ByHand {
    record NoteStore(Path file) {}

    interface Tool {}

    record SaveTool(NoteStore notes) implements Tool {}

    // region inside
    static class FixedSearchTool implements Tool {
        private final NoteStore notes = new NoteStore(Path.of("notes.txt"));
    }
    // endregion inside

    // region outside
    static class SearchTool implements Tool {
        private final NoteStore notes;

        SearchTool(NoteStore notes) {
            this.notes = notes;
        }
    }
    // endregion outside

    record AgentRunner(List<Tool> tools) {}

    public static void main(String[] args) {
        // region assemble
        var store = new NoteStore(Path.of("notes.txt"));
        var search = new SearchTool(store);
        var save = new SaveTool(store);
        var runner = new AgentRunner(List.of(search, save));
        // endregion assemble
        System.out.println(runner.tools().size() + " 个工具，共用一个存储：" + (search.notes == save.notes()));
        System.out.println("自己创建的是另一个：" + (new FixedSearchTool().notes != store));
    }
}
