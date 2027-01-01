// Homepage: the live championship timeline (LIVE_LINEUPS in data.js says who is playing).
// Everything comes from ESPN's public NFL game summaries, read by the visitor's browser once a
// minute. Nothing shows before the first kickoff or once the final score is in SEASONS.

// League scoring, by the stat names in ESPN's box score.
const LIVE_SCORING = {
  passingYards: n => Math.floor(n / 5) * 0.2, passingTouchdowns: n => n * 4, interceptions: n => n * -2,
  rushingYards: n => n * 0.1, rushingTouchdowns: n => n * 6,
  receptions: n => n * 0.5, receivingYards: n => n * 0.1, receivingTouchdowns: n => n * 6,
  fumblesLost: n => n * -2, kickReturnTouchdowns: n => n * 6, puntReturnTouchdowns: n => n * 6,
  twoPoint: n => n * 2
};

// Fantasy points so far in one NFL game, by ESPN player id.
function fantasyPointsFromGame(summary){
  const pts = {}, idByName = {};
  const add = (id, n) => { pts[id] = (pts[id] || 0) + n; };
  const GROUPS = ['passing', 'rushing', 'receiving', 'fumbles', 'kickReturns', 'puntReturns'];
  ((summary.boxscore || {}).players || []).forEach(team => (team.statistics || []).forEach(group => {
    if(!GROUPS.includes(group.name)) return;
    (group.athletes || []).forEach(a => {
      idByName[a.athlete.displayName] = a.athlete.id;
      (group.keys || []).forEach((key, i) => { if(LIVE_SCORING[key]) add(a.athlete.id, LIVE_SCORING[key](Number(a.stats[i]) || 0)); });
    });
  }));
  // Two-point conversions are only in the scoring play text:
  // "... (Jared Goff Pass to Sam LaPorta for Two-Point Conversion)" or "... (Jahmyr Gibbs Run for Two-Point Conversion)".
  (summary.scoringPlays || []).forEach(play => {
    const m = (play.text || '').match(/\(([^()]*?) for Two-Point Conversion\)/i);
    if(m) m[1].replace(/ Run$/i, '').split(/ Pass to /i).forEach(n => { if(idByName[n.trim()]) add(idByName[n.trim()], 2); });
  });
  return pts;
}

// Team abbreviations in the play text that differ from ESPN's own.
const PLAY_TEXT_ABBR = { BLT: 'BAL', CLV: 'CLE', ARZ: 'ARI', HST: 'HOU', LA: 'LAR', WAS: 'WSH' };

