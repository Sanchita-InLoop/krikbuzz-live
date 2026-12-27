import fs from 'node:fs';
import path from 'node:path';
import bcrypt from 'bcryptjs';
import Database from 'better-sqlite3';

const dbPath = path.resolve(process.env.DB_PATH || './krikbuzz.db');
const dbDir = path.dirname(dbPath);
if (!fs.existsSync(dbDir)) {
  fs.mkdirSync(dbDir, { recursive: true });
}

export const db = new Database(dbPath);

// Enable WAL mode for better concurrent read/write performance and enforce FKs
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    email TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    name TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'fan' CHECK (role IN ('fan', 'admin')),
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS matches (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    team_a TEXT NOT NULL,
    team_b TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'live',
    current_innings INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS balls (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    match_id TEXT NOT NULL,
    seq INTEGER NOT NULL,
    innings INTEGER NOT NULL,
    "over" INTEGER NOT NULL,
    ball INTEGER NOT NULL,
    runs INTEGER NOT NULL DEFAULT 0,
    extras INTEGER NOT NULL DEFAULT 0,
    extra_type TEXT,
    is_legal INTEGER NOT NULL DEFAULT 1,
    is_wicket INTEGER NOT NULL DEFAULT 0,
    batsman TEXT,
    bowler TEXT,
    commentary TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE (match_id, seq),
    FOREIGN KEY (match_id) REFERENCES matches(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS predictions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    match_id TEXT NOT NULL,
    user_id INTEGER NOT NULL,
    innings INTEGER NOT NULL,
    "over" INTEGER NOT NULL,
    bucket TEXT NOT NULL CHECK (bucket IN ('0-5', '6-10', '11+')),
    points INTEGER,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE (match_id, user_id, innings, "over"),
    FOREIGN KEY (match_id) REFERENCES matches(id) ON DELETE CASCADE,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS chat_messages (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    match_id TEXT NOT NULL,
    user_id INTEGER NOT NULL,
    user_name TEXT NOT NULL,
    text TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    FOREIGN KEY (match_id) REFERENCES matches(id) ON DELETE CASCADE,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE INDEX IF NOT EXISTS idx_balls_match_seq ON balls (match_id, seq);
  CREATE INDEX IF NOT EXISTS idx_balls_match_innings_over ON balls (match_id, innings, "over");
  CREATE INDEX IF NOT EXISTS idx_predictions_match_innings_over ON predictions (match_id, innings, "over");
  CREATE INDEX IF NOT EXISTS idx_chat_match_id ON chat_messages (match_id, id);
`);

const seedMatch = db.prepare(`
  INSERT OR IGNORE INTO matches (id, title, team_a, team_b, status, current_innings)
  VALUES (@id, @title, @team_a, @team_b, @status, @current_innings)
`);

seedMatch.run({
  id: 'demo',
  title: 'Demo T20: India vs Australia',
  team_a: 'India',
  team_b: 'Australia',
  status: 'live',
  current_innings: 1,
});

const adminEmail = (process.env.ADMIN_EMAIL || 'admin@krikbuzz.live').trim().toLowerCase();
const adminPassword = process.env.ADMIN_PASSWORD || 'admin123';
const existingAdmin = db
  .prepare('SELECT id FROM users WHERE email = ?')
  .get(adminEmail);

if (!existingAdmin) {
  const passwordHash = bcrypt.hashSync(adminPassword, 10);
  db.prepare(`
    INSERT INTO users (email, password_hash, name, role)
    VALUES (?, ?, ?, 'admin')
  `).run(adminEmail, passwordHash, 'Match Admin');
}

export default db;

