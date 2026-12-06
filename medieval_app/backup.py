"""Secure, portable PostgreSQL backups for the King of Kings game."""
from __future__ import annotations

import gzip
import hashlib
import io
import json
import os
import re
import decimal
from datetime import datetime, timezone
from pathlib import Path

from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from psycopg.types.json import Json, Jsonb

FORMAT = "shah-shahanshah-backup"
VERSION = 1
MAGIC = b"SHBK1"
TABLE_PATTERN = re.compile(r"^[A-Za-z_][A-Za-z0-9_]*$")
IDENT_PATTERN = re.compile(r"^[A-Za-z_][A-Za-z0-9_]*$")


class BackupError(ValueError):
    pass


def _ident(value: str) -> str:
    if not IDENT_PATTERN.fullmatch(value):
        raise BackupError("نام جدول یا ستون نامعتبر است.")
    return '"' + value + '"'


def _tables(conn) -> list[str]:
    rows = conn.execute(
        """SELECT table_name FROM information_schema.tables
           WHERE table_schema=current_schema() AND table_type='BASE TABLE'
             AND table_name NOT LIKE 'pg_%' AND table_name NOT LIKE 'sql_%'
           ORDER BY table_name"""
    ).fetchall()
    return [row["table_name"] for row in rows]


def _derive_key(passphrase: str, salt: bytes) -> bytes:
    return hashlib.scrypt(passphrase.encode("utf-8"), salt=salt, n=16384, r=8, p=1, dklen=32)


def _encrypt(data: bytes, passphrase: str) -> bytes:
    import secrets
    salt, nonce = secrets.token_bytes(16), secrets.token_bytes(12)
    encrypted = AESGCM(_derive_key(passphrase, salt)).encrypt(nonce, data, None)
    return MAGIC + salt + nonce + encrypted[-16:] + encrypted[:-16]


def _decrypt(data: bytes, passphrase: str) -> bytes:
    if len(data) < 49 or not data.startswith(MAGIC):
        raise BackupError("ساختار فایل رمزگذاری‌شده معتبر نیست.")
    if not passphrase:
        raise BackupError("برای بازکردن این بکاپ، BACKUP_PASSPHRASE را تنظیم کنید.")
    salt, nonce, tag, ciphertext = data[5:21], data[21:33], data[33:49], data[49:]
    try:
        return AESGCM(_derive_key(passphrase, salt)).decrypt(nonce, ciphertext + tag, None)
    except Exception as exc:
        raise BackupError("رمز بکاپ اشتباه است یا فایل آسیب دیده است.") from exc


