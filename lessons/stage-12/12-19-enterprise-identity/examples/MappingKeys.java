import java.util.HashMap;
import java.util.Map;

/** 用什么当映射表的键。运行：java examples/MappingKeys.java */
public class MappingKeys {
    record Scope(String tenantId, String subjectId, String workspaceId) {}

    record Key(Scope scope, String kind, String localId) {}

    public static void main(String[] args) {
        var shanghai = new Scope("travel", "lin", "shanghai");
        var beijing = new Scope("travel", "lin", "beijing");

        // #region local-only
        Map<String, String> byLocalId = new HashMap<>();
        byLocalId.put("WO-1001", "INC-123");
        byLocalId.put("WO-1001", "INC-124");
        System.out.println("只用本地编号：上海的 WO-1001 → " + byLocalId.get("WO-1001"));
        // #endregion local-only

        // #region joined
        Map<String, String> byText = new HashMap<>();
        byText.put("travel" + "-" + "cn-lin", "租户 travel，用户 cn-lin");
        byText.put("travel-cn" + "-" + "lin", "租户 travel-cn，用户 lin");
        System.out.println("拼成字符串：存了两个人，表里有 " + byText.size() + " 条：" + byText.values());
        // #endregion joined

        // #region record
        Map<Key, String> byRecord = new HashMap<>();
        byRecord.put(new Key(shanghai, "ISSUE", "WO-1001"), "INC-123");
        byRecord.put(new Key(beijing, "ISSUE", "WO-1001"), "INC-124");
        var sameFields = new Key(new Scope("travel", "lin", "shanghai"), "ISSUE", "WO-1001");
        System.out.println("用 record：上海的 WO-1001 → " + byRecord.get(sameFields) + "，表里有 " + byRecord.size() + " 条");
        // #endregion record
    }
}
