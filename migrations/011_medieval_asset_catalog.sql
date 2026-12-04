-- Seed the reference game's built-in medieval assets and production values.
-- ON CONFLICT DO NOTHING preserves any later admin-edited catalog entries.
INSERT INTO game_medieval_asset_catalog
  (asset_key, category, title_fa, base_cost, resource_costs, metadata)
VALUES
  ('money','resource','💵 پول',0,'{}'::jsonb,'{}'::jsonb),
  ('gold','resource','🏅 طلا',0,'{}'::jsonb,'{}'::jsonb),
  ('iron','resource','🪛 آهن',0,'{}'::jsonb,'{}'::jsonb),
  ('stones','resource','🪨 سنگ',0,'{}'::jsonb,'{}'::jsonb),
  ('wood','resource','🌲 چوب',0,'{}'::jsonb,'{}'::jsonb),
  ('food','resource','🍞 غذا',0,'{}'::jsonb,'{}'::jsonb),
  ('meat','resource','🍖 گوشت',0,'{}'::jsonb,'{}'::jsonb),
  ('clothes','resource','🥋 لباس',0,'{}'::jsonb,'{}'::jsonb),

  ('swordsmen','unit','🗡️ سرباز شمشیرزن',0,'{}'::jsonb,'{}'::jsonb),
  ('gunmen','unit','🔫 سرباز تفنگدار',0,'{}'::jsonb,'{}'::jsonb),
  ('cavalry_swordsmen','unit','🗡️ سواره‌نظام شمشیرزن',0,'{}'::jsonb,'{}'::jsonb),
  ('cavalry_gunmen','unit','🔫 سواره‌نظام تفنگدار',0,'{}'::jsonb,'{}'::jsonb),
  ('special_guard','unit','🛡️ گارد ویژه',0,'{}'::jsonb,'{}'::jsonb),
  ('medium_cannons','unit','🎯 توپ متوسط',0,'{}'::jsonb,'{}'::jsonb),
  ('large_cannons','unit','🎯 توپ بزرگ',0,'{}'::jsonb,'{}'::jsonb),
  ('small_ships','unit','⛵ کشتی کوچک',0,'{}'::jsonb,'{}'::jsonb),
  ('medium_ships','unit','🚢 کشتی متوسط',0,'{}'::jsonb,'{}'::jsonb),
  ('large_ships','unit','🛳️ کشتی بزرگ',0,'{}'::jsonb,'{}'::jsonb),
  ('caravans','unit','🐫 کاروان',0,'{}'::jsonb,'{}'::jsonb),

  ('stone_factory','building','🏭 کارخونه سنگ',0,'{"wood":500,"money":500}'::jsonb,'{"output":{"resource":"stones","per_level_week":1500},"max_level":0}'::jsonb),
  ('wood_factory','building','🏭 کارخونه چوب',0,'{"stones":500,"money":500}'::jsonb,'{"output":{"resource":"wood","per_level_week":1500},"max_level":0}'::jsonb),
  ('iron_factory','building','🏭 کارخونه آهن',0,'{"stones":500,"money":500}'::jsonb,'{"output":{"resource":"iron","per_level_week":1500},"max_level":0}'::jsonb),
  ('gold_mine','building','⛏ معدن طلا',0,'{"wood":500,"stones":500,"money":500}'::jsonb,'{"output":{"resource":"gold","per_level_week":1500},"max_level":0}'::jsonb),
  ('farm','building','🌾 زمین کشاورزی',0,'{"wood":500,"stones":500}'::jsonb,'{"output":{"resource":"food","per_level_week":1500},"max_level":0}'::jsonb),
  ('animal_farm','building','🐄 دامداری',0,'{"wood":500,"iron":500,"stones":500}'::jsonb,'{"output":{"resource":"meat","per_level_week":1500},"max_level":0}'::jsonb),
  ('clothes_factory','building','🧵 کارخانه لباس',0,'{"gold":500,"money":500,"stones":500}'::jsonb,'{"output":{"resource":"clothes","per_level_week":1500},"max_level":0}'::jsonb),
  ('bank','building','🏦 بانک',0,'{"stones":500,"iron":500,"gold":500}'::jsonb,'{"output":{"resource":"money","per_level_week":1500},"max_level":0}'::jsonb),
  ('swordsmen_camp','building','⚔️ کمپ سرباز شمشیرزن',0,'{"money":500,"stones":500,"wood":500}'::jsonb,'{"output":{"unit":"swordsmen","per_level_week":500},"max_level":0}'::jsonb),
  ('gunmen_camp','building','⚔️ کمپ سرباز تفنگدار',0,'{"money":500,"gold":500,"iron":500}'::jsonb,'{"output":{"unit":"gunmen","per_level_week":500},"max_level":0}'::jsonb),
  ('cavalry_swordsmen_camp','building','⚔️ کمپ سواره‌نظام شمشیرزن',0,'{"iron":500,"gold":250,"stones":500,"money":250}'::jsonb,'{"output":{"unit":"cavalry_swordsmen","per_level_week":500},"max_level":0}'::jsonb),
  ('cavalry_gunmen_camp','building','⚔️ کمپ سواره‌نظام تفنگدار',0,'{"gold":800,"stones":800,"money":500}'::jsonb,'{"output":{"unit":"cavalry_gunmen","per_level_week":500},"max_level":0}'::jsonb),
  ('special_guard_camp','building','⚔️ کمپ گارد ویژه',0,'{"money":1000,"stones":1000,"wood":1000}'::jsonb,'{"output":{"unit":"special_guard","per_level_week":500},"max_level":0}'::jsonb),
  ('medium_cannon_factory','building','🔧 کارخانه توپ متوسط',0,'{"iron":500,"money":250,"wood":250}'::jsonb,'{"output":{"unit":"medium_cannons","per_level_week":1500},"max_level":0}'::jsonb),
  ('large_cannon_factory','building','🔧 کارخانه توپ بزرگ',0,'{"iron":500,"stones":500,"money":250,"gold":200}'::jsonb,'{"output":{"unit":"large_cannons","per_level_week":1500},"max_level":0}'::jsonb),
  ('small_shipyard','building','⚓ کشتی‌سازی کوچک',0,'{"iron":200,"wood":200,"money":200}'::jsonb,'{"output":{"unit":"small_ships","per_level_week":500},"max_level":0}'::jsonb),
  ('medium_shipyard','building','⚓ کشتی‌سازی متوسط',0,'{"iron":500,"wood":500,"money":500}'::jsonb,'{"output":{"unit":"medium_ships","per_level_week":500},"max_level":0}'::jsonb),
  ('large_shipyard','building','⚓ کشتی‌سازی بزرگ',0,'{"iron":1000,"wood":1000,"money":1000}'::jsonb,'{"output":{"unit":"large_ships","per_level_week":500},"max_level":0}'::jsonb)
ON CONFLICT (asset_key) DO NOTHING;

INSERT INTO game_medieval_trade_settings (setting_key, setting_value)
VALUES
  ('sea_min_per_unit',30),('land_min_per_unit',45),('fee_per_unit',20),
  ('cap_small',500),('cap_medium',1500),('cap_large',4000),
  ('cap_caravan',250),('caravan_cost',50),('offer_expiry_min',120),
  ('toll_sue',500),('toll_pan',500),('toll_kie',150),('toll_dan',50),
  ('toll_gib',100),('toll_bos',100),('toll_dar',100),('toll_hor',100),
  ('toll_bab',100),('toll_mal',200),('toll_sun',100),('toll_lom',100),
  ('toll_tsu',100),('toll_ber',100),('toll_mag',150),('toll_moz',50),
  ('toll_sin',50),('toll_sah',100),('toll_cau',100),('toll_zag',100),
  ('toll_pam',150),('toll_khy',100)
ON CONFLICT (setting_key) DO NOTHING;