// One play's stats from its text, as [{ who: "D.Prescott", stat: { passingYards: 12 } }, ...].
// offense is the abbreviation of the team with the ball; toGoal is yards to the end zone at the snap.
function statsFromPlayText(text, offense, toGoal){
  if(/- No Play/i.test(text)) return [];
  const t = text.replace(/\s+/g, ' ').split(/the play was REVERSED\./i).pop();
  const NAME = "([A-Z][A-Za-z'’]*\\.\\s?(?:St\\. )?[A-Z][A-Za-z'’-]+)";
  const out = [];
  const main = t.split(/TWO-POINT CONVERSION ATTEMPT/i)[0];
  const ab = a => PLAY_TEXT_ABBR[a] || a;
  // A foul by the offense downfield cuts the gain off at the spot it is enforced from.
  const foul = main.match(/PENALTY on ([A-Z]{2,3})-[^.]*\.?[^,]*, (?!Illegal Forward Pass)[^,]+, \d+ yards?, enforced at (?:([A-Z]{2,3}) )?(\d+)\./);
  const cap = foul && ab(foul[1]) === offense && toGoal ? toGoal - (ab(foul[2]) === offense ? 100 - foul[3] : Number(foul[3])) : Infinity;
  const yards = s => { const m = s.match(/ for (-?\d+) yards?| for (no gain)/); return m ? Math.min(Number(m[1] || 0), cap) : null; };
  // Only a touchdown scored before any fumble belongs to the offense.
  const td = /TOUCHDOWN/.test(main.split('FUMBLES')[0]) && !/TOUCHDOWN NULLIFIED/i.test(main);
  const pass = main.match(new RegExp(NAME + ' pass (.*)$'));
  let carrier = null;
  if(pass){
    const rest = pass[2];
    if(/INTERCEPTED/.test(rest)) out.push({ who: pass[1], stat: { interceptions: 1 } });
    else if(!/^incomplete/.test(rest)){
      const to = rest.match(new RegExp(' to ' + NAME)), y = yards(rest);
      if(to && y !== null){
        carrier = to[1];
        out.push({ who: pass[1], stat: { passingYards: y, completions: 1, ...(td ? { passingTouchdowns: 1 } : {}) } });
        out.push({ who: to[1], stat: { receptions: 1, receivingYards: y, ...(td ? { receivingTouchdowns: 1 } : {}) } });
      }
    }
  } else {
    const sack = main.match(new RegExp(NAME + ' sacked'));
    const run = main.match(new RegExp(NAME + ' (?:(?:left|right) (?:end|tackle|guard)|up the middle|scrambles|kneels|to [A-Z]{2,3} \\d|rushe[sd])'));
    const aborted = main.match(new RegExp(NAME + ' FUMBLES \\(Aborted\\)'));
    if(sack || aborted) carrier = (sack || aborted)[1];
    else if(run && !/ kicks | punts |field goal/.test(main)){
      const y = yards(main.slice(run.index));
      if(y !== null){ carrier = run[1]; out.push({ who: run[1], stat: { carries: 1, rushingYards: y, ...(td ? { rushingTouchdowns: 1 } : {}) } }); }
    }
  }
  const two = t.match(/TWO-POINT CONVERSION ATTEMPT\.(.*)ATTEMPT SUCCEEDS/i);
  if(two){
    const p2 = two[1].match(new RegExp(NAME + ' pass to ' + NAME)), r2 = two[1].match(new RegExp(NAME));
    (p2 ? [p2[1], p2[2]] : r2 ? [r2[1]] : []).forEach(who => out.push({ who, stat: { twoPoint: 1 } }));
  }
  const fum = carrier && main.match(/FUMBLES.*?RECOVERED by ([A-Z]{2,3})-/);
  if(fum && ab(fum[1]) !== offense) out.push({ who: carrier, stat: { fumblesLost: 1 } });
  return out;
}

// The starters' scoring plays in one game, oldest first: { t, parts: [{ id, stat, pts }] }.
function starterPlays(summary, gameId, starters){
  const drives = summary.drives || {};
  const plays = [], seen = {};
  (drives.previous || []).concat(drives.current || []).forEach(d => (d.plays || []).forEach(p => {
    if(!seen[p.id] && p.text && p.wallclock){ seen[p.id] = true; plays.push(p); }
  }));
  plays.sort((a, b) => Number(a.sequenceNumber) - Number(b.sequenceNumber));
  const abbr = {};
  ((((summary.header || {}).competitions || [])[0] || {}).competitors || []).forEach(c => { abbr[c.team.id] = c.team.abbreviation; });
  const here = starters.filter(s => s.game === gameId).map(s => {
    const [first, ...last] = s.name.replace(/\s+(Jr\.?|Sr\.?|II|III|IV|V)$/, '').split(' ');
    return { ...s, last: last.join(' '), first };
  });
  // "D.Prescott" or, when two teammates share an initial and last name, "Da.Prescott".
  const find = (who, team) => here.find(s => {
    const dot = who.indexOf('.');
    return s.nfl === team && who.slice(dot + 1).trim() === s.last && s.first.replace(/\W/g, '').toLowerCase().startsWith(who.slice(0, dot).replace(/\W/g, '').toLowerCase());
  });
  const passYds = {};
  return plays.map(p => {
    const team = ((p.start || {}).team || {}).id;
    const parts = statsFromPlayText(p.text, abbr[team], (p.start || {}).yardsToEndzone).map(({ who, stat }) => {
      const s = find(who, team);
      if(!s) return null;
      let pts = 0;
      Object.keys(stat).forEach(k => {
        if(k === 'passingYards'){
          const before = passYds[s.id] || 0;
          passYds[s.id] = before + stat[k];
          pts += LIVE_SCORING[k](passYds[s.id]) - LIVE_SCORING[k](before);
        } else if(LIVE_SCORING[k]) pts += LIVE_SCORING[k](stat[k]);
      });
      return { id: s.id, stat, pts };
    }).filter(Boolean);
    return parts.length ? { t: new Date(p.wallclock).getTime(), parts } : null;
  }).filter(Boolean);
}

