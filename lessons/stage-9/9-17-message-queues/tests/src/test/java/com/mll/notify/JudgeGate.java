package com.mll.notify;

import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;

/** 挡在应用和 Redis 中间。命令照常转发，可以让其中一条出错、停一会儿，或者扣下不发。 */
final class JudgeGate implements AutoCloseable {
    /** 停在一条命令上：reached 归零表示已经停住，release 放它过去。 */
    static final class Pause {
        final CountDownLatch reached = new CountDownLatch(1);
        private final CountDownLatch go = new CountDownLatch(1);
        private final String stream;

        private Pause(String stream) {
            this.stream = stream;
        }

        void release() {
            go.countDown();
        }
    }

    private final URI redis;
    private final ServerSocket server;
    private final List<Socket> sockets = new ArrayList<>();
    /** 扣下了一条确认。 */
    final CountDownLatch held = new CountDownLatch(1);

    private volatile String heldStream;
    private volatile String failing;
    private volatile Pause pause;
    private volatile CountDownLatch polling = new CountDownLatch(1);

    JudgeGate(String redisUrl) throws IOException {
        this.redis = URI.create(redisUrl);
        this.server = new ServerSocket(0, 50, InetAddress.getLoopbackAddress());
        daemon(this::accept);
    }

    /** 给应用用的地址。 */
    String url() {
        String user = redis.getRawUserInfo() == null ? "" : redis.getRawUserInfo() + "@";
        String path = redis.getRawPath() == null ? "" : redis.getRawPath();
        return "redis://" + user + "127.0.0.1:" + server.getLocalPort() + path;
    }

    /** 扣下这个流的确认，不发给 Redis。 */
    void holdAck(String stream) {
        heldStream = stream;
    }

    /** 下一次发送这个事件时，Redis 报一次错。传 null 取消。 */
    void failNextAdd(String eventId) {
        failing = eventId;
    }

    /** 下一条从这个流领新消息的命令先停住。 */
    Pause pauseNextRead(String stream) {
        return pause = new Pause(stream);
    }

    /** 应用开始看分区里有没有消息时归零。启动时建消费组不算。 */
    CountDownLatch nextPolling() {
        return polling = new CountDownLatch(1);
    }

    private void accept() {
        try {
            while (true) {
                Socket client = server.accept();
                Socket target = new Socket(redis.getHost(), redis.getPort() < 0 ? 6379 : redis.getPort());
                client.setTcpNoDelay(true);
                target.setTcpNoDelay(true);
                synchronized (sockets) {
                    sockets.add(client);
                    sockets.add(target);
                }
                daemon(() -> pump(client, target, true));
                daemon(() -> pump(target, client, false));
            }
        } catch (IOException e) {
            // 判完关掉了
        }
    }

    private void pump(Socket from, Socket to, boolean commands) {
        byte[] buffer = new byte[64 * 1024];
        try (from; to) {
            InputStream in = from.getInputStream();
            OutputStream out = to.getOutputStream();
            for (int size; (size = in.read(buffer)) >= 0; ) {
                if (commands && !passes(buffer, size)) {
                    // 不转发，直到对方断开
                    while (in.read(buffer) >= 0) {}
                    return;
                }
                out.write(buffer, 0, size);
                out.flush();
            }
        } catch (IOException | InterruptedException e) {
            // 有一边断开了
        }
    }

    /** 转发之前看一眼，返回 false 表示扣下。 */
    private boolean passes(byte[] buffer, int size) throws InterruptedException {
        String text = new String(buffer, 0, size, StandardCharsets.ISO_8859_1);
        String stream = heldStream;
        if (stream != null && text.contains("XACK") && text.contains(stream)) {
            held.countDown();
            return false;
        }
        if (text.contains("notify:") && !text.contains("XGROUP")) polling.countDown();

        Pause stop = pause;
        if (stop != null && text.contains(argument(stop.stream)) && text.matches("(?s).*(XREADGROUP|EVAL|FCALL).*")) {
            pause = null;
            stop.reached.countDown();
            stop.go.await(8, TimeUnit.SECONDS);
        }

        String event = failing;
        int add = event == null ? -1 : text.lastIndexOf("XADD", text.indexOf(argument(event)));
        if (add >= 0) {
            failing = null;
            // 改成一个不存在的命令，长度不变，Redis 只对这一条报错
            buffer[add + 3] = 'X';
        }
        return true;
    }

    /** 命令的一个参数在协议里的样子，前后各有一个换行。 */
    private static String argument(String value) {
        return "\r\n" + value + "\r\n";
    }

    private static void daemon(Runnable work) {
        Thread thread = new Thread(work, "judge-gate");
        thread.setDaemon(true);
        thread.start();
    }

    @Override
    public void close() throws IOException {
        server.close();
        synchronized (sockets) {
            for (Socket socket : sockets) socket.close();
        }
    }
}
