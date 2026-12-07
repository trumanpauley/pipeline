-- A text fingerprint of everything the migrations define in app/api (function
-- bodies and ACLs, columns, constraints, indexes, triggers incl. the one on
-- auth.users, RLS and table ACLs). run.sh compares it after each rollback with
-- the state reached by applying only the earlier migrations, so a rollback
-- that forgets to restore a replaced function or constraint fails the run.
\pset format unaligned
\pset tuples_only on
select 'fn ' || p.oid::regprocedure::text || ' ' || md5(pg_get_functiondef(p.oid))
       || ' acl=' || coalesce(p.proacl::text, '(default)')
from pg_proc p where p.pronamespace in ('app'::regnamespace, 'api'::regnamespace) order by 1;
select 'col ' || c.oid::regclass::text || '.' || a.attname || ' ' || format_type(a.atttypid, a.atttypmod)
       || ' nn=' || a.attnotnull || ' identity=' || a.attidentity::text
       || ' default=' || coalesce(pg_get_expr(d.adbin, d.adrelid), '')
from pg_attribute a
join pg_class c on c.oid = a.attrelid
left join pg_attrdef d on d.adrelid = a.attrelid and d.adnum = a.attnum
where c.relnamespace in ('app'::regnamespace, 'api'::regnamespace) and c.relkind in ('r', 'v', 'm', 'p')
  and a.attnum > 0 and not a.attisdropped
order by 1;
select 'con ' || co.conrelid::regclass::text || ' ' || co.conname || ' ' || pg_get_constraintdef(co.oid)
from pg_constraint co where co.connamespace in ('app'::regnamespace, 'api'::regnamespace) order by 1;
select 'idx ' || pg_get_indexdef(i.indexrelid)
from pg_index i join pg_class c on c.oid = i.indexrelid
where c.relnamespace in ('app'::regnamespace, 'api'::regnamespace) order by 1;
select 'trg ' || pg_get_triggerdef(t.oid)
from pg_trigger t join pg_class c on c.oid = t.tgrelid
where not t.tgisinternal and (c.relnamespace in ('app'::regnamespace, 'api'::regnamespace) or c.oid = 'auth.users'::regclass)
order by 1;
select 'rel ' || c.oid::regclass::text || ' kind=' || c.relkind::text || ' rls=' || c.relrowsecurity
       || ' acl=' || coalesce(c.relacl::text, '(default)')
from pg_class c where c.relnamespace in ('app'::regnamespace, 'api'::regnamespace) and c.relkind in ('r', 'S', 'v', 'm')
order by 1;