// Words for a set of stats: "3 catches for 29 yards", "8-yard touchdown run".
function playWords(st){
  const many = (n, one, more) => n === 1 ? one : `${n} ${more}`;
  const yds = n => `${n} yard${Math.abs(n) === 1 ? '' : 's'}`;
  const bits = [];
  const item = (count, y, tds, noun, plural, tdNoun) => {
    if(!count) return;
    if(count === 1) bits.push(tds ? `${y}-yard ${tdNoun}` : `${y}-yard ${noun}`);
    else bits.push(`${count} ${plural} for ${yds(y)}` + (tds ? ` and ${many(tds, 'a touchdown', 'touchdowns')}` : ''));
  };
  item(st.completions, st.passingYards, st.passingTouchdowns, 'completion', 'completions', 'touchdown pass');
  item(st.receptions, st.receivingYards, st.receivingTouchdowns, 'catch', 'catches', 'touchdown catch');
  item(st.carries, st.rushingYards, st.rushingTouchdowns, 'run', 'runs', 'touchdown run');
  if(st.twoPoint) bits.push(many(st.twoPoint, 'two-point conversion', 'two-point conversions'));
  if(st.interceptions) bits.push(many(st.interceptions, 'interception', 'interceptions'));
  if(st.fumblesLost) bits.push(many(st.fumblesLost, 'lost fumble', 'lost fumbles'));
  const s = bits.join(', ');
  return s.charAt(0).toUpperCase() + s.slice(1);
}

// Plays into cards. Touchdowns, turnovers and plays worth 3+ points get their own card (one
// card when both ends of a pass are on the same team); a player's smaller gains are added up
// until they reach 3 points.
function timelineCards(plays, starters){
  const byId = {};
  starters.forEach(s => { byId[s.id] = s; });
  const cards = [], open = {};
  plays.slice().sort((a, b) => a.t - b.t).forEach(({ t, parts }) => {
    const groups = {};
    parts.forEach(p => { const k = byId[p.id].team; (groups[k] = groups[k] || []).push(p); });
    Object.keys(groups).forEach(team => {
      // Same player twice in one play (a catch, then a lost fumble) is one entry.
      const own = [];
      groups[team].forEach(p => {
        const same = own.find(o => o.id === p.id);
        if(same){ same.stat = { ...same.stat, ...p.stat }; same.pts += p.pts; } else own.push({ ...p });
      });
      const notable = p => p.pts >= 3 || ['passingTouchdowns', 'rushingTouchdowns', 'receivingTouchdowns', 'interceptions', 'fumblesLost', 'twoPoint'].some(k => p.stat[k]);
      const [a, b] = own;
      if(b && a.stat.completions && b.stat.receptions && (notable(a) || notable(b))){
        const y = a.stat.passingYards;
        const fumble = b.stat.fumblesLost ? ', then a lost fumble' : '';
        cards.push({ t, team, who: `${byId[a.id].name} to ${byId[b.id].name}`, text: `${y}-yard ${a.stat.passingTouchdowns ? 'touchdown' : 'completion'}${fumble}`, pts: a.pts + b.pts });
        return;
      }
      own.forEach(p => {
        if(notable(p)){ cards.push({ t, team, who: byId[p.id].name, text: playWords(p.stat), pts: p.pts }); return; }
        let c = open[p.id];
        if(!c){ c = open[p.id] = { team, who: byId[p.id].name, stat: {}, pts: 0 }; cards.push(c); }
        c.t = t; c.pts += p.pts;
        Object.keys(p.stat).forEach(k => { c.stat[k] = (c.stat[k] || 0) + p.stat[k]; });
        c.text = playWords(c.stat);
        if(c.pts >= 3) delete open[p.id];
      });
    });
  });
  return cards.filter(c => Math.abs(c.pts) >= 0.05).sort((a, b) => a.t - b.t);
}

