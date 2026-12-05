import unittest
from medieval_app.db import RESOURCES, UNITS, BUILDINGS, resource_unit, unit_count_unit

class StarterCatalogTests(unittest.TestCase):
    def test_eight_original_resources_keep_their_starting_values(self):
        original = {"money", "gold", "iron", "stones", "wood", "food", "meat", "clothes"}
        self.assertTrue(original.issubset(RESOURCES))
        self.assertTrue(all(RESOURCES[key] == 2000 for key in original))
        self.assertTrue({"coal", "silver", "jewelry", "tools"}.issubset(RESOURCES))
        self.assertTrue(all(RESOURCES[key] == 0 for key in ("coal", "silver", "jewelry", "tools")))
    def test_eleven_unit_types_start_at_fifteen_hundred(self):
        self.assertEqual(len(UNITS), 11)
        self.assertTrue(all(v == 1500 for v in UNITS.values()))
    def test_twenty_two_buildings_have_cost_and_production(self):
        self.assertEqual(len(BUILDINGS), 22)
        self.assertTrue(all(cost and output > 0 and product for cost, product, output in BUILDINGS.values()))

class AssetMeasurementTests(unittest.TestCase):
    def test_resources_have_explicit_measurement_units(self):
        expected = {
            "money": "سکه", "gold": "گرم", "silver": "گرم",
            "iron": "تن", "stones": "تن", "wood": "متر مکعب",
            "food": "تن", "meat": "تن", "coal": "تن",
            "clothes": "دست", "jewelry": "قطعه", "tools": "قطعه",
        }
        for key, unit in expected.items():
            self.assertEqual(resource_unit(key), unit)

    def test_military_assets_use_countable_units(self):
        self.assertEqual(unit_count_unit("swordsmen"), "نفر")
        self.assertEqual(unit_count_unit("large_cannons"), "قبضه")
        self.assertEqual(unit_count_unit("large_ships"), "فروند")
        self.assertEqual(unit_count_unit("caravans"), "کاروان")


if __name__ == "__main__": unittest.main()
