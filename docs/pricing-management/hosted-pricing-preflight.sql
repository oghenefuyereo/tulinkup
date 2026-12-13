-- Read-only: run in Supabase SQL Editor; share results, not credentials or user data.
SELECT table_name, grantee, privilege_type
FROM information_schema.table_privileges
WHERE table_schema='public' AND table_name IN ('platform_settings','tutor_profiles','bookings','group_classes','group_class_enrollments','payments')
AND grantee IN ('tulinkup_backend','anon','authenticated','PUBLIC')
ORDER BY table_name,grantee,privilege_type;

SELECT table_name,grantee,privilege_type,string_agg(column_name, ', ' ORDER BY column_name) AS columns
FROM information_schema.column_privileges
WHERE table_schema='public' AND table_name IN ('platform_settings','tutor_profiles','bookings','group_classes','group_class_enrollments','payments')
AND grantee IN ('tulinkup_backend','anon','authenticated','PUBLIC')
GROUP BY table_name,grantee,privilege_type
ORDER BY table_name,grantee,privilege_type;

SELECT rolname,rolsuper,rolbypassrls,rolinherit,rolcreaterole,rolcreatedb
FROM pg_roles WHERE rolname IN ('tulinkup_backend','anon','authenticated');

SELECT c.relname AS table_name,pg_get_userbyid(c.relowner) AS table_owner,c.relrowsecurity,c.relforcerowsecurity
FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
WHERE n.nspname='public' AND c.relname IN ('platform_settings','tutor_profiles','bookings','group_classes','group_class_enrollments','payments')
ORDER BY c.relname;

SELECT event_object_table,trigger_name,event_manipulation,action_timing,action_statement
FROM information_schema.triggers
WHERE event_object_schema='public' AND event_object_table IN ('platform_settings','tutor_profiles','bookings','group_classes','group_class_enrollments','payments')
ORDER BY event_object_table,trigger_name,event_manipulation;
