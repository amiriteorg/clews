import { DatabaseSync } from 'node:sqlite'
import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'

/** Everything the pipeline learns, so any stage can be stopped, resumed or re-run on its own. */
export function openDb(path = 'data/causal.db') {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true })
  const db = new DatabaseSync(path)
  db.exec(`
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS articles (
      pageid INTEGER PRIMARY KEY, title TEXT UNIQUE NOT NULL, revid INTEGER NOT NULL,
      total_chars INTEGER NOT NULL,  -- whole article, to report how much was left out
      text TEXT NOT NULL,            -- passages on what it caused, links kept as [[Target|shown]]
      origins TEXT,                  -- passages on what caused it
      effects_done INTEGER NOT NULL DEFAULT 0, origins_done INTEGER NOT NULL DEFAULT 0  -- 1 = extracted, 2 = failed
    );
    CREATE TABLE IF NOT EXISTS claims (
      id INTEGER PRIMARY KEY, pageid INTEGER NOT NULL REFERENCES articles, revid INTEGER NOT NULL,
      cause TEXT NOT NULL, effect TEXT NOT NULL,
      relation TEXT NOT NULL, strength INTEGER NOT NULL,
      mechanism TEXT NOT NULL, quote TEXT NOT NULL,
      verdict TEXT                   -- NULL = unreviewed | ok | why it was refused
    );
    CREATE INDEX IF NOT EXISTS claims_page ON claims(pageid);
    CREATE TABLE IF NOT EXISTS rejects (pageid INTEGER, reason TEXT, claim TEXT);
    CREATE TABLE IF NOT EXISTS titles (  -- what the model wrote -> the Wikipedia article it names
      raw TEXT PRIMARY KEY, title TEXT, description TEXT
    );
    CREATE TABLE IF NOT EXISTS concepts (  -- one judgement per concept, not one per mention
      title TEXT PRIMARY KEY, kind TEXT NOT NULL, year INTEGER, end INTEGER,
      informed INTEGER NOT NULL DEFAULT 0  -- 1 = judged with the article's opening in view, not from its title alone
    );
    CREATE TABLE IF NOT EXISTS aliases (title TEXT NOT NULL, alias TEXT NOT NULL);  -- '' = looked up, none
    CREATE TABLE IF NOT EXISTS spend (stage TEXT PRIMARY KEY, calls INTEGER, input INTEGER, cached INTEGER, output INTEGER);
  `)
  return db
}
export type Db = ReturnType<typeof openDb>

export function tx<T>(db: Db, fn: () => T): T {
  db.exec('BEGIN')
  try { const r = fn(); db.exec('COMMIT'); return r } catch (e) { db.exec('ROLLBACK'); throw e }
}

