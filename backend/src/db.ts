import pg from "pg";
import { AsyncLocalStorage } from "node:async_hooks";
if (!process.env.DATABASE_URL) throw Error("Set DATABASE_URL in .env");
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
pool.on("error", console.error);
const context = new AsyncLocalStorage<pg.PoolClient>();
export async function tx<T>(fn: () => Promise<T>, lock: number | null = 829311): Promise<T> {
  const c = await pool.connect();
  try {
    await c.query("BEGIN");
    if (lock !== null) await c.query("SELECT pg_advisory_xact_lock($1)", [lock]);
    const result = await context.run(c, fn);
    await c.query("COMMIT");
    return result;
  } catch (e) {
    await c.query("ROLLBACK");
    throw e;
  } finally {
    c.release();
  }
}
export async function run(sql: string, ...values: unknown[]) {
  let i = 0;
  return (context.getStore() ?? pool).query(
    sql.replace(/\?/g, () => "$" + ++i),
    values,
  );
}
export const all = async (sql: string, ...values: unknown[]) =>
  (await run(sql, ...values)).rows;
export const one = async (sql: string, ...values: unknown[]) =>
  (await all(sql, ...values))[0];
await tx(async () => {
  await run(`
CREATE TABLE IF NOT EXISTS users(id serial PRIMARY KEY,email text UNIQUE NOT NULL,name text NOT NULL,hash text NOT NULL,role text CHECK(role IN ('fan','admin')));
ALTER TABLE users ADD COLUMN IF NOT EXISTS email_verified boolean NOT NULL DEFAULT false;
ALTER TABLE users ADD COLUMN IF NOT EXISTS admin_config_hash text;
CREATE TABLE IF NOT EXISTS sessions(token text PRIMARY KEY,uid int REFERENCES users,expires bigint);
CREATE TABLE IF NOT EXISTS email_codes(uid int REFERENCES users ON DELETE CASCADE,purpose text CHECK(purpose IN ('verify','reset')),code_hash text,reset_token text,expires bigint NOT NULL,sent_at bigint NOT NULL,attempts int NOT NULL DEFAULT 0,PRIMARY KEY(uid,purpose));
CREATE TABLE IF NOT EXISTS auth_limits(key text PRIMARY KEY,expires bigint NOT NULL,attempts int NOT NULL);
CREATE INDEX IF NOT EXISTS auth_limits_expires ON auth_limits(expires);
CREATE TABLE IF NOT EXISTS balls(seq integer PRIMARY KEY,data jsonb NOT NULL,at bigint);
CREATE TABLE IF NOT EXISTS picks(uid int REFERENCES users,round int,innings int,over_no int,bucket text CHECK(bucket IN ('0-5','6-10','11+')),points int,PRIMARY KEY(uid,round,innings,over_no));
CREATE TABLE IF NOT EXISTS chat(id serial PRIMARY KEY,uid int REFERENCES users,text text,at bigint);
CREATE TABLE IF NOT EXISTS limits(uid int REFERENCES users,at bigint);
CREATE INDEX IF NOT EXISTS limits_at ON limits(at);
CREATE TABLE IF NOT EXISTS subscriptions(endpoint text PRIMARY KEY,data jsonb);
CREATE TABLE IF NOT EXISTS summaries(seq int PRIMARY KEY,data jsonb);`);
});
