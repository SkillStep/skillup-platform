-- Ensure wallet-link failure columns exist.
-- Digisphere had 0036 recorded/skipped while columns were absent (journal `when`
-- ordering vs a later applied migration). Idempotent re-apply.

alter table jazzcash_wallet_link_intents
  add column if not exists failure_code text;

alter table jazzcash_wallet_link_intents
  add column if not exists failure_message text;

alter table jazzcash_wallet_link_intents
  drop constraint if exists jazzcash_wallet_link_intents_failure_code_length;
alter table jazzcash_wallet_link_intents
  add constraint jazzcash_wallet_link_intents_failure_code_length
  check (failure_code is null or char_length(failure_code) between 1 and 80);

alter table jazzcash_wallet_link_intents
  drop constraint if exists jazzcash_wallet_link_intents_failure_message_length;
alter table jazzcash_wallet_link_intents
  add constraint jazzcash_wallet_link_intents_failure_message_length
  check (failure_message is null or char_length(failure_message) between 1 and 240);
