-- League of NARPS private ballots: Supabase (Postgres) schema.
-- Run once in the Supabase SQL editor. Safe to re-run.
--
-- How secrecy works:
--   * Each member gets one private code per poll. Only a SHA-256 hash of the code is stored.
--   * cast_vote() marks the code used and inserts the vote in the same transaction, but the
--     votes table has no column that points back to a code, member or time. Nobody, including
--     whoever owns this database, can tell which code cast which vote.
--   * The browser (anon key) cannot read or write any table directly. It can only call the
--     three functions below.

create extension if not exists pgcrypto;

create table if not exists polls (
  id               text primary key,          -- e.g. 'seed6-tiebreaker-2026'
  choices          text[] not null,           -- allowed choice ids, must match assets/poll.js
  is_open          boolean not null default false,
  results_visible  boolean not null default false  -- totals hidden until the Commish flips this
);

create table if not exists ballot_codes (
  poll_id    text not null references polls(id) on delete cascade,
  code_hash  text not null,
  used       boolean not null default false,
  primary key (poll_id, code_hash)
);

-- No id sequence, no timestamp, no code: just the poll and the choice.
create table if not exists votes (
  poll_id  text not null references polls(id) on delete cascade,
  choice   text not null
);

alter table polls        enable row level security;
alter table ballot_codes enable row level security;
alter table votes        enable row level security;
-- No policies on purpose: the anon and authenticated roles can't touch the tables.
revoke all on polls, ballot_codes, votes from anon, authenticated;

create or replace function _code_hash(p_code text) returns text
language sql immutable as $$
  select encode(digest(upper(regexp_replace(coalesce(p_code, ''), '[^A-Za-z0-9]', '', 'g')), 'sha256'), 'hex')
$$;

-- Status for a code: 'invalid', 'unused' or 'used'. Also says if the poll is open.
create or replace function check_code(p_poll text, p_code text)
returns json language plpgsql security definer set search_path = public as $$
declare r ballot_codes; p polls;
begin
  select * into p from polls where id = p_poll;
  if not found then return json_build_object('status', 'invalid', 'open', false); end if;
  select * into r from ballot_codes where poll_id = p_poll and code_hash = _code_hash(p_code);
  if not found then return json_build_object('status', 'invalid', 'open', p.is_open); end if;
  return json_build_object('status', case when r.used then 'used' else 'unused' end, 'open', p.is_open);
end $$;

-- Casts one vote. Returns 'ok', 'invalid', 'used', 'closed' or 'bad_choice'.
create or replace function cast_vote(p_poll text, p_code text, p_choice text)
returns text language plpgsql security definer set search_path = public as $$
declare p polls; n int;
begin
  select * into p from polls where id = p_poll;
  if not found then return 'invalid'; end if;
  if not p.is_open then return 'closed'; end if;
  if not (p_choice = any(p.choices)) then return 'bad_choice'; end if;

  update ballot_codes set used = true
   where poll_id = p_poll and code_hash = _code_hash(p_code) and used = false;
  get diagnostics n = row_count;
  if n = 0 then
    if exists (select 1 from ballot_codes where poll_id = p_poll and code_hash = _code_hash(p_code))
      then return 'used'; else return 'invalid'; end if;
  end if;

  insert into votes (poll_id, choice) values (p_poll, p_choice);
  return 'ok';
end $$;

-- Totals only. Before results_visible is on, returns just how many members have voted.
create or replace function poll_results(p_poll text)
returns json language plpgsql security definer set search_path = public as $$
declare p polls;
begin
  select * into p from polls where id = p_poll;
  if not found then return null; end if;
  return json_build_object(
    'open', p.is_open,
    'visible', p.results_visible,
    'voted', (select count(*) from ballot_codes where poll_id = p_poll and used),
    'eligible', (select count(*) from ballot_codes where poll_id = p_poll),
    'totals', case when p.results_visible then
        (select coalesce(json_object_agg(choice, n), '{}'::json)
           from (select choice, count(*) n from votes where poll_id = p_poll group by choice) t)
      else null end
  );
end $$;

revoke all on function _code_hash(text) from public, anon, authenticated;
grant execute on function check_code(text, text), cast_vote(text, text, text), poll_results(text) to anon;

-- ---------- First poll: No. 6 seed tiebreaker ----------
insert into polls (id, choices, is_open, results_visible) values (
  'seed6-tiebreaker-2026',
  array['eo-2026-01', 'all-play', 'points-against', 'recent-form', 'consistency', 'lineup', 'coin-flip'],
  false, false
) on conflict (id) do update set choices = excluded.choices;

-- Codes: run `node poll/make-codes.js seed6-tiebreaker-2026` and paste the INSERT it prints here.
-- Open the poll:     update polls set is_open = true  where id = 'seed6-tiebreaker-2026';
-- Close it:          update polls set is_open = false where id = 'seed6-tiebreaker-2026';
-- Reveal totals:     update polls set results_visible = true where id = 'seed6-tiebreaker-2026';
