-- Protect every existing public table from direct anon/authenticated API access.
-- The CRM uses its own signed HttpOnly employee/customer cookies, not Supabase Auth JWTs.
-- All protected data access therefore runs through authenticated Next.js API routes using
-- the server-only Supabase service/secret key. The service_role bypasses RLS; browser
-- anon/authenticated roles receive an explicit deny policy.
DO $$
DECLARE
  item record;
BEGIN
  FOR item IN
    SELECT schemaname, tablename
    FROM pg_tables
    WHERE schemaname = 'public'
  LOOP
    EXECUTE format('ALTER TABLE %I.%I ENABLE ROW LEVEL SECURITY', item.schemaname, item.tablename);

    IF NOT EXISTS (
      SELECT 1
      FROM pg_policies
      WHERE schemaname = item.schemaname
        AND tablename = item.tablename
        AND policyname = 'deny_direct_api_access'
    ) THEN
      EXECUTE format(
        'CREATE POLICY deny_direct_api_access ON %I.%I FOR ALL TO anon, authenticated USING (false) WITH CHECK (false)',
        item.schemaname,
        item.tablename
      );
    END IF;
  END LOOP;
END
$$;
