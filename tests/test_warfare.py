import unittest

from medieval_app.warfare import COMBAT_UNITS, SCHEMA, _power


class WarfareModelTests(unittest.TestCase):
    def test_only_land_combat_units_are_deployed(self):
        self.assertIn("swordsmen", COMBAT_UNITS)
        self.assertIn("large_cannons", COMBAT_UNITS)
        self.assertNotIn("small_ships", COMBAT_UNITS)
        self.assertNotIn("caravans", COMBAT_UNITS)

    def test_combat_power_increases_with_force_and_equipment(self):
        base, count = _power({"swordsmen": 100}, {}, 75, 1.0)
        equipped, _ = _power({"swordsmen": 100}, {"armor": 100, "sword": 100}, 75, 1.0)
        larger, _ = _power({"swordsmen": 200}, {}, 75, 1.0)
        self.assertEqual(count, 100)
        self.assertGreater(equipped, base)
        self.assertGreater(larger, base)

    def test_morale_and_position_affect_power(self):
        rested, _ = _power({"swordsmen": 100}, {}, 90, 1.0)
        exhausted, _ = _power({"swordsmen": 100}, {}, 20, 1.0)
        fortified, _ = _power({"swordsmen": 100}, {}, 90, 1.25)
        self.assertGreater(rested, exhausted)
        self.assertGreater(fortified, rested)

    def test_campaign_schema_is_persistent_and_idempotent(self):
        self.assertIn("kok_war_campaigns", SCHEMA)
        self.assertIn("kok_war_area_control", SCHEMA)
        self.assertIn("kok_war_events", SCHEMA)
        self.assertIn("UNIQUE(campaign_id,event_key)", SCHEMA)
        self.assertIn("defense_front", SCHEMA)


if __name__ == "__main__":
    unittest.main()
