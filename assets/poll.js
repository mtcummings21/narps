// ---------- League ballots (poll.html) ----------
// Secret, one-vote-per-member polls. Votes live in Supabase (see poll/schema.sql); this file only
// talks to its three functions: check_code, cast_vote and poll_results.
// Leave url/anonKey blank to run in preview mode, which keeps votes in this browser only.
const POLL_BACKEND = {
  url: '',      // e.g. 'https://abcdefgh.supabase.co'
  anonKey: ''   // the project's public anon key (safe to ship; it can only call the functions)
};

// The ballots. Question and choice ids must match polls.questions in poll/schema.sql.
const LEAGUE_POLLS = [
  {
    id: 'ff-2027',
    title: '2027 Fantasy Football',
    intro: 'Every member gets one private code and one ballot. Both questions are required. Votes are secret: the site only ever shows totals.',
    questions: [
      { id: 'seed6', text: 'Tiebreaker rules for 6th place',
        choices: [
          { id: 'winpct-h2h-high', label: 'Winning percentage, head-to-head, highest single-week score of the season' },
          { id: 'allplay-median', label: 'All-play record, median record' }
        ] },
      { id: 'playoff', text: 'Tiebreaker rules for a playoff game.',
        choices: [
          { id: 'high-scorer', label: 'Highest single scorer in the matchup' },
          { id: 'seed', label: 'Seed' },
          { id: 'h2h-high', label: 'Head-to-head, highest single-week score of the season' },
          { id: 'allplay-median', label: 'All-play record, median record' }
        ] }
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

  async castVote(pollId, code, answers){
    if (this.live()) return this.rpc('cast_vote', { p_poll: pollId, p_code: code, p_answers: answers });
    const chk = await this.checkCode(pollId, code);
    if (chk.status !== 'unused') return chk.status;
    const st = this.demoState(pollId);
    st.used.push(this.norm(code));
    Object.entries(answers).forEach(([q, c]) => {
      st.votes[q] = st.votes[q] || {};
      st.votes[q][c] = (st.votes[q][c] || 0) + 1;
    });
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
        ${poll.questions.map((q, i) => `
          <fieldset class="poll-q">
            <legend class="poll-question"><span class="poll-req" aria-hidden="true">*</span> ${i + 1}. ${esc(q.text)}</legend>
            ${q.choices.map(c => `
              <label class="poll-choice">
                <input type="radio" name="poll-${esc(q.id)}" value="${esc(c.id)}" required>
                <span>${esc(c.label)}</span>
              </label>`).join('')}
          </fieldset>`).join('')}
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
      box.innerHTML = `<h4 class="poll-sub">Results</h4>${turnout}` + poll.questions.map((q, i) => {
        const counts = r.totals[q.id] || {};
        const total = Object.values(counts).reduce((x, y) => x + y, 0);
        const rows = q.choices.map(c => ({ c, n: counts[c.id] || 0 })).sort((x, y) => y.n - x.n);
        return `<p class="poll-question">${i + 1}. ${esc(q.text)}</p>
          <div class="poll-bars">${rows.map(({ c, n }) => {
            const pct = total ? Math.round(n / total * 100) : 0;
            return `<div class="poll-bar"><div class="poll-bar-label"><span>${esc(c.label)}</span><span class="poll-bar-n">${n} · ${pct}%</span></div>
              <div class="poll-bar-track"><div class="poll-bar-fill" style="width:${pct}%"></div></div></div>`;
          }).join('')}</div>`;
      }).join('');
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
      else { codeMsg.textContent = 'Code accepted. Answer both questions below.'; ballot.hidden = false; }
    } catch (e) { codeMsg.textContent = e.message; }
  }

  codeForm.addEventListener('submit', e => { e.preventDefault(); checkCode(); });
  const answers = () => {
    const out = {};
    poll.questions.forEach(q => {
      const picked = ballot.querySelector(`input[name="poll-${q.id}"]:checked`);
      if (picked) out[q.id] = picked.value;
    });
    return out;
  };
  const complete = () => Object.keys(answers()).length === poll.questions.length;
  ballot.addEventListener('change', () => { submit.disabled = !complete(); });
  ballot.addEventListener('submit', async e => {
    e.preventDefault();
    if (!complete()) { ballotMsg.textContent = 'Both questions are required.'; return; }
    submit.disabled = true;
    ballotMsg.textContent = 'Casting your vote…';
    try {
      const r = await pollApi.castVote(poll.id, code, answers());
      if (r === 'ok') {
        ballot.hidden = true;
        codeForm.hidden = true;
        el.querySelector('.poll-card').insertAdjacentHTML('beforeend',
          '<p class="poll-done">Your ballot is in. Thanks for voting.</p>');
        showResults();
      } else {
        ballotMsg.textContent = { used: 'This code has already been used to vote.', invalid: 'That code isn\'t valid for this ballot.',
          closed: 'Voting has closed.', bad_choice: 'Answer every question with an option from this ballot.' }[r] || 'Something went wrong. Try again.';
        submit.disabled = false;
      }
    } catch (err) { ballotMsg.textContent = err.message; submit.disabled = false; }
  });

  showResults();
  if (code) checkCode();
}