// Share of an NFL game still to play at time t (1 before kickoff, 0 once over).
function gameShareLeft(g, t){
  if(!g || t < g.kickoff) return 1;
  let left = 1;
  for(const c of g.clock){ if(c.t > t) break; left = c.left; }
  return g.over && (!g.clock.length || t >= g.clock[g.clock.length - 1].t) ? 0 : left;
}

// The first team's chance to win, 0-100: points so far plus what each starter is projected to add
// in the time his game has left, with a normal spread of 7 points per starter for a full game.
function winChance(scores, t, teams, starters, games){
  let diff = scores[teams[0]] - scores[teams[1]], spread = 0;
  starters.forEach(s => {
    const left = gameShareLeft(games[s.game], t);
    diff += (s.team === teams[0] ? 1 : -1) * s.proj * left;
    spread += 49 * left;
  });
  if(spread < 0.01) return diff > 0.001 ? 100 : diff < -0.001 ? 0 : 50;
  const z = diff / Math.sqrt(spread), x = 1 / (1 + 0.2316419 * Math.abs(z));
  const tail = Math.exp(-z * z / 2) / Math.sqrt(2 * Math.PI) * x * (0.31938153 + x * (-0.356563782 + x * (1.781477937 + x * (-1.821255978 + x * 1.330274429))));
  return Math.min(99, Math.max(1, Math.round(100 * (z > 0 ? 1 - tail : tail))));
}

