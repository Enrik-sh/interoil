/**
 * db.js - shtresa e bazes se te dhenave (SQLite via sql.js)
 * Albanian Inter Oil sh.a
 *
 * Uses sql.js (pure JS / Wasm) instead of better-sqlite3
 * so no native C++ toolchain is required on Windows.
 */
const path = require('path');
const fs = require('fs');
const initSqlJs = require('sql.js');

const DATA_DIR = path.join(__dirname, 'data');
if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });

const DB_PATH = path.join(DATA_DIR, 'aio.db');

let _db = null;
let inTransaction = false;

/**
 * Wrapper that mimics the better-sqlite3 API surface used by server.js:
 *   db.prepare(sql).all(...params)
 *   db.prepare(sql).get(...params)
 *   db.prepare(sql).run(...params)   -> { lastInsertRowid, changes }
 *   db.exec(sql)
 *   db.transaction(fn)               -> wrapped fn
 *   db.pragma(str)
 */
function wrapDb(sqliteDb) {
  function save() {
    if (inTransaction) return; // don't write to disk in middle of transaction
    try {
      const data = sqliteDb.export();
      fs.writeFileSync(DB_PATH, Buffer.from(data));
    } catch (err) {
      console.error('Error saving db to disk:', err);
    }
  }

  const wrapper = {
    prepare(sql) {
      return {
        all(...params) {
          try {
            const stmt = sqliteDb.prepare(sql);
            if (params.length) stmt.bind(params);
            const results = [];
            while (stmt.step()) {
              const row = stmt.getAsObject();
              results.push(row);
            }
            stmt.free();
            return results;
          } catch (e) {
            console.error('Database query error (all):', e, sql, params);
            throw e;
          }
        },
        get(...params) {
          try {
            const stmt = sqliteDb.prepare(sql);
            if (params.length) stmt.bind(params);
            let row = undefined;
            if (stmt.step()) {
              row = stmt.getAsObject();
            }
            stmt.free();
            return row;
          } catch (e) {
            console.error('Database query error (get):', e, sql, params);
            throw e;
          }
        },
        run(...params) {
          try {
            sqliteDb.run(sql, params);
            const lastId = sqliteDb.exec('SELECT last_insert_rowid() AS id');
            const changes = sqliteDb.exec('SELECT changes() AS c');
            const lastInsertRowid =
              lastId.length && lastId[0].values.length
                ? lastId[0].values[0][0]
                : 0;
            const changesCount =
              changes.length && changes[0].values.length
                ? changes[0].values[0][0]
                : 0;
            save();
            return { lastInsertRowid, changes: changesCount };
          } catch (e) {
            console.error('Database query error (run):', e, sql, params);
            throw e;
          }
        }
      };
    },
    exec(sql) {
      sqliteDb.run(sql);
      save();
    },
    pragma(str) {
      try {
        sqliteDb.run(`PRAGMA ${str}`);
      } catch (_) {
        // ignore unsupported pragmas
      }
    },
    transaction(fn) {
      return (...args) => {
        inTransaction = true;
        try {
          sqliteDb.run('BEGIN TRANSACTION');
        } catch (_) {}
        try {
          const result = fn(...args);
          try {
            sqliteDb.run('COMMIT');
          } catch (_) {}
          inTransaction = false;
          save();
          return result;
        } catch (e) {
          try {
            sqliteDb.run('ROLLBACK');
          } catch (_) {}
          inTransaction = false;
          console.error('Transaction failed:', e);
          throw e;
        }
      };
    }
  };

  return wrapper;
}

let db = null;

async function initDb() {
  const SQL = await initSqlJs();
  let sqliteDb;
  if (fs.existsSync(DB_PATH)) {
    const buf = fs.readFileSync(DB_PATH);
    sqliteDb = new SQL.Database(buf);
  } else {
    sqliteDb = new SQL.Database();
  }
  _db = sqliteDb;
  db = wrapDb(sqliteDb);

  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');

  // Create tables
  db.exec(`
    CREATE TABLE IF NOT EXISTS brands (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      name       TEXT NOT NULL UNIQUE,
      photo      TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS products (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      name       TEXT NOT NULL,
      brand_id   INTEGER NOT NULL REFERENCES brands(id),
      price      INTEGER NOT NULL,
      cost       INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS clients (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      name       TEXT NOT NULL,
      name_key   TEXT NOT NULL UNIQUE,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS bills (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      client_id   INTEGER NOT NULL REFERENCES clients(id),
      client_name TEXT NOT NULL,
      total       INTEGER NOT NULL,
      profit      INTEGER NOT NULL DEFAULT 0,
      bill_date   TEXT NOT NULL,
      created_at  TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS bill_items (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      bill_id    INTEGER NOT NULL REFERENCES bills(id) ON DELETE CASCADE,
      product_id INTEGER REFERENCES products(id),
      name       TEXT NOT NULL,
      price      INTEGER NOT NULL,
      cost       INTEGER NOT NULL DEFAULT 0,
      quantity   INTEGER NOT NULL,
      total      INTEGER NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_bills_date   ON bills(bill_date);
    CREATE INDEX IF NOT EXISTS idx_bills_client ON bills(client_id);
    CREATE INDEX IF NOT EXISTS idx_items_bill   ON bill_items(bill_id);
  `);

  seed();
  return db;
}

/** Te dhena fillestare vetem kur tabelat jane bosh. */
function seed() {
  const brandCount = db.prepare('SELECT COUNT(*) AS c FROM brands').get().c;
  if (brandCount > 0) return;

  const insertBrand = db.prepare('INSERT INTO brands (name, photo) VALUES (?, ?)');
  const castrol = insertBrand.run('Castrol', null).lastInsertRowid;
  const mobil = insertBrand.run('Mobil', null).lastInsertRowid;

  const insertProduct = db.prepare(
    'INSERT INTO products (name, brand_id, price, cost) VALUES (?, ?, ?, ?)'
  );
  insertProduct.run('Castrol Edge 5W-30 4L', castrol, 4200, 3400);
  insertProduct.run('Mobil Super 10W-40 4L', mobil, 3100, 2500);
}

/** Emri i klientit normalizohet per te shmangur dublikatet. */
function normalizeName(name) {
  return String(name).trim().replace(/\s+/g, ' ').toLowerCase();
}

function getDb() {
  return db;
}

module.exports = { getDb, initDb, normalizeName };