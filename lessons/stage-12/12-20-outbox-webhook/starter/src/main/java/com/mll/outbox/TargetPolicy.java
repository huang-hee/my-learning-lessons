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

    private final Resolver resolver;

    public TargetPolicy(Resolver resolver) {
        this.resolver = resolver;
    }

    /** 地址可用时返回它的 IP，之后就连这些 IP，不再解析一次。不可用时抛出 IOException。 */
    public List<InetAddress> check(URI target) throws IOException {
        // TODO 第 4 步：只许 https，而且解析出来的每个 IP 都在公网
        throw new UnsupportedOperationException("第 4 步：还没有写 check");
    }
}
