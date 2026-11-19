import { DatabaseSync } from 'node:sqlite';

/**
 * Banco da API: um arquivo SQLite (WAL). Volume pequeno (contas, compras, sugestões),
 * um processo só, backup com `sqlite3 app.db ".backup ..."`. Migrações em ordem, nunca editadas.
 */
const MIGRATIONS = [
  `create table users (
     id integer primary key,
     email text not null unique,
     created_at text not null,
     paid_at text,
     revoked_at text
   );
   create table login_tokens (
     hash text primary key,
     user_id integer not null references users(id),
     expires_at integer not null,
     used integer not null default 0
   );
   create table sessions (
     hash text primary key,
     user_id integer not null references users(id),
     expires_at integer not null
   );
   create table purchases (
     stripe_session text primary key,
     user_id integer not null references users(id),
     amount integer,
     currency text,
     payment_intent text,
     status text not null,
     created_at text not null
   );
   create index purchases_pi on purchases(payment_intent);
   create table suggestions (
     id integer primary key,
     created_at text not null,
     lesson text not null,
     step integer,
     kind text not null,
     text text not null,
     email text,
     user_id integer,
     status text not null default 'nova'
   );`,
];

export type DB = DatabaseSync;

export function openDb(path: string): DB {
  const db = new DatabaseSync(path);
  db.exec('pragma journal_mode = wal; pragma foreign_keys = on; pragma busy_timeout = 3000;');
  const { user_version } = db.prepare('pragma user_version').get() as { user_version: number };
  for (let v = user_version; v < MIGRATIONS.length; v++) {
    db.exec('begin');
    try {
      db.exec(MIGRATIONS[v]);
      db.exec(`pragma user_version = ${v + 1}`);
      db.exec('commit');
    } catch (e) {
      db.exec('rollback');
      throw e;
    }
  }
  return db;
}
