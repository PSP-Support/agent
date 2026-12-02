import test from "node:test";
import assert from "node:assert/strict";
import { gzipSync } from "node:zlib";
import { BackupError, decodeBackup, summarize } from "../backup.js";

function packed(version = 1, tables = { game_players: { columns: ["telegram_id"], count: 2, data: '[{"telegram_id":"1"},{"telegram_id":"2"}]' } }) {
  return gzipSync(Buffer.from(JSON.stringify({
    format: "shah-shahanshah-backup",
    version,
    createdAt: "2026-12-02T00:00:00.000Z",
    tables,
  })));
}

test("decodes a valid backup and summarizes its table counts", () => {
  const envelope = decodeBackup(packed());
  const summary = summarize(envelope);
  assert.equal(summary.players, 2);
  assert.equal(summary.tableCount, 1);
  assert.equal(summary.totalRows, 2);
});

test("rejects a file that is not a Shah Shahanshah backup", () => {
  assert.throws(() => decodeBackup(Buffer.from("not a backup")), (error) => {
    assert.ok(error instanceof BackupError);
    assert.equal(error.code, "BAD_FORMAT");
    return true;
  });
});

test("rejects backups created by a newer format version", () => {
  assert.throws(() => decodeBackup(packed(2)), (error) => {
    assert.ok(error instanceof BackupError);
    assert.equal(error.code, "TOO_NEW");
    return true;
  });
});

test("rejects a backup containing non-game table names", () => {
  assert.throws(() => decodeBackup(packed(1, {
    users: { columns: ["id"], count: 0, data: "[]" },
  })), (error) => {
    assert.ok(error instanceof BackupError);
    assert.equal(error.code, "BAD_FILE");
    return true;
  });
});
