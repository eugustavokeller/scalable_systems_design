import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import pg from 'pg';

/**
 * Banco da API, com dois motores atrás da mesma interface (ADR 0010):
 *
 * - SQLite (arquivo, WAL): o padrão sem Docker e nos testes. Zero instalação.
 * - Postgres (DATABASE_URL=postgres://...): no Docker local e na produção. É o que permite
 *   rodar mais de uma instância da API, porque o SQLite é um arquivo de uma máquina só.
 *
 * O SQL é escrito uma vez, com `?` como marcador e só o que os dois entendem
 * (`on conflict`, `returning`, `coalesce`). As migrações têm uma versão por motor, em ordem, nunca editadas.
 */
export type Param = string | number | null;

export interface DB {
  readonly engine: 'sqlite' | 'postgres';
  get<T>(sql: string, ...params: Param[]): Promise<T | undefined>;
  all<T>(sql: string, ...params: Param[]): Promise<T[]>;
  run(sql: string, ...params: Param[]): Promise<{ changes: number }>;
  close(): Promise<void>;
}

const SQLITE_MIGRATIONS = [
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
  // v2: login com Google, perfil e progresso salvo na conta
  `alter table users add column google_sub text;
   alter table users add column name text;
   alter table users add column headline text;
   alter table users add column avatar_url text;
   alter table users add column show_avatar integer not null default 1;
   create unique index users_google on users(google_sub);
   create table progress (
     user_id integer primary key references users(id),
     data text not null,
     updated_at text not null
   );`,
  // v3: idempotência dos webhooks do Stripe e retorno do checkout de uso único
  `create table stripe_events (
     id text primary key,
     type text not null,
     payment_intent text,
     received_at text not null
   );
   create index stripe_events_pi on stripe_events(payment_intent);
   alter table purchases add column return_used integer not null default 0;`,
  // v4: link de login que só cria a conta quando é usado (com destino), origem do acesso e e-mail de boas-vindas
  `create table login_links (
     hash text primary key,
     email text not null,
     back text,
     expires_at integer not null,
     used integer not null default 0
   );
   create index login_links_email on login_links(email);
   alter table users add column access_source text;
   alter table users add column origin_checkout text;
   alter table users add column email_verified_at text;
   update users set email_verified_at = created_at;
   alter table purchases add column welcome_sent integer not null default 1;
   update users set access_source = case when exists (select 1 from purchases p where p.user_id = users.id) then 'stripe' else 'manual' end
     where paid_at is not null;`,
  // v5: analytics próprio, sem cookie (ADR 0018): um evento por dia, nome, referência e visita anônima
  `create table events (
     id integer primary key,
     day text not null,
     name text not null,
     ref text not null default '',
     visit text not null default '',
     created_at text not null
   );
   create unique index events_once on events(day, name, ref, visit);
   create index events_name_day on events(name, day);`,
  // v6: plano para times (ADR 0019): a compra de assentos vira um time; o dono convida por e-mail
  `alter table purchases add column product text not null default 'curso-completo';
   create table teams (
     id integer primary key,
     owner_id integer not null references users(id),
     stripe_session text not null unique,
     seats integer not null,
     created_at text not null,
     revoked_at text
   );
   create index teams_owner on teams(owner_id);
   create table team_members (
     team_id integer not null references teams(id),
     email text not null,
     user_id integer references users(id),
     invited_at text not null,
     primary key (team_id, email)
   );
   create index team_members_user on team_members(user_id);`,
  // v7: curso livre com cadastro (ADR 0020): perfil obrigatório, aceite dos termos, mural de apoiadores e contribuições
  `alter table users add column country text;
   alter table users add column role text;
   alter table users add column level text;
   alter table users add column goal text;
   alter table users add column source text;
   alter table users add column terms_version text;
   alter table users add column terms_at text;
   alter table users add column marketing integer not null default 0;
   alter table users add column on_wall integer not null default 0;
   alter table purchases add column customer text;
   alter table purchases add column subscription text;
   create index purchases_user on purchases(user_id);
   create index purchases_customer on purchases(customer);`,
  // v8: certificado verificável (ADR 0021): um por conta, com código público
  `create table certificates (
     code text primary key,
     user_id integer not null unique references users(id),
     name text not null,
     lang text not null,
     lessons integer not null,
     minutes integer not null,
     quiz_pct integer,
     challenges text,
     level text,
     mastery integer not null default 0,
     issued_at text not null,
     updated_at text not null
   );`,
];

