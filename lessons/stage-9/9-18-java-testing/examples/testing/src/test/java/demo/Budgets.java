package demo;

/** 环境变量 BUDGET=wrong 时，换上有错的那份实现。 */
final class Budgets {
    private Budgets() {}

    static Budget of(int limit) {
        return "wrong".equals(System.getenv("BUDGET")) ? new WrongBudget(limit) : new Budget(limit);
    }
}
