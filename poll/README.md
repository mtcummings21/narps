# League ballots (poll.html)

Secret, one-vote-per-member polls for the league. The page is static like the rest of the site;
votes are stored in a free Supabase project. Until `POLL_BACKEND` in `assets/poll.js` is filled in,
the page runs in preview mode (votes stay in your browser, codes `DEMO-0001` to `DEMO-0012`).

poll.html is not in the site nav and is marked noindex.

## How votes stay secret

- Each member gets a private code. Only a SHA-256 hash of each code is stored.
- Casting a vote marks the code as used and adds a row to `votes` that holds only the poll and the
  choice: no code, name or timestamp. So the database can show who has voted, but not how.
- The browser can't read the tables at all. It can only check a code, cast a vote, and get totals.
- Totals stay hidden (only turnout shows) until the Commish sets `results_visible`.
- The code is passed in the link's `#` part, which isn't sent to any server, and it's wiped from the
  address bar as soon as the page reads it. poll.html also leaves out Google Analytics.

## Setup (about 15 minutes)

1. Create a free project at supabase.com.
2. In its SQL editor, run `poll/schema.sql`.
3. Run `node poll/make-codes.js seed6-tiebreaker-2026` locally. Paste the `insert` it prints into
   the SQL editor and run it. Keep the list of codes private (don't commit it).
4. In Project Settings > API, copy the project URL and the `anon` public key into `POLL_BACKEND`
   in `assets/poll.js`.
5. Open voting: `update polls set is_open = true where id = 'seed6-tiebreaker-2026';`
6. Send each member their own link: `https://leagueofnarps.com/poll.html#code=XXXX-XXXX`.
7. When voting ends: `update polls set is_open = false, results_visible = true where id = 'seed6-tiebreaker-2026';`

## Adding another poll

Add an entry to `LEAGUE_POLLS` in `assets/poll.js`, insert a matching row into `polls` (same choice
ids), make new codes for it, and link to `poll.html#poll=<id>&code=XXXX-XXXX`.
