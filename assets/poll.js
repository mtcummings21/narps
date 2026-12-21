// ---------- League ballots (poll.html) ----------
// Secret, one-vote-per-member polls. Votes live in Supabase (see poll/schema.sql); this file only
// talks to its three functions: check_code, cast_vote and poll_results.
// Leave url/anonKey blank to run in preview mode, which keeps votes in this browser only.
const POLL_BACKEND = {
  url: '',      // e.g. 'https://abcdefgh.supabase.co'
  anonKey: ''   // the project's public anon key (safe to ship; it can only call the functions)
};

// The ballot. Choice ids must match the polls.choices array in poll/schema.sql.
const LEAGUE_POLLS = [
  {
    id: 'seed6-tiebreaker-2026',
    title: 'No. 6 Seed Tiebreaker',
    question: 'If two or more teams outside the top five by record finish tied in points scored, how should the No. 6 seed be decided?',
    intro: 'Seed 6 goes to the team with the most points scored outside the top five by record. This ballot sets what breaks a tie in points scored. Every member gets one private code and one vote. Votes are secret: the site only ever shows totals.',
    choices: [
      { id: 'eo-2026-01', label: 'Executive Order 2026-01 as written',
        text: 'Better winning percentage, then head-to-head record, then highest single-week score (then second-highest, and so on, with a coin flip as the last resort).' },
      { id: 'all-play', label: 'All-play record',
        text: 'Better record if each team had played every other team every week. Rewards beating the whole field, not just the schedule.' },
      { id: 'points-against', label: 'Most points against',
        text: 'The team that had more points scored against it had the worse luck, so it gets the spot.' },
      { id: 'recent-form', label: 'Record over the last four weeks',
        text: 'Better record in Weeks 11–14. The team in better form going into the playoffs gets the spot.' },
      { id: 'consistency', label: 'Highest lowest weekly score',
        text: 'The team whose worst week was better gets the spot. Rewards consistency.' },
      { id: 'lineup', label: 'Best lineup management',
        text: 'Higher optimal-lineup percentage (points started vs. best possible lineup) for the season.' },
      { id: 'coin-flip', label: 'Coin flip',
        text: 'The Commish flips a coin. No stats, no arguments.' }
    ]
  }
];

