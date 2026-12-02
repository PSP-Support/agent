-- Reverse the legacy ×1000 monetary migration so balances and income return
-- to the intended base-dollar economy. Runs only if migration 002 was applied.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM schema_migrations WHERE version='002') THEN
    UPDATE game_players
    SET treasury=ROUND(COALESCE(treasury,0)::numeric/1000)::bigint,
        wage=ROUND(COALESCE(wage,0)::numeric/1000)::bigint,
        service_budget=ROUND(COALESCE(service_budget,0)::numeric/1000)::bigint;

    UPDATE game_ledger
    SET amount=ROUND(COALESCE(amount,0)::numeric/1000)::bigint,
        balance=ROUND(COALESCE(balance,0)::numeric/1000)::bigint;

    UPDATE game_stocks
    SET price=ROUND(COALESCE(price,0)::numeric/1000)::bigint;

    UPDATE game_commodities
    SET price=ROUND(COALESCE(price,0)::numeric/1000)::bigint;

    UPDATE game_trade
    SET unit_price=ROUND(COALESCE(unit_price,0)::numeric/1000)::bigint;

    UPDATE game_trade_contracts
    SET transit_cost=ROUND(COALESCE(transit_cost,0)::numeric/1000)::bigint,
        offer_quantity=CASE WHEN offer_resource='cash'
          THEN ROUND(COALESCE(offer_quantity,0)::numeric/1000)::bigint
          ELSE offer_quantity END,
        want_quantity=CASE WHEN want_resource='cash'
          THEN ROUND(COALESCE(want_quantity,0)::numeric/1000)::bigint
          ELSE want_quantity END;

    UPDATE game_weapon_market
    SET unit_price=ROUND(COALESCE(unit_price,0)::numeric/1000)::bigint;

    UPDATE game_exchange_orders
    SET unit_price=ROUND(COALESCE(unit_price,0)::numeric/1000)::bigint;

    UPDATE game_international_loans
    SET amount=ROUND(COALESCE(amount,0)::numeric/1000)::bigint;

    ALTER TABLE game_players ALTER COLUMN treasury SET DEFAULT 100000;
    ALTER TABLE game_players ALTER COLUMN wage SET DEFAULT 100;
    ALTER TABLE game_players ALTER COLUMN service_budget SET DEFAULT 1000;
  END IF;
END $$;
