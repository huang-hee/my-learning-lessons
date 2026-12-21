package com.mll.outbox;

import java.io.IOException;
import java.nio.file.Path;
import java.sql.SQLException;

public final class Enterprise {
  private final Sqlite store;

  public Enterprise(Path file) throws SQLException {
    store = new Sqlite(file);
    store.initialize(
        """
        CREATE TABLE IF NOT EXISTS approvals (
          external_id TEXT PRIMARY KEY, ticket_id TEXT NOT NULL, decision TEXT NOT NULL
        )
        """,
        """
        CREATE TABLE IF NOT EXISTS outbox (
          event_id TEXT PRIMARY KEY, body BLOB NOT NULL, status TEXT NOT NULL DEFAULT 'pending',
          attempts INTEGER NOT NULL DEFAULT 0, next_at INTEGER, last_error TEXT
        )
        """);
  }

  public record Delivery(String eventId, String status, int attempts, Long nextAt, String lastError) {}

  @FunctionalInterface
  public interface Sender {
    int post(byte[] body, long now) throws IOException, InterruptedException;
  }

  // #region 同一事务入箱
  public void approve(Event event, long now) throws SQLException {
    // TODO：把审批和 outbox 写进同一个事务。
  }
  // #endregion 同一事务入箱

  // #region 独立投递
  public synchronized boolean deliverNext(long now, Sender sender)
      throws SQLException, InterruptedException {
    return false;
  }
  // #endregion 独立投递

  // #region 记录尝试
  private void recordAttempt(Pending pending, long now, String failure) throws SQLException {
    if (failure == null) {
      update(pending.eventId(), "sent", pending.attempts() + 1, null, null);
    }
  }
  // #endregion 记录尝试

  // #region 查找待投递
  // #endregion 查找待投递

  private record Pending(String eventId, byte[] body, int attempts) {}

  private void update(String eventId, String status, int attempts, Long nextAt, String error)
      throws SQLException {
    try (var db = store.open()) {
      Sqlite.write(db, """
          UPDATE outbox SET status = ?, attempts = ?, next_at = ?, last_error = ?
          WHERE event_id = ?
          """, status, attempts, nextAt, error, eventId);
    }
  }

  public Delivery delivery(String eventId) throws SQLException {
    try (var db = store.open();
        var query = db.prepareStatement("SELECT * FROM outbox WHERE event_id = ?")) {
      query.setString(1, eventId);
      try (var rows = query.executeQuery()) {
        if (!rows.next()) return null;
        long nextAt = rows.getLong("next_at");
        Long scheduledAt = rows.wasNull() ? null : nextAt;
        return new Delivery(eventId, rows.getString("status"), rows.getInt("attempts"),
            scheduledAt, rows.getString("last_error"));
      }
    }
  }

  public String decision(String externalId) throws SQLException {
    try (var db = store.open();
        var query = db.prepareStatement("SELECT decision FROM approvals WHERE external_id = ?")) {
      query.setString(1, externalId);
      try (var rows = query.executeQuery()) {
        return rows.next() ? rows.getString("decision") : null;
      }
    }
  }
}