// Starts the minute-by-minute updates. redraw runs when the score changes, after the totals are
// put in LIVE_SCORES for the scoreboard strip and the bracket. If a game can't be loaded, the
// last version stays up (or nothing shows, rather than a total that is missing a game).
function startLiveMatchup(sectionId, redraw){
  const el = document.getElementById(sectionId);
  if(!el || typeof LIVE_LINEUPS === 'undefined' || typeof LIVE_SCORES === 'undefined' || typeof SEASONS === 'undefined') return;
  const year = Object.keys(SEASONS).sort((a,b) => b - a)[0];
  const po = currentPlayoffRound(year);
  const lineup = po && (LIVE_LINEUPS[year] || {})[po.week];
  if(!lineup) return;
  const teams = Object.keys(lineup.teams);
  const final = po.games.find(g => teams.includes(g.away) && teams.includes(g.home));
  if(!final || final.awayScore || final.homeScore) return;

  const starters = teams.flatMap(team => lineup.teams[team].map(([id, name, game, nfl, proj]) => ({ id, name, game, nfl, proj, team })));
  const games = {}; // NFL game id -> { name, kickoff, loaded, over, pts, plays, clock }
  lineup.windows.forEach(w => w.games.forEach(([id, name]) => { games[id] = { name, kickoff: new Date(w.kickoff).getTime(), clock: [], plays: [], pts: {} }; }));
  let busy = false, showAll = false, drawn = '';

  const read = (id, sum) => {
    const g = games[id];
    g.over = sum.header.competitions[0].status.type.completed;
    g.live = sum.header.competitions[0].status.type.state === 'in';
    g.pts = fantasyPointsFromGame(sum);
    g.plays = starterPlays(sum, id, starters);
    const d = sum.drives || {};
    g.clock = (d.previous || []).concat(d.current || []).flatMap(x => x.plays || []).filter(p => p.wallclock && p.period && p.clock).map(p => {
      const [m, s] = p.clock.displayValue.split(':').map(Number);
      return { t: new Date(p.wallclock).getTime(), left: p.period.number > 4 ? 0.02 : ((4 - p.period.number) * 900 + m * 60 + (s || 0)) / 3600 };
    }).sort((a, b) => a.t - b.t);
    g.loaded = true;
  };

  const draw = () => {
    const score = {};
    teams.forEach(t => { score[t] = Math.round(starters.filter(s => s.team === t).reduce((n, s) => n + (games[s.game].pts[s.id] || 0), 0) * 100) / 100; });
    const cards = timelineCards(Object.values(games).flatMap(g => g.plays), starters);
    // When a game is over, any gap between its plays and the official box score is its own card.
    starters.forEach(s => {
      const g = games[s.game];
      if(!g.over) return;
      const gap = (g.pts[s.id] || 0) - g.plays.flatMap(p => p.parts).filter(p => p.id === s.id).reduce((n, p) => n + p.pts, 0);
      if(Math.abs(gap) >= 0.05) cards.push({ t: g.clock.length ? g.clock[g.clock.length - 1].t : g.kickoff, team: s.team, who: s.name, text: 'Official stats update', pts: gap });
    });
    cards.sort((a, b) => a.t - b.t);
    const run = { [teams[0]]: 0, [teams[1]]: 0 };
    const line = [winChance(run, 0, teams, starters, games)];
    let leader = '';
    cards.forEach(c => {
      run[c.team] += c.pts;
      c.score = { ...run };
      line.push(winChance(run, c.t, teams, starters, games));
      const d = run[teams[0]] - run[teams[1]];
      const now = Math.abs(d) < 0.05 ? leader : d > 0 ? teams[0] : teams[1];
      c.swap = leader && now !== leader ? now : '';
      leader = now;
    });
    line.push(winChance(score, Date.now(), teams, starters, games));
    const html = liveTimelineHtml(teams, score, cards, line, lineup.windows, games, starters, showAll);
    if(html !== drawn){
      drawn = html;
      el.innerHTML = html;
      el.hidden = false;
      const more = el.querySelector('.lt-more');
      if(more) more.addEventListener('click', () => { showAll = !showAll; draw(); if(!showAll) el.scrollIntoView(); });
    }
    const weeks = LIVE_SCORES[year] = LIVE_SCORES[year] || {};
    const old = weeks[po.week] || {};
    const shown = {};
    teams.forEach(t => { shown[t] = Number(score[t].toFixed(1)); });
    if(teams.every(t => old[t] === shown[t])) return;
    weeks[po.week] = { ...old, ...shown };
    redraw();
  };

  const update = async () => {
    if(busy || document.hidden) return;
    const started = Object.keys(games).filter(id => Date.now() >= games[id].kickoff);
    if(!started.length) return;
    busy = true;
    await Promise.all(started.filter(id => !games[id].over).map(async id => {
      try {
        const r = await fetch(`https://site.api.espn.com/apis/site/v2/sports/football/nfl/summary?event=${id}`);
        if(r.ok) read(id, await r.json());
      } catch(e) { /* try again next minute */ }
    }));
    busy = false;
    if(started.every(id => games[id].loaded)) draw();
  };
  update();
  setInterval(update, 60000);
  document.addEventListener('visibilitychange', update);
}

