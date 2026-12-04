import unittest
from types import SimpleNamespace

from python_runtime.medieval_rules import (
    BUILDING_COSTS,
    BUILDING_DEFAULTS,
    BUILDING_OUTPUTS,
    RESOURCE_DEFAULTS,
    TRADE_SETTINGS_DEFAULTS,
    UNIT_DEFAULTS,
    change_resource,
    initialize_test_realm,
    source_defaults,
)


class MedievalRulesTests(unittest.TestCase):
    def test_source_resource_and_unit_starting_values_are_preserved(self):
        self.assertEqual(set(RESOURCE_DEFAULTS), {
            "money", "gold", "iron", "stones", "wood", "food", "meat", "clothes"
        })
        self.assertTrue(all(value == 2000 for value in RESOURCE_DEFAULTS.values()))
        self.assertTrue(all(value == 1500 for value in UNIT_DEFAULTS.values()))
        self.assertTrue(all(value == 0 for value in BUILDING_DEFAULTS.values()))

    def test_source_building_costs_and_weekly_outputs_are_preserved(self):
        self.assertEqual(BUILDING_COSTS["stone_factory"], {"wood": 500, "money": 500})
        self.assertEqual(BUILDING_OUTPUTS["farm"], ("resource", "food", 1500))
        self.assertEqual(BUILDING_OUTPUTS["swordsmen_camp"], ("unit", "swordsmen", 500))
        self.assertEqual(len(BUILDING_COSTS), 18)
        self.assertEqual(len(BUILDING_OUTPUTS), 18)

    def test_trade_defaults_match_reference_project(self):
        self.assertEqual(TRADE_SETTINGS_DEFAULTS["sea_min_per_unit"], 30)
        self.assertEqual(TRADE_SETTINGS_DEFAULTS["land_min_per_unit"], 45)
        self.assertEqual(TRADE_SETTINGS_DEFAULTS["offer_expiry_min"], 120)
        self.assertEqual(TRADE_SETTINGS_DEFAULTS["cap_caravan"], 250)
        self.assertEqual(TRADE_SETTINGS_DEFAULTS["toll_sue"], 500)
        self.assertEqual(TRADE_SETTINGS_DEFAULTS["toll_kie"], 150)

    def test_source_defaults_are_defensive_copies(self):
        defaults = source_defaults()
        defaults["resources"]["gold"] = 0
        defaults["building_costs"]["stone_factory"]["wood"] = 0
        self.assertEqual(RESOURCE_DEFAULTS["gold"], 2000)
        self.assertEqual(BUILDING_COSTS["stone_factory"]["wood"], 500)

    def test_production_cannot_be_seeded_with_test_starter_values(self):
        with self.assertRaisesRegex(RuntimeError, "APP_ENV=test"):
            initialize_test_realm(object(), 100, SimpleNamespace(app_env="production"))

    def test_resource_changes_require_initialized_player(self):
        with self.assertRaisesRegex(KeyError, "Unknown medieval resource"):
            change_resource(object(), 100, "diamonds", 5)
        with self.assertRaisesRegex(ValueError, "non-zero integer"):
            change_resource(object(), 100, "gold", 0)


if __name__ == "__main__":
    unittest.main()
