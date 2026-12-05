import unittest
from datetime import datetime, timezone

from medieval_app.economy import current_cycle, _render_report


class SixHourEconomyTests(unittest.TestCase):
    def test_cycle_is_aligned_to_six_hour_utc_windows(self):
        value = datetime(2026, 12, 5, 14, 37, tzinfo=timezone.utc)
        self.assertEqual(current_cycle(value), datetime(2026, 12, 5, 12, 0, tzinfo=timezone.utc))

    def test_cycle_normalizes_offset_aware_datetime_to_utc(self):
        from datetime import timedelta
        value = datetime(2026, 12, 5, 16, 20, tzinfo=timezone(timedelta(hours=2)))
        self.assertEqual(current_cycle(value), datetime(2026, 12, 5, 12, 0, tzinfo=timezone.utc))

    def test_report_contains_treasury_resources_units_buildings_and_next_payment(self):
        report = {
            "display_name": "تیمور",
            "realm": "امپراتوری تیموری",
            "cycle_start": "2026-12-05T12:00:00+00:00",
            "money_before": 1000,
            "money_added": 1500,
            "money_after": 2500,
            "resources_added": {"money": 1500, "food": 3000},
            "units_added": {"swordsmen": 500},
            "buildings": [{
                "key": "farm", "level": 2, "product": "food", "amount": 3000,
            }],
        }
        message = _render_report(report)
        self.assertIn("موجودی پیش از واریز", message)
        self.assertIn("مبلغ واریزی این دوره", message)
        self.assertIn("موجودی نهایی خزانه", message)
        self.assertIn("غلات و آذوقه", message)
        self.assertIn("شمشیرزنان پیاده", message)
        self.assertIn("مزرعه غلات", message)
        self.assertIn("18:00 UTC", message)


if __name__ == "__main__":
    unittest.main()
