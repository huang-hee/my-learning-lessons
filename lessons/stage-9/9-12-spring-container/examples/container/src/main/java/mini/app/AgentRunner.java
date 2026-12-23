package mini.app;

import mini.Component;

@Component
public class AgentRunner {
    private final SearchTool search;
    private final NoteStore notes;

    public AgentRunner(SearchTool search, NoteStore notes) {
        this.search = search;
        this.notes = notes;
    }

    public String answer(String word) {
        return "找到：" + search.run(word);
    }
}