// Mesmo esquema. Datas continuam em texto ISO e prazos em milissegundos (bigint), como no SQLite,
// para o SQL da aplicação ser o mesmo nos dois motores.
const POSTGRES_MIGRATIONS = [
  `create table users (
     id integer generated by default as identity primary key,
     email text not null unique,
     created_at text not null,
     paid_at text,
     revoked_at text
   );
   create table login_tokens (
     hash text primary key,
     user_id integer not null references users(id),
     expires_at bigint not null,
     used integer not null default 0
   );
   create table sessions (
     hash text primary key,
     user_id integer not null references users(id),
     expires_at bigint not null
   );
   create index sessions_expires on sessions(expires_at);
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
     id integer generated by default as identity primary key,
     created_at text not null,
     lesson text not null,
     step integer,
     kind text not null,
     text text not null,
     email text,
     user_id integer,
     status text not null default 'nova'
   );`,
  `alter table users
     add column google_sub text unique,
     add column name text,
     add column headline text,
     add column avatar_url text,
     add column show_avatar integer not null default 1;
   create table progress (
     user_id integer primary key references users(id),
     data text not null,
     updated_at text not null
   );`,
  // v3: idempotência dos webhooks do Stripe e retorno do checkout de uso único
  `create table stripe_events (
     id text primary key,
     type text not null,
     payment_intent text,
     received_at text not null
   );
   create index stripe_events_pi on stripe_events(payment_intent);
   alter table purchases add column return_used integer not null default 0;`,
  // v4: link de login que só cria a conta quando é usado (com destino), origem do acesso e e-mail de boas-vindas
  `create table login_links (
     hash text primary key,
     email text not null,
     back text,
     expires_at bigint not null,
     used integer not null default 0
   );
   create index login_links_email on login_links(email);
   alter table users
     add column access_source text,
     add column origin_checkout text,
     add column email_verified_at text;
   update users set email_verified_at = created_at;
   alter table purchases add column welcome_sent integer not null default 1;
   update users set access_source = case when exists (select 1 from purchases p where p.user_id = users.id) then 'stripe' else 'manual' end
     where paid_at is not null;`,
  // v5: analytics próprio, sem cookie (ADR 0018)
  `create table events (
     id integer generated by default as identity primary key,
     day text not null,
     name text not null,
     ref text not null default '',
     visit text not null default '',
     created_at text not null
   );
   create unique index events_once on events(day, name, ref, visit);
   create index events_name_day on events(name, day);`,
  // v6: plano para times (ADR 0019)
  `alter table purchases add column product text not null default 'curso-completo';
   create table teams (
     id integer generated by default as identity primary key,
     owner_id integer not null references users(id),
     stripe_session text not null unique,
     seats integer not null,
     created_at text not null,
     revoked_at text
   );
   create index teams_owner on teams(owner_id);
   create table team_members (
     team_id integer not null references teams(id),
     email text not null,
     user_id integer references users(id),
     invited_at text not null,
     primary key (team_id, email)
   );
   create index team_members_user on team_members(user_id);`,
  // v7: curso livre com cadastro (ADR 0020): perfil obrigatório, aceite dos termos, mural de apoiadores e contribuições
  `alter table users add column country text;
   alter table users add column role text;
   alter table users add column level text;
   alter table users add column goal text;
   alter table users add column source text;
   alter table users add column terms_version text;
   alter table users add column terms_at text;
   alter table users add column marketing integer not null default 0;
   alter table users add column on_wall integer not null default 0;
   alter table purchases add column customer text;
   alter table purchases add column subscription text;
   create index purchases_user on purchases(user_id);
   create index purchases_customer on purchases(customer);`,
  // v8: certificado verificável (ADR 0021): um por conta, com código público
  `create table certificates (
     code text primary key,
     user_id integer not null unique references users(id),
     name text not null,
     lang text not null,
     lessons integer not null,
     minutes integer not null,
     quiz_pct integer,
     challenges text,
     level text,
     mastery integer not null default 0,
     issued_at text not null,
     updated_at text not null
   );`,
];

