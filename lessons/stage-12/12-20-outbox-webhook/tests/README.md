通过课程 CLI 的 Java 判题适配器把 JUnit 用例和测试 POM 放进隔离副本。每个用例使用各自的 SQLite 文件和假时钟。测试签名的密钥是固定测试字节，预期十六进制值由 Node 的 `crypto.createHmac` 独立计算。
