package demo;

// region budget
/** 一次运行能用的 token 数。 */
public class Budget {
    private final int limit;
    private int used;

    public Budget(int limit) {
        this.limit = limit;
    }

    /** 够就用掉，返回 true；不够就什么也不做，返回 false。 */
    public boolean tryUse(int tokens) {
        if (tokens <= 0) throw new IllegalArgumentException("tokens 要大于 0");
        if (exceeds(used + tokens, limit)) return false;
        used += tokens;
        return true;
    }

    public int left() {
        return limit - used;
    }

    protected boolean exceeds(int total, int limit) {
        return total > limit;
    }
}
// endregion budget
