package com.mll.outbox;

import java.io.IOException;
import java.nio.file.Path;
import java.sql.Connection;
import java.sql.SQLException;
import java.util.Arrays;

public final class Receiver {
  private final Sqlite store;
  private final Webhook webhook;

  public Receiver(Path file, Webhook webhook) throws SQLException {
    this.webhook = webhook;
    store = new Sqlite(file);
    store.initialize(
        """
        CREATE TABLE IF NOT EXISTS inbox (event_id TEXT PRIMARY KEY, body BLOB NOT NULL)
        """,
        """
        CREATE TABLE IF NOT EXISTS local_results (
          ticket_id TEXT NOT NULL, external_id TEXT NOT NULL, decision TEXT NOT NULL
        )
        """);
  }

  // #region 接收入口
  public int receive(String timestamp, String signature, byte[] body, long now)
      throws SQLException {
    return 501;
  }
  // #endregion 接收入口

  // #region 幂等消费
  // #endregion 幂等消费

  // #region 核对重投内容
  // #endregion 核对重投内容

  public int appliedCount(String ticketId) throws SQLException {
    try (var db = store.open();
        var query = db.prepareStatement("SELECT count(*) FROM local_results WHERE ticket_id = ?")) {
      query.setString(1, ticketId);
      try (var rows = query.executeQuery()) {
        return rows.next() ? rows.getInt(1) : 0;
      }
    }
  }
}