/** `DATABASE_URL` com postgres:// usa o Postgres; qualquer outra coisa é o caminho de um arquivo SQLite. */
export function openDb(target: string): Promise<DB> {
  return /^postgres(ql)?:\/\//.test(target) ? openPostgres(target) : Promise.resolve(openSqlite(target));
}

export function openSqlite(path: string): DB {
  const db = new DatabaseSync(path);
  db.exec('pragma journal_mode = wal; pragma foreign_keys = on; pragma busy_timeout = 3000;');
  const { user_version } = db.prepare('pragma user_version').get() as { user_version: number };
  for (let v = user_version; v < SQLITE_MIGRATIONS.length; v++) {
    db.exec('begin');
    try {
      db.exec(SQLITE_MIGRATIONS[v]);
      db.exec(`pragma user_version = ${v + 1}`);
      db.exec('commit');
    } catch (e) {
      db.exec('rollback');
      throw e;
    }
  }
  const p = (params: Param[]) => params as SQLInputValue[];
  return {
    engine: 'sqlite',
    async get<T>(sql: string, ...params: Param[]) {
      return db.prepare(sql).get(...p(params)) as T | undefined;
    },
    async all<T>(sql: string, ...params: Param[]) {
      return db.prepare(sql).all(...p(params)) as T[];
    },
    async run(sql: string, ...params: Param[]) {
      return { changes: Number(db.prepare(sql).run(...p(params)).changes) };
    },
    async close() {
      db.close();
    },
  };
}

// bigint (count, sum, prazos em ms) volta como number: todos os valores cabem com folga em 2^53
pg.types.setTypeParser(pg.types.builtins.INT8, Number);

/** Troca os `?` por `$1, $2...` (o SQL da aplicação não usa `?` dentro de textos). */
const numbered = (sql: string) => {
  let i = 0;
  return sql.replace(/\?/g, () => `$${++i}`);
};

export async function openPostgres(url: string, poolSize = Number(process.env.DB_POOL_SIZE ?? 10)): Promise<DB> {
  // pool por processo: com N instâncias da API, o Postgres vê N × poolSize conexões (lição de pool de conexões)
  const pool = new pg.Pool({
    connectionString: url,
    max: poolSize,
    idleTimeoutMillis: 30_000,
    // esperar conexão do pool, ou uma consulta presa, tem limite: melhor um 500 rápido que pedidos empilhados
    connectionTimeoutMillis: 5_000,
    statement_timeout: 5_000,
    query_timeout: 6_000,
  });
  const c = await pool.connect();
  try {
    // várias instâncias podem subir juntas: só uma aplica as migrações por vez
    await c.query('select pg_advisory_lock(8787)');
    await c.query('create table if not exists schema_migrations (version integer primary key, applied_at timestamptz not null default now())');
    const { rows } = await c.query<{ v: number | null }>('select max(version) as v from schema_migrations');
    for (let v = rows[0].v ?? 0; v < POSTGRES_MIGRATIONS.length; v++) {
      await c.query('begin');
      try {
        await c.query(POSTGRES_MIGRATIONS[v]);
        await c.query('insert into schema_migrations (version) values ($1)', [v + 1]);
        await c.query('commit');
      } catch (e) {
        await c.query('rollback');
        throw e;
      }
    }
  } finally {
    await c.query('select pg_advisory_unlock(8787)').catch(() => {});
    c.release();
  }
  return {
    engine: 'postgres',
    async get<T>(sql: string, ...params: Param[]) {
      return (await pool.query(numbered(sql), params)).rows[0] as T | undefined;
    },
    async all<T>(sql: string, ...params: Param[]) {
      return (await pool.query(numbered(sql), params)).rows as T[];
    },
    async run(sql: string, ...params: Param[]) {
      return { changes: (await pool.query(numbered(sql), params)).rowCount ?? 0 };
    },
    async close() {
      await pool.end();
    },
  };
}
