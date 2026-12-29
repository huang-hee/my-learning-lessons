package com.mll.outbox;

import java.io.IOException;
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


    private final Resolver resolver;

    public TargetPolicy(Resolver resolver) {
        this.resolver = resolver;
    }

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

    private static boolean isPublic(InetAddress address) {
        if (address.isAnyLocalAddress() || address.isLoopbackAddress() || address.isLinkLocalAddress()
                || address.isSiteLocalAddress() || address.isMulticastAddress()) return false;
        byte[] b = address.getAddress();
        int first = b[0] & 0xFF;
        int second = b[1] & 0xFF;
        if (b.length == 16) return first >= 0x20 && first <= 0x3F;
        return first != 0 && first < 224 && !(first == 100 && second >= 64 && second < 128)
                && !(first == 198 && (second == 18 || second == 19));
    }
}
