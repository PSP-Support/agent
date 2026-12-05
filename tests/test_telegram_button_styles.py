import unittest

from medieval_app.game import styled_button


class TelegramButtonStyleTests(unittest.TestCase):
    def test_application_approval_is_green(self):
        button = styled_button("✅ تأیید", callback_data="admin:application:approve:123")
        self.assertEqual(button.to_dict()["style"], "success")

    def test_application_rejection_is_red(self):
        button = styled_button("❌ رد", callback_data="admin:application:reject:123")
        self.assertEqual(button.to_dict()["style"], "danger")

    def test_economy_menu_is_green(self):
        button = styled_button("🏭 توسعه اقتصادی", callback_data="g:economy")
        self.assertEqual(button.to_dict()["style"], "success")

    def test_army_menu_is_red(self):
        button = styled_button("⚔️ سپاه", callback_data="g:army")
        self.assertEqual(button.to_dict()["style"], "danger")

    def test_navigation_menu_is_blue(self):
        button = styled_button("🏰 قلمرو من", callback_data="g:realm")
        self.assertEqual(button.to_dict()["style"], "primary")


if __name__ == "__main__":
    unittest.main()
