import sqlite3
from pathlib import Path


SCHEMA = """
PRAGMA foreign_keys = ON;
CREATE TABLE IF NOT EXISTS cases (
    id TEXT PRIMARY KEY,
    public_code TEXT NOT NULL,
    title TEXT NOT NULL,
    company TEXT,
    industry TEXT NOT NULL,
    domain TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS uploads (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    case_id TEXT NOT NULL REFERENCES cases(id),
    tested_on TEXT NOT NULL,
    computed_at TEXT,
    run_id TEXT NOT NULL,
    script_version TEXT,
    etalon_revision TEXT,
    report_md TEXT NOT NULL,
    coverage_json TEXT,
    tested_on_by_platform_json TEXT,
    status TEXT NOT NULL CHECK(status IN ('draft', 'published', 'replaced')),
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS directions (
    upload_id INTEGER NOT NULL REFERENCES uploads(id) ON DELETE CASCADE,
    code TEXT NOT NULL,
    name TEXT NOT NULL,
    metric TEXT NOT NULL,
    weight REAL NOT NULL,
    manual INTEGER NOT NULL,
    PRIMARY KEY (upload_id, code)
);
CREATE TABLE IF NOT EXISTS values_table (
    upload_id INTEGER NOT NULL REFERENCES uploads(id) ON DELETE CASCADE,
    platform_id TEXT NOT NULL,
    direction_code TEXT NOT NULL,
    raw REAL,
    norm REAL NOT NULL,
    n INTEGER,
    status TEXT NOT NULL,
    source TEXT NOT NULL CHECK(source IN ('report', 'manual')),
    note TEXT,
    PRIMARY KEY (upload_id, platform_id, direction_code),
    FOREIGN KEY (upload_id, direction_code) REFERENCES directions(upload_id, code)
);
CREATE TABLE IF NOT EXISTS audit_log (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    action TEXT NOT NULL,
    upload_id INTEGER,
    details TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS admin_users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    username TEXT NOT NULL UNIQUE,
    password_salt BLOB NOT NULL,
    password_hash BLOB NOT NULL,
    scrypt_n INTEGER NOT NULL,
    scrypt_r INTEGER NOT NULL,
    scrypt_p INTEGER NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS admin_sessions (
    token_hash TEXT PRIMARY KEY,
    admin_id INTEGER NOT NULL REFERENCES admin_users(id) ON DELETE CASCADE,
    expires_at TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS uploads_published_idx
    ON uploads(case_id, tested_on, status, computed_at);
"""


def connect(path: str | Path) -> sqlite3.Connection:
    db = sqlite3.connect(path)
    db.row_factory = sqlite3.Row
    db.execute("PRAGMA foreign_keys = ON")
    return db


def initialize(path: str | Path) -> None:
    Path(path).parent.mkdir(parents=True, exist_ok=True)
    with connect(path) as db:
        db.executescript(SCHEMA)
        columns = {row["name"] for row in db.execute("PRAGMA table_info(uploads)").fetchall()}
        for name, declaration in (
            ("report_filename", "TEXT"),
            ("report_media_type", "TEXT"),
            ("report_sha256", "TEXT"),
            ("report_size", "INTEGER"),
        ):
            if name not in columns:
                db.execute(f"ALTER TABLE uploads ADD COLUMN {name} {declaration}")
