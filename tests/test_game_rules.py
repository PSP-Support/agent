import unittest
from medieval_app.db import RESOURCES, UNITS, BUILDINGS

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

if __name__ == "__main__": unittest.main()
