import java.nio.charset.StandardCharsets;
import java.util.HexFormat;
import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;

/** 同一份数据，换一种写法，签名还一样吗。运行：java examples/RawBody.java */
public class RawBody {
    // #region sign
    static String sign(String timestamp, String body) throws Exception {
        Mac mac = Mac.getInstance("HmacSHA256");
        mac.init(new SecretKeySpec("demo-key".getBytes(StandardCharsets.UTF_8), "HmacSHA256"));
        mac.update((timestamp + ".").getBytes(StandardCharsets.UTF_8));
        return HexFormat.of().formatHex(mac.doFinal(body.getBytes(StandardCharsets.UTF_8)));
    }
    // #endregion sign

    static void show(String name, String timestamp, String body) throws Exception {
        System.out.println(name + sign(timestamp, body).substring(0, 16) + "…");
    }

    public static void main(String[] args) throws Exception {
        // #region compare
        show("收到的原文　　　", "1800000000", "{\"ticketId\": \"WO-1001\", \"decision\": \"APPROVED\"}");
        show("解析后再生成　　", "1800000000", "{\"ticketId\":\"WO-1001\",\"decision\":\"APPROVED\"}");
        show("字段换了顺序　　", "1800000000", "{\"decision\": \"APPROVED\", \"ticketId\": \"WO-1001\"}");
        show("只改了时间戳　　", "1800000001", "{\"ticketId\": \"WO-1001\", \"decision\": \"APPROVED\"}");
        // #endregion compare
    }
}
