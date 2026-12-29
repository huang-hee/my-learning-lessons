package com.mll.outbox;

import java.io.IOException;
import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.URI;
import java.util.List;

/** 用户填写的投递地址能不能用。 */
public final class TargetPolicy {
    /** 域名 → 全部 IP。正式运行传 host -> List.of(InetAddress.getAllByName(host))。 */
    @FunctionalInterface
    public interface Resolver {
        List<InetAddress> resolve(String host) throws IOException;
    }

    // #region 不许连的网段
    /** IPv4 里不属于公网的网段：起点、前缀长度。 */
    private static final int[][] BLOCKED_V4 = {
        {0x00000000, 8},  // 0.0.0.0/8       本机
        {0x0A000000, 8},  // 10.0.0.0/8      私有网段
        {0x64400000, 10}, // 100.64.0.0/10   运营商内网
        {0x7F000000, 8},  // 127.0.0.0/8     回环
        {0xA9FE0000, 16}, // 169.254.0.0/16  链路本地，云主机的元数据接口在这里
        {0xAC100000, 12}, // 172.16.0.0/12   私有网段
        {0xC0000000, 24}, // 192.0.0.0/24    协议保留
        {0xC0000200, 24}, // 192.0.2.0/24    文档示例
        {0xC0A80000, 16}, // 192.168.0.0/16  私有网段
        {0xC6120000, 15}, // 198.18.0.0/15   性能测试
        {0xC6336400, 24}, // 198.51.100.0/24 文档示例
        {0xCB007100, 24}, // 203.0.113.0/24  文档示例
        {0xE0000000, 3},  // 224.0.0.0/3     组播和保留
    };
    // #endregion 不许连的网段

    private final Resolver resolver;

    public TargetPolicy(Resolver resolver) {
        this.resolver = resolver;
    }

    // #region 检查地址
    /** 地址可用时返回它的 IP，之后就连这些 IP，不再解析一次。不可用时抛出 IOException。 */
    public List<InetAddress> check(URI target) throws IOException {
        if (!"https".equalsIgnoreCase(target.getScheme())) throw new IOException("只接受 https 地址");
        String host = target.getHost();
        if (host == null || target.getRawUserInfo() != null) throw new IOException("地址里的主机名不对");

        List<InetAddress> addresses = resolver.resolve(host);
        if (addresses.isEmpty()) throw new IOException("域名没有解析到地址");
        for (InetAddress address : addresses) {
            // 有一个不是公网就整个拒绝：不知道真正连的时候会挑哪一个
            if (!isPublic(address)) throw new IOException("不能投递到内网地址");
        }
        return List.copyOf(addresses);
    }
    // #endregion 检查地址

    // #region 是不是公网
    private static boolean isPublic(InetAddress address) {
        byte[] bytes = address.getAddress();
        if (!(address instanceof Inet4Address)) {
            // IPv6 的公网单播都在 2000::/3，再去掉里面的三段：2002::/16（6to4）和 2001:0::/32（Teredo）
            // 是隧道，地址里包着一个 IPv4；2001:db8::/32 是文档示例
            int head = (bytes[0] & 0xFF) << 8 | bytes[1] & 0xFF;
            int next = (bytes[2] & 0xFF) << 8 | bytes[3] & 0xFF;
            return head >> 13 == 1 && head != 0x2002 && !(head == 0x2001 && (next == 0x0DB8 || next == 0));
        }
        int value = 0;
        for (byte each : bytes) value = value << 8 | each & 0xFF;
        for (int[] range : BLOCKED_V4) {
            if ((value ^ range[0]) >>> (32 - range[1]) == 0) return false;
        }
        return true;
    }
    // #endregion 是不是公网
}
