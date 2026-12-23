package demo;

/** 环境变量 DIGEST=refactored 时，换上重构以后的那份。 */
final class Digests {
    private Digests() {}

    static Digest of(Titles titles, Mailer mailer) {
        return "refactored".equals(System.getenv("DIGEST"))
                ? new RefactoredDigest(titles, mailer)
                : new Digest(titles, mailer);
    }
}
