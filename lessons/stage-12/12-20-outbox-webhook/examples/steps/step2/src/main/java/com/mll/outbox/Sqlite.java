package com.mll.outbox;

import java.nio.file.Path;
import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.SQLException;

record Sqlite(Path file) {
  Connection open() throws SQLException {
    return DriverManager.getConnection("jdbc:sqlite:" + file.toAbsolutePath());
  }

  void initialize(String... definitions) throws SQLException {
    try (var db = open(); var sql = db.createStatement()) {
      for (String definition : definitions) {
        sql.executeUpdate(definition);
      }
    }
  }

  static int write(Connection db, String sql, Object... values) throws SQLException {
    try (var query = db.prepareStatement(sql)) {
      for (int i = 0; i < values.length; i++) {
        query.setObject(i + 1, values[i]);
      }
      return query.executeUpdate();
    }
  }

  static void rollback(Connection db, SQLException failure) {
    try {
      db.rollback();
    } catch (SQLException rollbackFailure) {
      failure.addSuppressed(rollbackFailure);
    }
  }
}
