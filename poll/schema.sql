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
  id               text primary key,          -- e.g. 'ff-2027'
  questions        jsonb not null,            -- {"<question id>": ["<choice id>", ...]}, must match assets/poll.js
  is_open          boolean not null default false,
  results_visible  boolean not null default false  -- totals hidden until the Commish flips this
);

create table if not exists ballot_codes (
  poll_id    text not null references polls(id) on delete cascade,
  code_hash  text not null,
  used       boolean not null default false,
  primary key (poll_id, code_hash)
);

-- No id sequence, no timestamp, no code: just the poll, the question and the choice.
create table if not exists votes (
  poll_id   text not null references polls(id) on delete cascade,
  question  text not null,
  choice    text not null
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

-- Casts one ballot: p_answers is {"<question id>": "<choice id>", ...} and must answer every
-- question. Returns 'ok', 'invalid', 'used', 'closed' or 'bad_choice'.
create or replace function cast_vote(p_poll text, p_code text, p_answers jsonb)
returns text language plpgsql security definer set search_path = public as $$
declare p polls; n int; q text;
begin
  select * into p from polls where id = p_poll;
  if not found then return 'invalid'; end if;
  if not p.is_open then return 'closed'; end if;
  if jsonb_typeof(p_answers) is distinct from 'object' then return 'bad_choice'; end if;
  if (select count(*) from jsonb_object_keys(p_answers)) <> (select count(*) from jsonb_object_keys(p.questions)) then
    return 'bad_choice';
  end if;
  for q in select jsonb_object_keys(p.questions) loop
    if jsonb_typeof(p_answers -> q) is distinct from 'string'
       or not ((p.questions -> q) ? (p_answers ->> q)) then
      return 'bad_choice';
    end if;
  end loop;

  update ballot_codes set used = true
   where poll_id = p_poll and code_hash = _code_hash(p_code) and used = false;
  get diagnostics n = row_count;
  if n = 0 then
    if exists (select 1 from ballot_codes where poll_id = p_poll and code_hash = _code_hash(p_code))
      then return 'used'; else return 'invalid'; end if;
  end if;

  insert into votes (poll_id, question, choice)
    select p_poll, key, value from jsonb_each_text(p_answers);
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
        (select coalesce(json_object_agg(question, counts), '{}'::json) from (
           select question, json_object_agg(choice, n) counts
             from (select question, choice, count(*) n from votes where poll_id = p_poll group by question, choice) c
            group by question) t)
      else null end
  );
end $$;

revoke all on function _code_hash(text) from public, anon, authenticated;
grant execute on function check_code(text, text), cast_vote(text, text, jsonb), poll_results(text) to anon;

-- ---------- First ballot: 2027 Fantasy Football ----------
insert into polls (id, questions, is_open, results_visible) values (
  'ff-2027',
  '{"seed6": ["winpct-h2h-high", "allplay-median"],
    "playoff": ["high-scorer", "seed", "h2h-high", "allplay-median"]}',
  false, false
) on conflict (id) do update set questions = excluded.questions;

-- Codes: run `node poll/make-codes.js ff-2027` and paste the INSERT it prints here.
-- Open the ballot:   update polls set is_open = true  where id = 'ff-2027';
-- Close it:          update polls set is_open = false where id = 'ff-2027';
-- Reveal totals:     update polls set results_visible = true where id = 'ff-2027';
