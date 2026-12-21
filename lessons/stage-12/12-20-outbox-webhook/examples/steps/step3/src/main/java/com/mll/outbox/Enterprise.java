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
    byte[] body = event.toBody();
    try (var db = store.open()) {
      db.setAutoCommit(false);
      try {
        Sqlite.write(db,
            "INSERT INTO approvals (external_id, ticket_id, decision) VALUES (?, ?, ?)",
            event.externalId(), event.ticketId(), event.decision());
        Sqlite.write(db,
            "INSERT INTO outbox (event_id, body, next_at) VALUES (?, ?, ?)",
            event.eventId(), body, now);
        db.commit();
      } catch (SQLException error) {
        Sqlite.rollback(db, error);
        throw error;
      }
    }
  }
  // #endregion 同一事务入箱

  // #region 独立投递
  public synchronized boolean deliverNext(long now, Sender sender)
      throws SQLException, InterruptedException {
    Pending pending = nextReady(now);
    if (pending == null) return false;

    String failure;
    try {
      int status = sender.post(pending.body(), now);
      failure = status >= 200 && status < 300 ? null : "HTTP " + status;
    } catch (IOException error) {
      failure = "网络请求失败";
    }

    recordAttempt(pending, now, failure);
    return true;
  }
  // #endregion 独立投递

  // #region 记录尝试
  private void recordAttempt(Pending pending, long now, String failure) throws SQLException {
    int attempts = pending.attempts() + 1;
    if (failure == null) {
      update(pending.eventId(), "sent", attempts, null, null);
    } else if (attempts >= 3) {
      update(pending.eventId(), "dead_letter", attempts, null, failure);
    } else {
      long delay = attempts == 1 ? 5 : 10;
      update(pending.eventId(), "pending", attempts, now + delay, failure);
    }
  }
  // #endregion 记录尝试

  // #region 查找待投递
  private Pending nextReady(long now) throws SQLException {
    try (var db = store.open();
        var query = db.prepareStatement("""
            SELECT event_id, body, attempts FROM outbox
            WHERE status = 'pending' AND next_at <= ?
            ORDER BY next_at, event_id LIMIT 1
            """)) {
      query.setLong(1, now);
      try (var rows = query.executeQuery()) {
        return rows.next()
            ? new Pending(rows.getString("event_id"), rows.getBytes("body"), rows.getInt("attempts"))
            : null;
      }
    }
  }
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
