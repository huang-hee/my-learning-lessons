class MissingCase {
    sealed interface Decision permits Approved, Rejected, Delegated {}

    record Approved(String by) implements Decision {}

    record Rejected(String by, String reason) implements Decision {}

    record Delegated(String to) implements Decision {}

    static String describe(Decision decision) {
        return switch (decision) {
            case Approved approved -> approved.by() + " 批准了";
            case Rejected rejected -> rejected.by() + " 拒绝了";
        };
    }
}

final class Intruder implements MissingCase.Decision {}
