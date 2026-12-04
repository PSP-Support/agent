import test from "node:test";
import assert from "node:assert/strict";
import { registerAdminHandlers } from "../handlers/admin.js";

test("admin module registers the command and international management callbacks", () => {
  const commands = [];
  const callbacks = [];
  const bot = {
    command: (name, handler) => commands.push({ name, handler }),
    callbackQuery: (pattern, handler) => callbacks.push({ pattern, handler }),
    on: () => {},
  };
  registerAdminHandlers({
    bot,
    pool: {},
    ownerTelegramId: "admin",
    internationalAllowed: async () => false,
    showAdminPanel: async () => {},
    country: () => null,
    edit: async () => {},
    K: () => ({}),
    say: async () => {},
    get: async () => null,
    money: String,
    fmt: String,
  });
  assert.deepEqual(commands.map(({ name }) => name), ["admin"]);
  assert.ok(callbacks.length >= 14);
  const patterns = callbacks.map(({ pattern }) => String(pattern));
  assert.ok(patterns.some((pattern) => pattern.includes("intlplayers:filter")));
  assert.ok(patterns.some((pattern) => pattern.includes("intlactivity")));
});
