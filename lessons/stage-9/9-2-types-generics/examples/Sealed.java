class Sealed {
    // region types
    sealed interface Decision permits Approved, Rejected, Pending {}

    record Approved(String by) implements Decision {}

    record Rejected(String by, String reason) implements Decision {}

    enum Pending implements Decision {
        WAITING,
        EXPIRED
    }
    // endregion types

    // region describe
    static String describe(Decision decision) {
        return switch (decision) {
            case Approved approved -> approved.by() + " 批准了";
            case Rejected(String by, String reason) when reason.isBlank() ->
                    by + " 拒绝了，没写原因";
            case Rejected(String by, var reason) ->
                    by + " 拒绝了：" + reason;
            case Pending.WAITING -> "等待处理";
            case Pending.EXPIRED -> "已过期";
        };
    }
    // endregion describe

    public static void main(String[] args) {
        Decision[] all = {
            new Approved("小明"), new Rejected("小红", ""), new Rejected("小红", "超标"), Pending.WAITING, Pending.EXPIRED,
        };
        for (Decision decision : all) System.out.println(describe(decision));
    }
}