function liveTimelineHtml(teams, score, cards, line, windows, games, starters, showAll){
  const f = n => (Math.abs(n) < 0.05 ? 0 : n).toFixed(1);
  const short = t => (typeof TEAM_SHORT_NAMES !== 'undefined' && TEAM_SHORT_NAMES[t]) || t.replace(/^(The|Lincoln) /, '');
  const side = t => t === teams[0] ? 'L' : 'D';
  const time = t => new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hour: 'numeric', minute: '2-digit' }).format(t);
  const day = t => new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', weekday: 'short', hour: 'numeric', minute: '2-digit' }).format(t);
  const w = line[line.length - 1], d = Number(f(score[teams[0]])) - Number(f(score[teams[1]]));

  const all = Object.values(games);
  const live = all.filter(g => g.loaded && g.live);
  const next = windows.find(x => new Date(x.kickoff).getTime() > Date.now());
  const status = live.length ? `<b class="lt-live">Live</b> ${live.map(g => g.name).join(', ')}`
    : next ? `Next: ${next.games.map(g => g[1]).join(', ')}, ${day(new Date(next.kickoff))} ET`
    : all.every(g => g.over) ? 'All games are over' : '';

  // Win chance line: one step per card, drawn in a 1000 x 100 box that stretches to fit.
  const x = i => 4 + i / (line.length - 1) * 992, y = v => 96 - v * 0.92;
  const chart = `<svg class="lt-chart" viewBox="0 0 1000 100" preserveAspectRatio="none" role="img" aria-label="${teams[0]}' win chance over the matchup, now ${w}%">
      <line x1="0" x2="1000" y1="50" y2="50" class="lt-mid"/>
      <polyline points="${line.map((v, i) => `${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(' ')}"/>
    </svg>`;

  // Newest first, under the kickoff window each card falls in.
  const start = k => new Date(windows[k].kickoff).getTime();
  const shown = cards.slice(showAll ? 0 : -6).reverse();
  let tl = '', at = -1;
  shown.forEach(c => {
    let k = windows.length - 1;
    while(k > 0 && start(k) > c.t) k--;
    if(k !== at){ at = k; tl += `<div class="lt-game"><h3>${windows[k].title}</h3><p>${windows[k].games.map(g => g[1]).join(', ')}</p></div>`; }
    if(c.swap) tl += `<div class="lt-swap lt-${side(c.swap)}">Lead change: ${c.swap}</div>`;
    tl += `<article class="lt-ev lt-${side(c.team)}${c.pts >= 8 ? ' lt-big' : ''}"><div class="lt-card">
        <header><b>${c.who}</b><span class="lt-pts">${c.pts > 0 ? '+' : '−'}${f(Math.abs(c.pts))}</span></header>
        <p>${c.text}</p>
        <small>${time(c.t)} ET. ${short(teams[0])} ${f(c.score[teams[0]])}, ${short(teams[1])} ${f(c.score[teams[1]])}</small>
      </div></article>`;
  });

  return `<div class="wrap"><div class="lt-box">
    <div class="section-head"><h2 class="section-title">The Championship, Play by Play</h2></div>
    <div class="lt-board">
      <div class="lt-when">${status}</div>
      <div class="lt-score">
        <div><span>${teams[0]}</span><strong class="lt-L">${f(score[teams[0]])}</strong></div>
        <div class="lt-lead">${d ? `${short(d > 0 ? teams[0] : teams[1])} by ${f(Math.abs(d))}` : 'Tied'}</div>
        <div><span>${teams[1]}</span><strong class="lt-D">${f(score[teams[1]])}</strong></div>
      </div>
      <div class="lt-bar" role="img" aria-label="Win chance: ${teams[0]} ${w}%, ${teams[1]} ${100 - w}%"><i style="width:${w}%">${w > 9 ? w + '%' : ''}</i><i>${w < 91 ? 100 - w + '%' : ''}</i></div>
      ${chart}
      <p class="lt-note">Win chance is this site's estimate from the score, projections and time left. Updates every minute.</p>
    </div>
    ${cards.length ? `<div class="lt-list">${tl}</div>` : '<p class="muted">The first scoring play will show here.</p>'}
    ${cards.length > 6 ? `<button type="button" class="lt-more">${showAll ? 'Show latest plays only' : `Show all ${cards.length} entries`}</button>` : ''}
  </div></div>`;
}
