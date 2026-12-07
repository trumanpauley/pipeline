-- Karma ledger invariants (contract §5).
\set ON_ERROR_STOP 1
set client_min_messages = warning;

\echo '-- setup'
select test.user('lea') as lea \gset
select test.user('max') as max \gset
select test.org('Northgate', 'enterprise') as org \gset
select app.ensure_account('user', :'lea') as lea_acct, app.ensure_account('user', :'max') as max_acct,
       app.ensure_account('organization', :'org') as org_acct,
       app.system_account() as sys, app.escrow_account() as escrow \gset
select test.eq(test.balance(:'lea'), 100, 'signup grant posted');

\echo '-- 1. every txn sums to zero'
select test.expect_error(format($$select app.post_txn('grant', 'bad-1', '[{"account":"%s","amount":5},{"account":"%s","amount":-4}]')$$, :'sys', :'lea_acct'), 'sum');
select test.expect_error(format($$select app.post_txn('grant', 'bad-2', '[{"account":"%s","amount":5}]')$$, :'lea_acct'), 'two lines');
-- Bypassing post_txn: the deferred constraint trigger rejects an unbalanced txn at commit.
do $$
declare
  v_txn uuid;
begin
  begin
    insert into app.karma_txns (kind, idempotency_key, economy_version) values ('grant', 'raw-unbalanced', 1) returning id into v_txn;
    insert into app.karma_entries (txn_id, account_id, amount) values (v_txn, app.system_account(), -7);
    set constraints app.karma_entries_balanced immediate;
    raise exception 'unbalanced txn was accepted';
  exception when check_violation then
    perform test.ok(sqlerrm ~ 'unbalanced', 'deferred trigger rejects unbalanced raw insert');
  end;
end $$;
select test.eq((select count(*)::int from app.karma_txns where idempotency_key = 'raw-unbalanced'), 0, 'rolled back');

\echo '-- 2. no negative balances'
select test.expect_error(format($$select app.post_txn('adjustment', 'neg-1', '[{"account":"%s","amount":-101},{"account":"%s","amount":101}]')$$, :'lea_acct', :'sys'), 'insufficient_karma');
select test.expect_error(format($$select app.post_txn('adjustment', 'neg-2', '[{"account":"%s","amount":-1},{"account":"%s","amount":1}]')$$, :'org_acct', :'sys'), 'budget_exceeded');
select test.expect_error(format($$update app.karma_accounts set balance = -1 where id = '%s'$$, :'lea_acct'), 'check');
select test.eq(test.balance(:'lea'), 100, 'balance unchanged after rejected posts');
select app.post_txn('adjustment', 'exact', format('[{"account":"%s","amount":-100},{"account":"%s","amount":100}]', :'lea_acct', :'max_acct')::jsonb);
select test.eq(test.balance(:'lea'), 0, 'spending to exactly zero is allowed');
select test.eq(test.balance(:'max'), 200, 'credit applied');

\echo '-- 3. idempotency keys'
select * from app.post_txn('grant', 'retry-me', format('[{"account":"%s","amount":-30},{"account":"%s","amount":30}]', :'sys', :'lea_acct')::jsonb) \gset first_
select * from app.post_txn('grant', 'retry-me', format('[{"account":"%s","amount":-30},{"account":"%s","amount":30}]', :'sys', :'lea_acct')::jsonb) \gset second_
select test.eq(:'first_created'::boolean, true, 'first post created');
select test.eq(:'second_created'::boolean, false, 'retry is a no-op');
select test.eq(:'first_txn_id'::uuid, :'second_txn_id'::uuid, 'retry returns the original txn');
select test.eq(test.balance(:'lea'), 30, 'credited once');
select test.eq(app.grant_karma(:'lea', 100, 'signup:' || :'lea'), (select id from app.karma_txns where idempotency_key = 'signup:' || :'lea'), 'signup grant key is stable');
select test.eq(test.balance(:'lea'), 30, 'repeat signup grant has no effect');

\echo '-- 5. append-only (even for the table owner)'
select test.expect_error($$update app.karma_entries set amount = amount + 1$$, 'invalid_state');
select test.expect_error($$delete from app.karma_entries$$, 'invalid_state');
select test.expect_error($$truncate app.karma_entries$$, 'invalid_state');
select test.expect_error($$update app.karma_txns set reason = 'edited'$$, 'invalid_state');
select test.expect_error($$delete from app.karma_txns$$, 'invalid_state');
select app.audit(null, 'test', 'test', null);
select test.expect_error($$update app.audit_log set action = 'x'$$, 'invalid_state');
select test.expect_error($$delete from app.audit_log$$, 'invalid_state');
select test.expect_error($$insert into app.karma_entries (txn_id, account_id, amount, counts_as_earned)
  select id, app.system_account(), -5, true from app.karma_txns limit 1$$, 'check');

\echo '-- 6. lifetime earned = positive counts_as_earned entries, never decreases'
select app.post_txn('settle', 'earn-1', format('[{"account":"%s","amount":-40},{"account":"%s","amount":40,"earned":true}]', :'sys', :'max_acct')::jsonb);
select test.eq(test.lifetime(:'max'), 40, 'earned entry raises lifetime');
select app.post_txn('adjustment', 'clawback-1', format('[{"account":"%s","amount":-40},{"account":"%s","amount":40}]', :'max_acct', :'sys')::jsonb);
select test.eq(test.lifetime(:'max'), 40, 'debits never reduce lifetime');
select test.eq(test.balance(:'max'), 200, 'balance went back down');
select test.login(:'max');
set role authenticated;
select test.eq((api.karma_summary() ->> 'lifetime_earned')::int, 40, 'karma_summary lifetime');
select test.eq((api.karma_summary() ->> 'balance')::int, 200, 'karma_summary balance (owner only)');
select test.ok(jsonb_array_length(api.karma_summary() -> 'recent') >= 3, 'recent activity listed');
select test.eq(api.karma_summary() -> 'recent' -> 0 ->> 'label', 'Adjustment after review', 'labels are plain words');
select test.eq((api.profile_get('max') ->> 'lifetime_karma')::int, 40, 'lifetime is public on the profile');
reset role;

\echo '-- 7. reconcile holds, and detects tampering'
select test.ok(test.reconcile_ok(), 'reconcile ok');
select test.eq((select count(*)::int from app.reconcile()), 9, 'nine reconciliation checks (v0.3 adds receivables and corrections)');
begin;
update app.karma_accounts set balance = balance + 1 where id = :'max_acct';
select test.eq((select ok from app.reconcile() where check_name = 'cached_balances_match'), false, 'tampered cache detected');
rollback;
select test.ok(test.reconcile_ok(), 'reconcile ok after rollback');

\echo '-- org budget allocation'
select app.org_fund(:'org', 500, 'fund:northgate:1', 'pilot budget');
select app.org_fund(:'org', 500, 'fund:northgate:1', 'pilot budget');
select test.eq((select balance from app.karma_accounts where id = :'org_acct'), 500, 'org funded once');
select test.eq((select count(*)::int from app.audit_log where action = 'org_fund'), 1, 'org funding audited once');
select test.ok(test.reconcile_ok(), 'reconcile ok after org funding');
