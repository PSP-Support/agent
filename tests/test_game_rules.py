import unittest
from medieval_app.db import RESOURCES, UNITS, BUILDINGS

class StarterCatalogTests(unittest.TestCase):
    def test_eight_resources_start_at_two_thousand(self):
        self.assertEqual(len(RESOURCES), 8)
        self.assertTrue(all(v == 2000 for v in RESOURCES.values()))
    def test_eleven_unit_types_start_at_fifteen_hundred(self):
        self.assertEqual(len(UNITS), 11)
        self.assertTrue(all(v == 1500 for v in UNITS.values()))
    def test_eighteen_buildings_have_cost_and_production(self):
        self.assertEqual(len(BUILDINGS), 18)
        self.assertTrue(all(cost and output > 0 and product for cost, product, output in BUILDINGS.values()))

if __name__ == "__main__": unittest.main()
