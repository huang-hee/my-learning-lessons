package demo;

/** 有错的一份：正好用完也说不够。 */
public class WrongBudget extends Budget {
    public WrongBudget(int limit) {
        super(limit);
    }

    // region wrong
    @Override
    protected boolean exceeds(int total, int limit) {
        return total >= limit;
    }
    // endregion wrong
}
