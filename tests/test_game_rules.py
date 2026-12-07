import unittest
from medieval_app.db import RESOURCES, UNITS, BUILDINGS, BUILDING_DAILY_INCOME, resource_unit, unit_count_unit, CURRENCY_RATES, resource_sort_key, resource_importance

class StarterCatalogTests(unittest.TestCase):
    def test_eight_original_resources_keep_their_starting_values(self):
        original = {"money", "gold", "iron", "stones", "wood", "food", "meat", "clothes"}
        self.assertTrue(original.issubset(RESOURCES))
        self.assertTrue(all(RESOURCES[key] == 2000 for key in original))
        self.assertTrue({"coal", "silver", "jewelry", "tools", "gold_coin", "copper", "salt", "gems", "lead", "marble", "raw_iron", "fasteners", "metal_parts"}.issubset(RESOURCES))
        self.assertTrue(all(RESOURCES[key] == 0 for key in ("coal", "silver", "jewelry", "tools", "gold_coin", "copper", "salt", "gems", "lead", "marble", "raw_iron", "fasteners", "metal_parts")))
    def test_eleven_unit_types_start_at_fifteen_hundred(self):
        self.assertEqual(len(UNITS), 11)
        self.assertTrue(all(v == 1500 for v in UNITS.values()))
    def test_expanded_building_catalog_has_cost_and_production(self):
        self.assertGreaterEqual(len(BUILDINGS), 30)
        self.assertTrue(all(cost and output > 0 and product for cost, product, output in BUILDINGS.values()))
        self.assertTrue({"iron_mine", "silver_mine", "copper_mine", "salt_mine", "gem_mine", "lead_mine", "stone_quarry", "marble_quarry"}.issubset(BUILDINGS))
        self.assertEqual(BUILDINGS["iron_mine"][1], "raw_iron")
        self.assertEqual(BUILDINGS["iron_factory"][1], "iron")
        self.assertEqual(BUILDINGS["iron_factory"][2], 1000)
        self.assertGreater(BUILDING_DAILY_INCOME["bank"], 100000)

class AssetMeasurementTests(unittest.TestCase):
    def test_gold_coin_is_more_valuable_than_silver_coin(self):
        self.assertEqual(CURRENCY_RATES["gold_coin"], 10 * CURRENCY_RATES["money"])

    def test_resources_follow_importance_order(self):
        self.assertLess(resource_sort_key("food"), resource_sort_key("gold"))
        self.assertLess(resource_sort_key("money"), resource_sort_key("food"))
        self.assertEqual(resource_importance("money"), 100)
        self.assertGreater(resource_importance("gold_coin"), resource_importance("food"))

    def test_resources_have_explicit_measurement_units(self):
        expected = {
            "money": "سکه نقره", "gold_coin": "سکه طلا", "gold": "گرم", "silver": "گرم",
            "iron": "تن", "raw_iron": "تن", "stones": "تن", "wood": "متر مربع",
            "food": "تن", "meat": "تن", "coal": "تن",
            "clothes": "دست", "jewelry": "قطعه", "tools": "قطعه",
            "copper": "تن", "salt": "تن", "gems": "قیراط", "lead": "تن", "marble": "تن",
        }
        for key, unit in expected.items():
            self.assertEqual(resource_unit(key), unit)

    def test_military_assets_use_countable_units(self):
        self.assertEqual(unit_count_unit("swordsmen"), "نفر")
        self.assertEqual(unit_count_unit("large_cannons"), "قبضه")
        self.assertEqual(unit_count_unit("large_ships"), "فروند")
        self.assertEqual(unit_count_unit("caravans"), "کاروان")


from medieval_app.db import EQUIPMENT_RECIPES, EQUIPMENT_LABELS, EQUIPMENT_UNITS, EQUIPMENT_CATEGORY_LABELS
from medieval_app.public_order import calculate_public_effect, CONSUMPTION_PER_MILLION

class ArmyEquipmentTests(unittest.TestCase):
    def test_all_equipment_recipes_have_valid_resources_and_categories(self):
        self.assertEqual(len(EQUIPMENT_RECIPES), 14)
        for key, (category, costs, output) in EQUIPMENT_RECIPES.items():
            self.assertIn(category, EQUIPMENT_CATEGORY_LABELS)
            self.assertTrue(costs)
            self.assertGreater(output, 0)
            self.assertTrue(set(costs).issubset(RESOURCES))
            self.assertIn(key, EQUIPMENT_LABELS)
            self.assertIn(key, EQUIPMENT_UNITS)

class PublicOrderTests(unittest.TestCase):
    def test_stable_supplies_slightly_recover_morale_and_generate_tax(self):
        stock = {key: 10000 for key in RESOURCES}
        result = calculate_public_effect(10_000_000, 75, stock, 0)
        self.assertEqual(result['morale_after'], 76)
        self.assertEqual(result['population_after'], 10_000_000)
        self.assertGreater(result['tax_income'], 0)
        self.assertNotIn('money', result['consumed'])

    def test_shortages_and_war_reduce_morale_and_population_below_fifty(self):
        result = calculate_public_effect(10_000_000, 75, {}, 2)
        self.assertLess(result['morale_after'], 50)
        self.assertGreater(result['population_loss'], 0)
        self.assertLess(result['population_after'], result['population_before'])
        self.assertGreaterEqual(result['war_morale_loss'], 0)

    def test_low_morale_causes_population_and_tax_decline(self):
        stock = {key: 10000 for key in RESOURCES}
        healthy = calculate_public_effect(10_000_000, 80, stock, 0)
        troubled = calculate_public_effect(10_000_000, 40, stock, 0)
        self.assertLess(troubled["population_after"], healthy["population_after"])
        self.assertLess(troubled["tax_income"], healthy["tax_income"])

    def test_treasury_is_not_consumed_as_a_livelihood_resource(self):
        self.assertNotIn('money', CONSUMPTION_PER_MILLION)


if __name__ == "__main__": unittest.main()
