package mini;

import mini.app.AgentRunner;
import mini.app.NoteStore;

public class MiniMain {
    public static void main(String[] args) throws Exception {
        // region use
        MiniContainer container = new MiniContainer("mini.app");
        AgentRunner runner = container.get(AgentRunner.class);
        System.out.println(runner.answer("预算"));

        NoteStore first = container.get(NoteStore.class);
        NoteStore second = container.get(NoteStore.class);
        System.out.println("两次拿到同一个 NoteStore：" + (first == second));
        // endregion use
    }
}
