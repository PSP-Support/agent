import unittest

from medieval_app.realms import (
    REALMS, REALM_BY_ID, CONTINENTS, REGION_NAMES, regions_for, realms_for,
    RULER_SUGGESTIONS, STARTING_PROFILES,
)


class RealmCatalogueTests(unittest.TestCase):
    def test_catalogue_has_unique_stable_ids(self):
        ids = [realm["id"] for realm in REALMS]
        self.assertEqual(len(ids), len(set(ids)))
        self.assertEqual(len(REALMS), 92)
        self.assertEqual(set(ids), set(REALM_BY_ID))

    def test_every_realm_has_required_historical_fields(self):
        for realm in REALMS:
            for field in ("name", "type", "capital", "continent", "region"):
                self.assertTrue(realm[field], (realm["id"], field))
            self.assertIn(realm["continent"], dict(CONTINENTS))
            self.assertIn(realm["region"], REGION_NAMES[realm["continent"]])

    def test_region_lists_are_alphabetical_and_complete(self):
        for continent, _ in CONTINENTS:
            for region, _ in regions_for(continent):
                names = [realm["name"] for realm in realms_for(continent, region)]
                self.assertEqual(names, sorted(names))
                self.assertTrue(names)

    def test_vassal_metadata_does_not_remove_playable_realms(self):
        self.assertIn("crimea", REALM_BY_ID)
        self.assertIn("moscow", REALM_BY_ID)
        self.assertIn("bohemia", REALM_BY_ID)

    def test_each_realm_has_distinct_starting_profile(self):
        self.assertEqual(set(STARTING_PROFILES), set(REALM_BY_ID))
        for profile in STARTING_PROFILES.values():
            self.assertGreater(profile["population"], 0)
            self.assertGreater(profile["resource_multiplier"], 0)
            self.assertGreater(profile["unit_multiplier"], 0)
        self.assertGreater(STARTING_PROFILES["ming"]["population"], STARTING_PROFILES["venice"]["population"])

    def test_each_region_has_name_suggestions(self):
        self.assertEqual(set(RULER_SUGGESTIONS), set(dict(CONTINENTS)))
        self.assertTrue(all(len(names) >= 3 for names in RULER_SUGGESTIONS.values()))


if __name__ == "__main__":
    unittest.main()
