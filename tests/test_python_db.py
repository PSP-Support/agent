import unittest
from types import SimpleNamespace

from python_runtime.db import sslmode_for_settings


class PostgresSettingsTests(unittest.TestCase):
    def settings(self, url, ssl="auto"):
        return SimpleNamespace(database_url=url, database_ssl=ssl)

    def test_railway_auto_enables_tls(self):
        self.assertEqual(
            sslmode_for_settings(self.settings("postgresql://u:p@containers-us-west-1.railway.app/db")),
            "require",
        )

    def test_explicit_disable_is_respected(self):
        self.assertEqual(
            sslmode_for_settings(self.settings("postgresql://u:p@localhost/db", "disable")),
            "disable",
        )

    def test_local_auto_leaves_driver_default(self):
        self.assertIsNone(
            sslmode_for_settings(self.settings("postgresql://u:p@localhost/db")),
        )

    def test_explicit_require_is_respected(self):
        self.assertEqual(
            sslmode_for_settings(self.settings("postgresql://u:p@localhost/db", "require")),
            "require",
        )


if __name__ == "__main__":
    unittest.main()
