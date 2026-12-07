import unittest
from datetime import datetime, timezone

from medieval_app.economy import current_cycle, _render_report, gold_coin_income
from medieval_app.db import BUILDINGS, BUILDING_DAILY_INCOME


class SixHourEconomyTests(unittest.TestCase):
    def test_gold_coin_income_is_less_than_silver_income(self):
        self.assertEqual(gold_coin_income(1000), 100)
        self.assertEqual(gold_coin_income(9), 0)

    def test_cycle_is_aligned_to_six_hour_iran_windows(self):
        value = datetime(2026, 12, 5, 14, 37, tzinfo=timezone.utc)
        self.assertEqual(current_cycle(value), datetime(2026, 12, 5, 14, 30, tzinfo=timezone.utc))

    def test_cycle_normalizes_offset_aware_datetime_to_iran_windows(self):
        from datetime import timedelta
        value = datetime(2026, 12, 5, 16, 20, tzinfo=timezone(timedelta(hours=2)))
        self.assertEqual(current_cycle(value), datetime(2026, 12, 5, 8, 30, tzinfo=timezone.utc))

    def test_every_building_has_a_positive_daily_treasury_income(self):
        self.assertEqual(set(BUILDING_DAILY_INCOME), set(BUILDINGS))
        self.assertTrue(all(value > 0 for value in BUILDING_DAILY_INCOME.values()))
        self.assertEqual(BUILDING_DAILY_INCOME["bank"], 500000)
        self.assertTrue(all(value <= 12000 for key, value in BUILDING_DAILY_INCOME.items() if key != "bank"))

    def test_report_contains_treasury_resources_units_buildings_and_next_payment(self):
        report = {
            "display_name": "تیمور",
            "realm": "امپراتوری تیموری",
            "cycle_start": "2026-12-05T12:00:00+00:00",
            "money_before": 1000,
            "money_added": 1500,
            "money_after": 2500,
            "resources_added": {"food": 3000},
            "resources_consumed": {"raw_iron": 1200, "coal": 300},
            "equipment_added": {"sword": 10},
            "units_added": {"swordsmen": 500},
            "gold_coin_before": 50, "gold_coin_added": 15, "gold_coin_after": 65,
            "buildings": [{
                "key": "farm", "level": 2, "product": "food", "amount": 3000, "cash_income": 400, "gold_income": 40,
            }],
        }
        message = _render_report(report)
        self.assertIn("موجودی پیش از واریز", message)
        self.assertIn("مبلغ واریزی نقره", message)
        self.assertIn("موجودی نهایی نقره", message)
        self.assertIn("سکه طلا", message)
        self.assertIn("غلات و آذوقه", message)
        self.assertIn("شمشیرزنان پیاده", message)
        self.assertIn("مزرعه غلات", message)
        self.assertIn("خزانه: <b>+400</b>", message)
        self.assertIn("طلا: <b>+40</b>", message)
        self.assertIn("درآمد سکه طلا", message)
        self.assertIn("21:30 به‌وقت ایران", message)
        self.assertIn("مواد مصرف‌شده در زنجیره تولید", message)
        self.assertIn("شمشیر", message)


    def test_public_effect_is_included_in_settlement_report(self):
        report = {
            'display_name': 'تیمور', 'realm': 'امپراتوری تیموری',
            'cycle_start': '2026-12-05T12:00:00+00:00',
            'money_before': 100, 'money_added': 20, 'money_after': 120,
            'building_income': 10, 'tax_income': 10,
            'resources_added': {}, 'units_added': {}, 'buildings': [],
            'public_effect': {
                'morale_before': 55, 'morale_after': 48,
                'population_before': 1000000, 'population_after': 997500,
                'population_loss': 2500, 'tax_income': 478,
                'shortages': {'food': {'required': 120, 'available': 0, 'missing': 120}},
                'war_count': 1, 'battle_count': 0,
            },
        }
        message = _render_report(report)
        self.assertIn('رضایت عمومی', message)
        self.assertIn('کمبودهای معیشتی', message)
        self.assertIn('جنگ‌های فعال', message)
        self.assertIn('کاهش جمعیت', message)


if __name__ == "__main__":
    unittest.main()
