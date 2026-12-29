import java.time.Duration;
import java.time.Instant;
import java.util.function.Predicate;

/** 每 7 秒推送一次，连着 10 分钟，看三种用令牌的办法。时间是模拟的。运行：java examples/TokenCache.java */
public class TokenCache {
    record Token(int number, Instant expiresAt) {}

    static final Instant START = Instant.parse("2026-01-01T00:00:00Z");
    /** 请求从发出到企业系统检查令牌，中间要花的时间 */
    static final Duration ON_THE_WAY = Duration.ofSeconds(2);

    // #region simulate
    /** stillGood：手里这张还能不能用。返回一行统计。 */
    static String simulate(Predicate<Duration> stillGood) {
        Token token = null;
        int exchanged = 0;
        int rejected = 0;
        for (int second = 0; second < 600; second += 7) {
            Instant now = START.plusSeconds(second);
            if (token == null || !stillGood.test(Duration.between(now, token.expiresAt()))) {
                token = new Token(++exchanged, now.plusSeconds(120));
            }
            Instant checkedAt = now.plus(ON_THE_WAY);
            if (!checkedAt.isBefore(token.expiresAt())) rejected++;
        }
        return "换令牌 " + exchanged + " 次，被企业系统拒绝 " + rejected + " 次";
    }
    // #endregion simulate

    public static void main(String[] args) {
        // #region compare
        System.out.println("推送 86 次，令牌有效 120 秒");
        System.out.println("每次都换新的　　　　　" + simulate(left -> false));
        System.out.println("用到到期那一刻　　　　" + simulate(left -> left.isPositive()));
        System.out.println("剩余不到 30 秒就换　　" + simulate(left -> left.compareTo(Duration.ofSeconds(30)) > 0));
        // #endregion compare
    }
}