const pollApi = {
  live: () => !!(POLL_BACKEND.url && POLL_BACKEND.anonKey),

  async rpc(fn, args){
    const res = await fetch(`${POLL_BACKEND.url.replace(/\/$/, '')}/rest/v1/rpc/${fn}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', apikey: POLL_BACKEND.anonKey, Authorization: `Bearer ${POLL_BACKEND.anonKey}` },
      body: JSON.stringify(args)
    });
    if (!res.ok) throw new Error(`Ballot server error (${res.status})`);
    return res.json();
  },

  // Preview mode: twelve demo codes, votes kept in localStorage.
  demoCodes: Array.from({ length: 12 }, (_, i) => `DEMO-${String(i + 1).padStart(4, '0')}`),
  demoState(pollId){
    try { return JSON.parse(localStorage.getItem(`narps-poll-${pollId}`)) || { used: [], votes: {} }; }
    catch (e) { return { used: [], votes: {} }; }
  },
  norm: c => String(c || '').toUpperCase().replace(/[^A-Z0-9]/g, ''),

  async checkCode(pollId, code){
    if (this.live()) return this.rpc('check_code', { p_poll: pollId, p_code: code });
    const n = this.norm(code), st = this.demoState(pollId);
    const valid = this.demoCodes.some(c => this.norm(c) === n);
    return { status: !valid ? 'invalid' : st.used.includes(n) ? 'used' : 'unused', open: true };
  },

  async castVote(pollId, code, choice){
    if (this.live()) return this.rpc('cast_vote', { p_poll: pollId, p_code: code, p_choice: choice });
    const chk = await this.checkCode(pollId, code);
    if (chk.status !== 'unused') return chk.status;
    const st = this.demoState(pollId);
    st.used.push(this.norm(code));
    st.votes[choice] = (st.votes[choice] || 0) + 1;
    localStorage.setItem(`narps-poll-${pollId}`, JSON.stringify(st));
    return 'ok';
  },

  async results(pollId){
    if (this.live()) return this.rpc('poll_results', { p_poll: pollId });
    const st = this.demoState(pollId);
    return { open: true, visible: true, voted: st.used.length, eligible: this.demoCodes.length, totals: st.votes };
  }
};

function renderPoll(containerId){
  const el = document.getElementById(containerId);
  if (!el) return;
  const params = new URLSearchParams(location.hash.slice(1) || location.search.slice(1));
  const pollId = params.get('poll') || LEAGUE_POLLS[0].id;
  const poll = LEAGUE_POLLS.find(p => p.id === pollId);
  if (!poll) { el.innerHTML = '<p class="muted">That ballot doesn\'t exist.</p>'; return; }

  // Keep the private code out of the address bar and browser history once it's been read.
  let code = params.get('code') || '';
  if (code && history.replaceState) history.replaceState(null, '', location.pathname + (pollId !== LEAGUE_POLLS[0].id ? `#poll=${pollId}` : ''));

  const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const choiceLabel = id => (poll.choices.find(c => c.id === id) || {}).label || id;

  el.innerHTML = `
    ${pollApi.live() ? '' : '<div class="poll-preview">Preview mode: no ballot server is connected, so votes stay in this browser. Try codes DEMO-0001 to DEMO-0012.</div>'}
    <article class="poll-card">
      <div class="poll-head"><span class="poll-kicker">League Ballot</span><span class="poll-status" id="poll-status"></span></div>
      <h3 class="poll-title">${esc(poll.title)}</h3>
      <p>${esc(poll.intro)}</p>
      <form id="poll-code-form" class="poll-code" autocomplete="off">
        <label for="poll-code-input">Your private code</label>
        <div class="poll-code-row">
          <input id="poll-code-input" type="text" inputmode="text" spellcheck="false" placeholder="XXXX-XXXX" value="${esc(code)}">
          <button type="submit" class="poll-btn">Continue</button>
        </div>
        <p class="poll-msg" id="poll-code-msg" role="status"></p>
      </form>
      <form id="poll-ballot" class="poll-ballot" hidden>
        <p class="poll-question">${esc(poll.question)}</p>
        ${poll.choices.map(c => `
          <label class="poll-choice">
            <input type="radio" name="poll-choice" value="${esc(c.id)}">
            <span><strong>${esc(c.label)}</strong><small>${esc(c.text)}</small></span>
          </label>`).join('')}
        <button type="submit" class="poll-btn" id="poll-submit" disabled>Cast my vote</button>
        <p class="poll-fine">You can vote once and can't change it. Your vote isn't stored with your code or your name.</p>
        <p class="poll-msg" id="poll-ballot-msg" role="status"></p>
      </form>
    </article>
    <article class="poll-card" id="poll-results"></article>`;

  const codeForm = el.querySelector('#poll-code-form');
  const codeInput = el.querySelector('#poll-code-input');
  const codeMsg = el.querySelector('#poll-code-msg');
  const ballot = el.querySelector('#poll-ballot');
  const submit = el.querySelector('#poll-submit');
  const ballotMsg = el.querySelector('#poll-ballot-msg');

  async function showResults(){
    const box = el.querySelector('#poll-results');
    try {
      const r = await pollApi.results(poll.id);
      if (!r) { box.hidden = true; return; }
      el.querySelector('#poll-status').textContent = r.open ? 'Voting open' : 'Voting closed';
      const turnout = `<p class="poll-turnout">${r.voted} of ${r.eligible} members have voted.</p>`;
      if (!r.visible || !r.totals) {
        box.innerHTML = `<h4 class="poll-sub">Results</h4>${turnout}<p class="muted">Totals will be posted when voting closes.</p>`;
        return;
      }
      const total = Object.values(r.totals).reduce((a, b) => a + b, 0);
      const rows = poll.choices.map(c => ({ c, n: r.totals[c.id] || 0 })).sort((a, b) => b.n - a.n);
      box.innerHTML = `<h4 class="poll-sub">Results</h4>${turnout}
        <div class="poll-bars">${rows.map(({ c, n }) => {
          const pct = total ? Math.round(n / total * 100) : 0;
          return `<div class="poll-bar"><div class="poll-bar-label"><span>${esc(c.label)}</span><span class="poll-bar-n">${n} · ${pct}%</span></div>
            <div class="poll-bar-track"><div class="poll-bar-fill" style="width:${pct}%"></div></div></div>`;
        }).join('')}</div>`;
    } catch (e) {
      box.innerHTML = `<h4 class="poll-sub">Results</h4><p class="muted">Couldn't load results. ${esc(e.message)}</p>`;
    }
  }

  async function checkCode(){
    code = codeInput.value.trim();
    ballot.hidden = true;
    if (!code) { codeMsg.textContent = 'Enter the code the Commish sent you.'; return; }
    codeMsg.textContent = 'Checking…';
    try {
      const r = await pollApi.checkCode(poll.id, code);
      if (r.status === 'invalid') codeMsg.textContent = 'That code isn\'t valid for this ballot.';
      else if (r.status === 'used') codeMsg.textContent = 'This code has already been used to vote.';
      else if (!r.open) codeMsg.textContent = 'Voting isn\'t open right now.';
      else { codeMsg.textContent = 'Code accepted. Pick one option below.'; ballot.hidden = false; }
    } catch (e) { codeMsg.textContent = e.message; }
  }

  codeForm.addEventListener('submit', e => { e.preventDefault(); checkCode(); });
  ballot.addEventListener('change', () => { submit.disabled = !ballot.querySelector('input[name="poll-choice"]:checked'); });
  ballot.addEventListener('submit', async e => {
    e.preventDefault();
    const picked = ballot.querySelector('input[name="poll-choice"]:checked');
    if (!picked) return;
    submit.disabled = true;
    ballotMsg.textContent = 'Casting your vote…';
    try {
      const r = await pollApi.castVote(poll.id, code, picked.value);
      if (r === 'ok') {
        ballot.hidden = true;
        codeForm.hidden = true;
        el.querySelector('.poll-card').insertAdjacentHTML('beforeend',
          `<p class="poll-done">Your vote for <strong>${esc(choiceLabel(picked.value))}</strong> is in. Thanks for voting.</p>`);
        showResults();
      } else {
        ballotMsg.textContent = { used: 'This code has already been used to vote.', invalid: 'That code isn\'t valid for this ballot.',
          closed: 'Voting has closed.', bad_choice: 'That option isn\'t on this ballot.' }[r] || 'Something went wrong. Try again.';
        submit.disabled = false;
      }
    } catch (err) { ballotMsg.textContent = err.message; submit.disabled = false; }
  });

  showResults();
  if (code) checkCode();
}
