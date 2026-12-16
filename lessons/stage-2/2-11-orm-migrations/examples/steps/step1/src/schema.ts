import { relations } from 'drizzle-orm';
import { pgTable, text, timestamp } from 'drizzle-orm/pg-core';

// region tables
// 用 TypeScript 描述 0001_init 建的两张表。Drizzle 不读数据库，表结构以迁移为准，这里要和它保持一致。
// 左边是 JavaScript 里的属性名，括号里是数据库的列名。
export const sessions = pgTable('sessions', {
  id: text('id').primaryKey(),
  ownerId: text('owner_id').notNull(),
  title: text('title').notNull(),
  // mode: 'date'：读出来是 Date 对象
  createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true, mode: 'date' }).notNull(),
});

export const messages = pgTable('messages', {
  id: text('id').primaryKey(),
  sessionId: text('session_id').notNull(),
  role: text('role', { enum: ['user', 'assistant'] }).notNull(),
  content: text('content').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull(),
});
// endregion tables

// region relations
// 表之间的关系：一个会话有多条消息。只给关系查询（db.query.…的 with）用，不会建外键
export const sessionsRelations = relations(sessions, ({ many }) => ({
  messages: many(messages),
}));

export const messagesRelations = relations(messages, ({ one }) => ({
  session: one(sessions, { fields: [messages.sessionId], references: [sessions.id] }),
}));
// endregion relations
