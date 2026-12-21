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
    if (!webhook.verify(timestamp, signature, body, now)) return 401;

    Event event;
    try {
      event = Event.fromBody(body);
      if (event == null) return 400;
    } catch (IOException error) {
      return 400;
    }

    return applyOnce(event, body);
  }
  // #endregion 接收入口

  // #region 幂等消费
  private int applyOnce(Event event, byte[] body) throws SQLException {
    try (var db = store.open()) {
      db.setAutoCommit(false);
      try {
        int inserted = Sqlite.write(db, """
            INSERT INTO inbox (event_id, body) VALUES (?, ?)
            ON CONFLICT(event_id) DO NOTHING
            """, event.eventId(), body);
        int status;
        if (inserted == 1) {
          Sqlite.write(db,
              "INSERT INTO local_results (ticket_id, external_id, decision) VALUES (?, ?, ?)",
              event.ticketId(), event.externalId(), event.decision());
          status = 202;
        } else {
          status = sameBody(db, event.eventId(), body) ? 200 : 409;
        }
        db.commit();
        return status;
      } catch (SQLException error) {
        Sqlite.rollback(db, error);
        throw error;
      }
    }
  }
  // #endregion 幂等消费

  // #region 核对重投内容
  private boolean sameBody(Connection db, String eventId, byte[] body) throws SQLException {
    try (var query = db.prepareStatement("SELECT body FROM inbox WHERE event_id = ?")) {
      query.setString(1, eventId);
      try (var rows = query.executeQuery()) {
        return rows.next() && Arrays.equals(rows.getBytes("body"), body);
      }
    }
  }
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