def create_backup(conn, passphrase: str | None = None, compress: bool = True, format: str = "json") -> tuple[bytes, dict]:
    conn.execute("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY")
    names = _tables(conn)
    tables = {}
    for name in names:
        columns = [row["column_name"] for row in conn.execute(
            """SELECT column_name FROM information_schema.columns
               WHERE table_schema=current_schema() AND table_name=%s
               ORDER BY ordinal_position""", (name,)
        ).fetchall()]
        rows = conn.execute(f"SELECT * FROM {_ident(name)}").fetchall()
        tables[name] = {
            "columns": columns,
            "count": len(rows),
            "data": json.dumps(rows, ensure_ascii=False, default=str, separators=(",", ":")),
        }
    created = datetime.now(timezone.utc).isoformat()
    if format not in {"json", "sql"}:
        raise BackupError("قالب بکاپ پشتیبانی نمی‌شود.")
    envelope = {"format": FORMAT, "version": VERSION, "createdAt": created, "tables": tables}
    raw = (json.dumps(envelope, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
           if format == "json" else _to_sql(envelope).encode("utf-8"))
    digest = hashlib.sha256(raw).hexdigest()
    payload = gzip.compress(raw, compresslevel=9, mtime=0) if compress else raw
    encrypted = bool(passphrase) and format == "json"
    if encrypted:
        payload = _encrypt(payload, passphrase)
    stamp = datetime.now(timezone.utc).strftime("%Y%m%d-%H%M%S")
    suffix = (".json" if format == "json" else ".sql") + (".gz" if compress else "")
    if encrypted:
        suffix += ".enc"
    meta = {
        "createdAt": created, "tableCount": len(tables),
        "totalRows": sum(item["count"] for item in tables.values()),
        "players": tables.get("kok_players", {}).get("count", 0),
        "size": len(payload), "sha256": digest, "encrypted": encrypted,
        "filename": f"shah-backup-{stamp}{suffix}", "format": format,
    }
    return payload, meta


def _sql_literal(value):
    if value is None: return 'NULL'
    if isinstance(value, bool): return 'TRUE' if value else 'FALSE'
    if isinstance(value, (int, float, decimal.Decimal)): return str(value)
    if isinstance(value, (dict, list)): value = json.dumps(value, ensure_ascii=False, separators=(',', ':'))
    if isinstance(value, (bytes, bytearray, memoryview)): return "decode('" + bytes(value).hex() + "','hex')"
    if hasattr(value, 'isoformat'): value = value.isoformat()
    return "'" + str(value).replace("'", "''") + "'"

def _to_sql(envelope: dict) -> str:
    lines = ['-- Shah Shahanshah full data backup', '-- Includes all user tables in current PostgreSQL schema.', '-- Restore into a database initialized with matching application migrations.', 'BEGIN;', 'SET CONSTRAINTS ALL DEFERRED;']
    tables = envelope['tables']
    names = sorted(tables)
    if names:
        quoted = ",".join('"' + name + '"' for name in names)
        lines.append("TRUNCATE TABLE " + quoted + " RESTART IDENTITY CASCADE;")
    for name in names:
        item = tables[name]
        columns = item['columns']
        if not columns: continue
        col_sql = ','.join('"' + col + '"' for col in columns)
        for row in json.loads(item['data']):
            vals = ','.join(_sql_literal(row.get(col)) for col in columns)
            lines.append('INSERT INTO "' + name + '" (' + col_sql + ') VALUES (' + vals + ');')
    lines.extend(['COMMIT;', ''])
    return '\n'.join(lines)

def decode_backup(payload: bytes, passphrase: str | None = None) -> dict:
    if payload.startswith(MAGIC):
        payload = _decrypt(payload, passphrase or "")
    if payload.startswith(bytes.fromhex("1f8b")):
        try:
            with gzip.GzipFile(fileobj=io.BytesIO(payload)) as stream:
                payload = stream.read(512 * 1024 * 1024 + 1)
            if len(payload) > 512 * 1024 * 1024:
                raise BackupError("حجم اطلاعات بازشده از حد مجاز بیشتر است.")
        except BackupError:
            raise
        except Exception as exc:
            raise BackupError("فایل فشرده خراب است.") from exc
    # SQL exports exist in both the Python panel and the legacy Telegram bot.
    # Detect their headers before attempting JSON parsing so the user gets the
    # correct format guidance instead of the misleading "invalid JSON" error.
    normalized = payload.lstrip(b"\\xef\\xbb\\xbf \\t\\r\\n")
    sql_headers = (
        b"-- Shah Shahanshah full data backup",
        "-- شاه شاهان: SQL data backup".encode("utf-8"),
    )
    if any(normalized.startswith(header) for header in sql_headers):
        raise BackupError("این فایل از نوع SQL است، نه JSON. برای بازیابی مستقیم از پنل، یک نسخه با قالب «JSON فشرده» یا «JSON استاندارد» تهیه و بارگذاری کنید؛ فایل SQL باید با psql و روی دیتابیس هم‌نسخه بازیابی شود.")
    try:
        envelope = json.loads(payload.decode("utf-8-sig"))
    except Exception as exc:
        raise BackupError("محتوای فایل قابل‌خواندن به‌عنوان JSON نیست. قالب فایل را بررسی کنید؛ فایل‌های SQL و فایل‌های رمزگذاری‌شده با رمز متفاوت در این بخش قابل‌بازیابی نیستند.") from exc
    if not isinstance(envelope, dict):
        raise BackupError("ساختار JSON بکاپ معتبر نیست؛ فایل باید شامل مشخصات نسخه و جدول‌های بازی باشد.")
    if envelope.get("format") != FORMAT or envelope.get("version") != VERSION:
        raise BackupError("این فایل، بکاپ معتبر شاه شاهان یا نسخه سازگار نیست.")
    tables = envelope.get("tables")
    if not isinstance(tables, dict) or not tables:
        raise BackupError("اطلاعات جدول‌های بکاپ خالی یا نامعتبر است.")
    for name, item in tables.items():
        if not TABLE_PATTERN.fullmatch(name) or not isinstance(item, dict):
            raise BackupError("نام جدول در فایل بکاپ معتبر نیست.")
        if not isinstance(item.get("columns"), list) or not isinstance(item.get("data"), str):
            raise BackupError("ساختار اطلاعات جدول در فایل بکاپ نامعتبر است.")
        rows = json.loads(item["data"])
        if not isinstance(rows, list) or len(rows) != int(item.get("count", -1)):
            raise BackupError("تعداد ردیف‌های فایل بکاپ با اطلاعات آن مطابقت ندارد.")
    return envelope


def _dependency_order(conn, names: list[str]) -> list[str]:
    allowed = set(names)
    edges = {name: set() for name in names}
    indegree = {name: 0 for name in names}
    rows = conn.execute(
        """SELECT tc.table_name, ccu.table_name AS parent_table
           FROM information_schema.table_constraints tc
           JOIN information_schema.constraint_column_usage ccu
             ON tc.constraint_name=ccu.constraint_name
            AND tc.constraint_schema=ccu.constraint_schema
           WHERE tc.constraint_type='FOREIGN KEY'
             AND tc.constraint_schema=current_schema()"""
    ).fetchall()
    for row in rows:
        child, parent = row["table_name"], row["parent_table"]
        if child in allowed and parent in allowed and child not in edges[parent]:
            edges[parent].add(child)
            indegree[child] += 1
    ready = sorted(name for name, degree in indegree.items() if degree == 0)
    ordered = []
    while ready:
        name = ready.pop(0)
        ordered.append(name)
        for child in sorted(edges[name]):
            indegree[child] -= 1
            if indegree[child] == 0:
                ready.append(child)
                ready.sort()
    ordered.extend(sorted(allowed - set(ordered)))
    return ordered


def restore_backup(conn, envelope: dict) -> dict:
    backup_tables = envelope["tables"]
    current = _tables(conn)
    missing = sorted(set(current) - set(backup_tables))
    extra = sorted(set(backup_tables) - set(current))
    if missing or extra:
        raise BackupError("ساختار دیتابیس مقصد با بکاپ یکسان نیست؛ جدول‌های غایب: " + ", ".join(missing[:8]) + "؛ جدول‌های اضافه: " + ", ".join(extra[:8]))
    order = _dependency_order(conn, current)
    for name in current:
        expected = [row["column_name"] for row in conn.execute(
            """SELECT column_name FROM information_schema.columns
               WHERE table_schema=current_schema() AND table_name=%s ORDER BY ordinal_position""",
            (name,)
        ).fetchall()]
        if backup_tables[name]["columns"] != expected:
            raise BackupError(f"ساختار جدول {name} با نسخه فعلی بازی سازگار نیست.")
    restored = {}
    with conn.transaction():
        conn.execute("SET CONSTRAINTS ALL DEFERRED")
        for name in reversed(order):
            conn.execute(f"DELETE FROM {_ident(name)}")
        for name in order:
            item = backup_tables[name]
            columns = item["columns"]
            rows = json.loads(item["data"])
            if not rows or not columns:
                restored[name] = 0
                continue
            col_sql = ",".join(_ident(col) for col in columns)
            placeholders = ",".join(["%s"] * len(columns))
            statement = f"INSERT INTO {_ident(name)} ({col_sql}) VALUES ({placeholders})"
            column_types = {
                row["column_name"]: row["data_type"]
                for row in conn.execute(
                    """SELECT column_name,data_type FROM information_schema.columns
                       WHERE table_schema=current_schema() AND table_name=%s""", (name,)
                ).fetchall()
            }
            for row in rows:
                if set(row) != set(columns):
                    raise BackupError(f"ساختار ردیف‌های جدول {name} ناقص است.")
                values = []
                for column in columns:
                    value = row[column]
                    if value is not None and column_types.get(column) == "jsonb" and isinstance(value, (dict, list)):
                        value = Jsonb(value)
                    elif value is not None and column_types.get(column) == "json" and isinstance(value, (dict, list)):
                        value = Json(value)
                    values.append(value)
                conn.execute(statement, tuple(values))
            restored[name] = len(rows)
        sequences = conn.execute(
            """SELECT table_name,column_name FROM information_schema.columns
               WHERE table_schema=current_schema()
                 AND (is_identity='YES' OR column_default LIKE 'nextval(%')"""
        ).fetchall()
        for row in sequences:
            table, column = row["table_name"], row["column_name"]
            if table not in restored:
                continue
            conn.execute(
                "SELECT setval(pg_get_serial_sequence(%s,%s), GREATEST(COALESCE((SELECT MAX(" +
                _ident(column) + ") FROM " + _ident(table) + "),0),1), " +
                "EXISTS(SELECT 1 FROM " + _ident(table) + "))",
                (table, column),
            )
    return {"tables": len(restored), "rows": sum(restored.values()), "players": restored.get("kok_players", 0)}


def backup_directory() -> Path:
    return Path(os.getenv("BACKUP_DIR", "/data/backups")).expanduser()


def save_backup(directory: Path, filename: str, payload: bytes, keep: int = 8) -> Path:
    directory.mkdir(parents=True, exist_ok=True)
    target = directory / filename
    target.write_bytes(payload)
    candidates = sorted(
        (p for p in directory.glob("shah-backup-*") if p.is_file()),
        key=lambda p: p.stat().st_mtime,
        reverse=True,
    )
    for old in candidates[max(1, keep):]:
        try:
            old.unlink()
        except OSError:
            pass
    return target


def list_backups(directory: Path) -> list[dict]:
    if not directory.is_dir():
        return []
    files = sorted(
        (p for p in directory.glob("shah-backup-*") if p.is_file()),
        key=lambda p: p.stat().st_mtime,
        reverse=True,
    )
    return [{"name": p.name, "size": p.stat().st_size,
             "modified": datetime.fromtimestamp(p.stat().st_mtime, timezone.utc)}
            for p in files[:30]]
