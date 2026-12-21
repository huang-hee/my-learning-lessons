package mll.enterprise;

final class EnterpriseProblem extends RuntimeException {
    private final int status;

    EnterpriseProblem(int status, String message) {
        super(message);
        this.status = status;
    }

    int status() {
        return status;
    }
}
