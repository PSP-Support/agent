import unittest

from python_runtime.config import load_settings


class PythonRuntimeConfigTests(unittest.TestCase):
    def base(self):
        return {
            "APP_ENV": "production",
            "BOT_TOKEN": "12345:example-token",
            "DATABASE_URL": "postgresql://user:pass@localhost/game",
            "OWNER_TELEGRAM_ID": "123456",
        }

    def test_reads_existing_production_variable_names(self):
        settings = load_settings(self.base())
        self.assertEqual(settings.bot_token, "12345:example-token")
        self.assertEqual(settings.database_url, "postgresql://user:pass@localhost/game")
        self.assertEqual(settings.owner_telegram_id, 123456)
        self.assertEqual(settings.port, 3000)
        self.assertEqual(settings.openai_model, "gpt-6.2-sol")
        self.assertTrue(settings.backup_enabled)

    def test_preserves_existing_panel_and_backup_settings(self):
        env = self.base()
        env.update({
            "PORT": "8080",
            "WEB_ADMIN_SESSION_SECRET": "a" * 40,
            "PUBLIC_BASE_URL": "https://example.test",
            "BOT_USERNAME": "@king_test_bot",
            "BACKUP_ADMIN_IDS": "222,333",
            "BACKUP_PASSPHRASE": "backup-secret",
            "BACKUP_DIR": "/data/backups",
            "BACKUP_KEEP": "12",
        })
        settings = load_settings(env)
        self.assertEqual(settings.port, 8080)
        self.assertEqual(settings.web_admin_session_secret, "a" * 40)
        self.assertEqual(settings.public_base_url, "https://example.test")
        self.assertEqual(settings.bot_username, "king_test_bot")
        self.assertEqual(settings.backup_dir, "/data/backups")
        self.assertEqual(settings.backup_keep, 12)
        self.assertEqual(set(settings.backup_admin_ids), {123456, 222, 333})

    def test_test_mode_uses_existing_test_variables(self):
        env = self.base()
        env.update({
            "APP_ENV": "test",
            "TEST_BOT_TOKEN": "54321:test-token",
            "TEST_DATABASE_URL": "postgresql://user:pass@localhost/game_test",
            "TEST_OWNER_TELEGRAM_ID": "654321",
        })
        settings = load_settings(env)
        self.assertEqual(settings.bot_token, "54321:test-token")
        self.assertEqual(settings.database_url, "postgresql://user:pass@localhost/game_test")
        self.assertEqual(settings.owner_telegram_id, 654321)

    def test_test_mode_rejects_production_database_reuse(self):
        env = self.base()
        env.update({
            "APP_ENV": "test",
            "TEST_BOT_TOKEN": "54321:test-token",
            "TEST_DATABASE_URL": env["DATABASE_URL"],
            "TEST_OWNER_TELEGRAM_ID": "654321",
        })
        with self.assertRaisesRegex(ValueError, "separate TEST_DATABASE_URL"):
            load_settings(env)

    def test_reference_bot_aliases_are_optional(self):
        env = self.base()
        env.update({"ADMIN_ID": "222", "CHANNEL_ID": "@news", "WAR_CHANNEL_ID": "@war"})
        settings = load_settings(env)
        self.assertEqual(settings.owner_telegram_id, 123456)
        self.assertEqual(settings.channel_id, "@news")
        self.assertEqual(settings.war_channel_id, "@war")

    def test_legacy_admin_alias_is_fallback_only(self):
        env = {
            "BOT_TOKEN": "12345:example-token",
            "DATABASE_URL": "postgresql://user:pass@localhost/game",
            "ADMIN_ID": "123456",
        }
        settings = load_settings(env)
        self.assertEqual(settings.owner_telegram_id, 123456)

    def test_invalid_ssl_mode_is_rejected(self):
        env = self.base()
        env["DATABASE_SSL"] = "sometimes"
        with self.assertRaisesRegex(ValueError, "DATABASE_SSL"):
            load_settings(env)


if __name__ == "__main__":
    unittest.main()
