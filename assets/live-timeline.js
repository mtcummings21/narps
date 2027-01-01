// Live championship tracker: the score on the homepage, and championship.html with every scoring
// play and the win chance. LIVE_LINEUPS in data.js says who is playing. Everything else comes from
// ESPN's public feeds, read by the visitor's browser: NFL game summaries once a minute, and player
// projections every ten minutes.

// League scoring, by the stat names in ESPN's box score.
const LIVE_SCORING = {
  passingYards: n => Math.floor(n / 5) * 0.2, passingTouchdowns: n => n * 4, interceptions: n => n * -2,
  rushingYards: n => n * 0.1, rushingTouchdowns: n => n * 6,
  receptions: n => n * 0.5, receivingYards: n => n * 0.1, receivingTouchdowns: n => n * 6,
  fumblesLost: n => n * -2, kickReturnTouchdowns: n => n * 6, puntReturnTouchdowns: n => n * 6,
  twoPoint: n => n * 2
};

// The same scoring by the stat numbers in ESPN's fantasy projections (5 is every 5 passing yards).
const PROJECTION_SCORING = { 4: 4, 5: 0.2, 19: 2, 20: -2, 24: 0.1, 25: 6, 26: 2, 42: 0.1, 43: 6, 44: 2, 53: 0.5, 63: 6, 72: -2, 101: 6, 102: 6 };

// ESPN's current projections for these players in one NFL week, as { player id: points }. Someone
// ruled out is 0. Throws if they can't be read.
async function liveProjections(year, nflWeek, ids){
  const filter = { players: { filterIds: { value: ids.map(Number) }, filterStatsForTopScoringPeriodIds: { value: 1, additionalValue: [`11${year}${nflWeek}`] } } };
  const r = await fetch(`https://lm-api-reads.fantasy.espn.com/apis/v3/games/ffl/seasons/${year}/segments/0/leaguedefaults/3?view=kona_player_info&scoringPeriodId=${nflWeek}`, { headers: { 'X-Fantasy-Filter': JSON.stringify(filter) } });
  if(!r.ok) throw new Error(`projections: ${r.status}`);
  const out = {};
  (await r.json()).players.forEach(({ player }) => {
    const week = player.stats.find(x => x.statSourceId === 1 && x.statSplitTypeId === 1 && x.scoringPeriodId === nflWeek);
    if(week) out[player.id] = Object.keys(PROJECTION_SCORING).reduce((n, k) => n + (week.stats[k] || 0) * PROJECTION_SCORING[k], 0);
  });
  return out;
}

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

// Each player's stat line in one NFL game, by ESPN player id: "6 REC, 116 YDS, 2 TD".
function statLinesFromGame(summary){
  const lines = {};
  const n = (v, word) => Number(v) ? [`${v} ${word}`] : [];
  const WORDS = {
    passing: s => [s['completions/passingAttempts'], `${s.passingYards} YDS`, ...n(s.passingTouchdowns, 'TD'), ...n(s.interceptions, 'INT')],
    rushing: s => [`${s.rushingAttempts} CAR`, `${s.rushingYards} YDS`, ...n(s.rushingTouchdowns, 'TD')],
    receiving: s => [`${s.receptions} REC`, `${s.receivingYards} YDS`, ...n(s.receivingTouchdowns, 'TD')],
    fumbles: s => n(s.fumblesLost, 'FUM LOST')
  };
  ((summary.boxscore || {}).players || []).forEach(team => Object.keys(WORDS).forEach(name => {
    const group = (team.statistics || []).find(g => g.name === name);
    ((group || {}).athletes || []).forEach(a => {
      const stat = {};
      group.keys.forEach((k, i) => { stat[k] = a.stats[i]; });
      const line = WORDS[name](stat).join(', ');
      if(line) (lines[a.athlete.id] = lines[a.athlete.id] || []).push(line);
    });
  }));
  Object.keys(lines).forEach(id => { lines[id] = lines[id].join('; '); });
  return lines;
}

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
  // A touchdown after the other team's "RECOVERED by" isn't the offense's.
  const td = /TOUCHDOWN/.test(main.split('RECOVERED by')[0]) && !/TOUCHDOWN NULLIFIED/i.test(main);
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
    return s.nfl === abbr[team] && who.slice(dot + 1).trim() === s.last && s.first.replace(/\W/g, '').toLowerCase().startsWith(who.slice(0, dot).replace(/\W/g, '').toLowerCase());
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
    if(count === 1 && !y && !tds) bits.push(`${noun} for no gain`);
    else if(count === 1) bits.push(tds ? `${y}-yard ${tdNoun}` : `${y}-yard ${noun}`);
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
        cards.push({ t, team, ids: [a.id, b.id], who: `${byId[a.id].name} to ${byId[b.id].name}`, text: `${y}-yard ${a.stat.passingTouchdowns ? 'touchdown' : 'completion'}${fumble}`, pts: a.pts + b.pts });
        return;
      }
      own.forEach(p => {
        if(notable(p)){ cards.push({ t, team, ids: [p.id], who: byId[p.id].name, text: playWords(p.stat), pts: p.pts }); return; }
        let c = open[p.id];
        if(!c){ c = open[p.id] = { team, ids: [p.id], who: byId[p.id].name, stat: {}, pts: 0 }; cards.push(c); }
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

// Starts the minute-by-minute updates. On the homepage, pass onScore: it runs when the score
// changes, after the totals are put in LIVE_SCORES for the scoreboard strip and the bracket.
// On championship.html, pass the id of the element to draw the whole tracker in. If a game can't
// be loaded, the last version stays up, rather than a total that is missing a game.
function startLiveMatchup({ sectionId, onScore }){
  const el = sectionId && document.getElementById(sectionId);
  if(typeof LIVE_LINEUPS === 'undefined' || typeof SEASONS === 'undefined') return;
  const year = Object.keys(LIVE_LINEUPS).sort((a,b) => b - a)[0];
  const week = Object.keys(LIVE_LINEUPS[year]).pop();
  const lineup = LIVE_LINEUPS[year][week];
  const teams = Object.keys(lineup.teams);
  // The homepage goes back to the official score once it is in SEASONS.
  if(onScore){
    const po = currentPlayoffRound(year);
    const final = po && po.week === week && po.games.find(g => teams.includes(g.away) && teams.includes(g.home));
    if(!final || final.awayScore || final.homeScore) return;
  }

  const starters = teams.flatMap(team => lineup.teams[team].map(([id, name, pos, nfl, game, proj]) => ({ id, name, pos, nfl, game, proj, team })));
  const games = {}; // NFL game id -> { name, away, home, kickoff, loaded, over, live, status, scores, pts, stats, plays, clock }
  lineup.windows.forEach(w => w.games.forEach(([id, name, away, home]) => { games[id] = { name, away, home, kickoff: new Date(w.kickoff).getTime(), clock: [], plays: [], pts: {} }; }));
  let busy = false, drawn = '', projectedAt = 0;

  const read = (id, sum) => {
    const g = games[id];
    g.over = sum.header.competitions[0].status.type.completed;
    g.live = sum.header.competitions[0].status.type.state === 'in';
    g.pts = fantasyPointsFromGame(sum);
    g.stats = statLinesFromGame(sum);
    g.status = sum.header.competitions[0].status.type.shortDetail.replace(' - ', ' ');
    g.scores = {};
    sum.header.competitions[0].competitors.forEach(c => { g.scores[c.team.abbreviation] = c.score || 0; });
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
    if(onScore){
      const weeks = LIVE_SCORES[year] = LIVE_SCORES[year] || {};
      const old = weeks[week] || {};
      const shown = {};
      teams.forEach(t => { shown[t] = Number(score[t].toFixed(1)); });
      if(teams.some(t => old[t] !== shown[t])){ weeks[week] = { ...old, ...shown }; onScore(); }
    }
    if(!el) return;
    const cards = timelineCards(Object.values(games).flatMap(g => g.plays), starters);
    // When a game is over, any gap between its plays and the official box score is its own card.
    starters.forEach(s => {
      const g = games[s.game];
      if(!g.over) return;
      const gap = (g.pts[s.id] || 0) - g.plays.flatMap(p => p.parts).filter(p => p.id === s.id).reduce((n, p) => n + p.pts, 0);
      if(Math.abs(gap) >= 0.05) cards.push({ t: g.clock.length ? g.clock[g.clock.length - 1].t : g.kickoff, team: s.team, ids: [s.id], who: s.name, text: 'Official stats update', pts: gap });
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
    const html = liveTimelineHtml(teams, score, cards, line, lineup.windows, games, starters);
    if(html !== drawn){ drawn = html; el.innerHTML = html; wireLiveCharts(el); }
  };

  // Only the win chance uses projections, so the homepage skips them. If they can't be read, the
  // last ones (at first, those in LIVE_LINEUPS) stay.
  const project = async () => {
    const left = starters.filter(s => !games[s.game].over);
    if(!el || !left.length || Date.now() - projectedAt < 600000) return;
    projectedAt = Date.now();
    try {
      const now = await liveProjections(year, Number(week.replace(/\D/g, '')), left.map(s => s.id));
      if(Object.values(now).some(n => n > 0)) left.forEach(s => { if(s.id in now) s.proj = now[s.id]; });
    } catch(e) { /* try again in ten minutes */ }
  };

  const update = async () => {
    if(busy || document.hidden) return;
    const started = Object.keys(games).filter(id => Date.now() >= games[id].kickoff);
    busy = true;
    const projected = project();
    if(!started.length){ await projected; busy = false; if(el) draw(); return; }
    await Promise.all(started.filter(id => !games[id].over).map(async id => {
      try {
        const r = await fetch(`https://site.api.espn.com/apis/site/v2/sports/football/nfl/summary?event=${id}`);
        if(r.ok) read(id, await r.json());
      } catch(e) { /* try again next minute */ }
    }).concat(projected));
    busy = false;
    if(started.every(id => games[id].loaded)) draw();
    else if(el && !drawn) el.innerHTML = '<p class="muted">The NFL stats didn\'t load. Trying again every minute.</p>';
  };
  if(el){
    // The pinned scoreboard sits right under the site header, which is pinned too.
    const header = document.querySelector('.site-header');
    const fit = () => el.style.setProperty('--lt-top', `${header.offsetHeight}px`);
    fit();
    window.addEventListener('resize', fit);
  }
  update();
  setInterval(update, 60000);
  document.addEventListener('visibilitychange', update);
}

// A player's ESPN headshot. If it can't load, it is taken out and the text stands alone.
const playerPhoto = id => `<img class="lt-photo" src="https://a.espncdn.com/combiner/i?img=/i/headshots/nfl/players/full/${id}.png&amp;w=120&amp;h=88&amp;cb=1" alt="" width="60" height="44" onerror="this.remove()">`;

// Both lineups head to head, one row per spot: photo, NFL game, stats and points. Starters still
// to play are faded and the ones playing now are tagged red.
const LIVE_SLOTS = ['QB', 'RB', 'RB', 'WR', 'WR', 'TE', 'FLEX', 'FLEX'];
function liveLineupsHtml(teams, starters, games){
  const when = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', weekday: 'short', hour: 'numeric', minute: '2-digit' });
  const side = t => t === teams[0] ? 'L' : 'D';
  const left = t => {
    const own = starters.filter(s => s.team === t), now = own.filter(s => games[s.game].live).length;
    return `${own.filter(s => !games[s.game].over).length - now} left to play${now ? `, ${now} playing` : ''}`;
  };
  const cell = s => {
    if(!s) return '<div></div>';
    const g = games[s.game], on = g.live || g.over;
    const home = s.nfl === g.home, opp = home ? g.away : g.home;
    const info = on ? `${s.nfl} ${g.scores[s.nfl]}, ${opp} ${g.scores[opp]} <b>${g.status}</b>` : `${home ? '' : '@'}${opp} ${when.format(g.kickoff).replace(',', '')}`;
    const last = s.name.split(' ').slice(1).join(' ');
    return `<div class="lt-man lt-man-${side(s.team)} ${g.live ? 'lt-now' : g.over ? 'lt-done' : 'lt-wait'}">
        ${playerPhoto(s.id)}
        <div class="lt-who">
          <a href="${playerHref(s.name)}"><span class="lt-full">${s.name}</span><span class="lt-init">${s.name[0]}. ${last}</span></a> <span class="lt-pos">${s.nfl} ${s.pos}</span>
          <small>${info}</small>
          ${on ? `<small>${(g.stats[s.id] || 'No stats yet').replace(/(\d) /g, '$1&nbsp;')}</small>` : ''}
        </div>
        <strong>${on ? (Math.round((g.pts[s.id] || 0) * 10) / 10).toFixed(1) : '--'}</strong>
      </div>`;
  };
  const rows = LIVE_SLOTS.map((slot, i) => {
    const [a, b] = teams.map(t => starters.filter(s => s.team === t)[i]);
    return `<div class="lt-row">${cell(a)}<div class="lt-slot">${slot}</div>${cell(b)}</div>`;
  }).join('');
  return `<div class="lt-lineups">
    <div class="lt-row lt-row-head"><h3 class="lt-L">${teams[0]}<span>${left(teams[0])}</span></h3><div class="lt-slot"></div><h3 class="lt-D">${teams[1]}<span>${left(teams[1])}</span></h3></div>
    ${rows}
  </div>`;
}

function liveTimelineHtml(teams, score, cards, line, windows, games, starters){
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

  // Newest first, under the kickoff window each card falls in.
  const start = k => new Date(windows[k].kickoff).getTime();
  let tl = '', at = -1;
  cards.slice().reverse().forEach(c => {
    let k = windows.length - 1;
    while(k > 0 && start(k) > c.t) k--;
    if(k !== at){ at = k; tl += `<div class="lt-game"><h3>${windows[k].title}</h3><p>${windows[k].games.map(g => g[1]).join(', ')}</p></div>`; }
    if(c.swap) tl += `<div class="lt-swap lt-${side(c.swap)}">Lead change: ${c.swap}</div>`;
    tl += `<article class="lt-ev lt-${side(c.team)}${c.pts >= 8 ? ' lt-big' : ''}"><div class="lt-card">
        <div class="lt-photos">${c.ids.map(playerPhoto).join('')}</div>
        <div class="lt-body">
          <header><b>${c.who}</b><span class="lt-pts">${c.pts > 0 ? '+' : '−'}${f(Math.abs(c.pts))}</span></header>
          <p>${c.text} <small>${time(c.t)}</small></p>
        </div>
        <div class="lt-run">${teams.map(t => `<span>${short(t)} <b class="lt-${side(t)}">${f(c.score[t])}</b></span>`).join('')}</div>
      </div></article>`;
  });

  return `<div class="lt-board">
      <div class="lt-when">${status}</div>
      <div class="lt-score">
        <div><span>${teams[0]}</span><strong class="lt-L">${f(score[teams[0]])}</strong></div>
        <div class="lt-lead">${d ? `${short(d > 0 ? teams[0] : teams[1])} by ${f(Math.abs(d))}` : 'Tied'}</div>
        <div><span>${teams[1]}</span><strong class="lt-D">${f(score[teams[1]])}</strong></div>
      </div>
      <div class="lt-bar" role="img" aria-label="Win chance: ${teams[0]} ${w}%, ${teams[1]} ${100 - w}%"><i style="width:${w}%">${w > 9 ? w + '%' : ''}</i><i>${w < 91 ? 100 - w + '%' : ''}</i></div>
    </div>
    ${cards.length ? liveChartsHtml(teams, score, cards, line, windows) : ''}
    ${liveLineupsHtml(teams, starters, games)}
    ${cards.length ? `<div class="lt-list">${tl}</div>` : '<p class="muted">The first scoring play will show here.</p>'}
    <p class="lt-note">Times are Eastern. Win chance is this site's estimate from the score, each starter's latest ESPN projection and the time left in his game.</p>`;
}

// Points race and win chance charts. Both share one x axis: the start, each timeline entry in
// order, then the score now.
function liveChartsHtml(teams, score, cards, line, windows){
  const short = t => (typeof TEAM_SHORT_NAMES !== 'undefined' && TEAM_SHORT_NAMES[t]) || t.replace(/^(The|Lincoln) /, '');
  const when = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', weekday: 'short', hour: 'numeric', minute: '2-digit' });
  const zero = { [teams[0]]: 0, [teams[1]]: 0 };
  const steps = [{ score: zero, label: 'Start' }, ...cards.map(c => ({ score: c.score, label: when.format(c.t) + ' ET', t: c.t })), { score, label: 'Now' }]
    .map((p, i) => ({ ...p, w: line[i] }));
  const W = 440, H = 230, L = 44, R = 8, T = 8, B = 24;
  const x = i => L + i / (steps.length - 1) * (W - L - R);
  const path = (ys, cls) => `<polyline class="${cls}" points="${ys.map((v, i) => `${x(i).toFixed(1)},${v.toFixed(1)}`).join(' ')}"/>`;
  const dot = (v, cls) => `<circle class="${cls}" cx="${x(steps.length - 1)}" cy="${v.toFixed(1)}" r="4.5"/>`;
  const grid = (v, text, cls = '') => `<line class="lt-grid ${cls}" x1="${L}" x2="${W - R}" y1="${v}" y2="${v}"/><text x="${L - 6}" y="${v + 4}" text-anchor="end">${text}</text>`;

  // A tick where each kickoff window's first entry falls; its day is left out if it would overlap.
  let last = -100;
  const ticks = windows.map((w, k) => {
    const from = new Date(w.kickoff).getTime(), to = windows[k + 1] ? new Date(windows[k + 1].kickoff).getTime() : Infinity;
    const i = steps.findIndex(p => p.t >= from && p.t < to);
    if(i < 0) return '';
    const at = x(i), name = w.title.replace(/^(\w{3})\w*day/, '$1').replace(/ (Night|PM)$/, '').replace(',', '');
    const text = at - last >= 62 && at <= W - 50 ? `<text x="${at.toFixed(1)}" y="${H - 6}">${name}</text>` : '';
    if(text) last = at;
    return `<line class="lt-tick" x1="${at.toFixed(1)}" x2="${at.toFixed(1)}" y1="${T}" y2="${H - B}"/>${text}`;
  }).join('');

  const top = Math.max(...steps.flatMap(p => [p.score[teams[0]], p.score[teams[1]]]), 5);
  const gap = [2, 5, 10, 20, 25, 50].find(g => top / g <= 5) || 100;
  const max = Math.ceil(top / gap) * gap;
  const py = v => T + (1 - Math.max(0, v) / max) * (H - T - B), wy = v => T + (1 - v / 100) * (H - T - B);
  const rows = Array.from({ length: Math.round(max / gap) + 1 }, (_, i) => grid(py(i * gap), i * gap)).join('');
  const pts = teams.map(t => steps.map(p => py(p.score[t])));
  const now = steps[steps.length - 1];
  const svg = (label, inner) => `<svg class="lt-chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="${label}">${inner}<line class="lt-cross" y1="${T}" y2="${H - B}"/></svg>`;
  const tips = steps.map((p, i) => [(x(i) / W).toFixed(4), p.label, p.score[teams[0]].toFixed(1), p.score[teams[1]].toFixed(1), p.w]);
  const key = (cls, text) => `<span><i class="lt-key ${cls}"></i>${text}</span>`;

  return `<div class="lt-charts" data-names="${teams.map(short).join('|')}" data-tips='${JSON.stringify(tips)}'>
    <div class="lt-chart-card"><h3>Points Race</h3>
      <div class="lt-legend">${key('lt-L', `${short(teams[0])} ${now.score[teams[0]].toFixed(1)}`)}${key('lt-D', `${short(teams[1])} ${now.score[teams[1]].toFixed(1)}`)}</div>
      ${svg(`Points race: ${teams[0]} ${now.score[teams[0]].toFixed(1)}, ${teams[1]} ${now.score[teams[1]].toFixed(1)}`, rows + ticks + path(pts[0], 'lt-L') + path(pts[1], 'lt-D') + dot(pts[0][steps.length - 1], 'lt-L') + dot(pts[1][steps.length - 1], 'lt-D'))}
    </div>
    <div class="lt-chart-card"><h3>Win Chance</h3>
      <div class="lt-legend">${key('lt-L', `${short(teams[0])} ${now.w}%`)}${key('lt-D', `${short(teams[1])} ${100 - now.w}%`)}<span class="lt-est">Site estimate</span></div>
      ${svg(`Win chance, site estimate: ${teams[0]} ${now.w}%, ${teams[1]} ${100 - now.w}%`, grid(wy(100), '100%') + grid(wy(75), '75%') + grid(wy(50), '50%', 'lt-mid') + grid(wy(25), '25%') + grid(wy(0), '0%') + ticks + path(steps.map(p => wy(100 - p.w)), 'lt-D') + path(steps.map(p => wy(p.w)), 'lt-L') + dot(wy(100 - now.w), 'lt-D') + dot(wy(now.w), 'lt-L'))}
    </div>
    <div class="lt-tip" hidden></div>
  </div>`;
}

// Point at, tap or drag along either chart to read both teams' points and win chance at that moment.
function wireLiveCharts(el){
  const box = el.querySelector('.lt-charts');
  if(!box) return;
  const tips = JSON.parse(box.dataset.tips), names = box.dataset.names.split('|'), tip = box.querySelector('.lt-tip');
  const svgs = [...box.querySelectorAll('.lt-chart')];
  const hide = () => { tip.hidden = true; svgs.forEach(s => s.classList.remove('lt-on')); };
  svgs.forEach(svg => {
    const show = e => {
      const r = svg.getBoundingClientRect(), b = box.getBoundingClientRect(), at = (e.clientX - r.left) / r.width;
      const p = tips.reduce((a, c) => Math.abs(c[0] - at) < Math.abs(a[0] - at) ? c : a);
      svgs.forEach(s => {
        const l = s.querySelector('.lt-cross');
        l.setAttribute('x1', p[0] * 440); l.setAttribute('x2', p[0] * 440);
        s.classList.add('lt-on');
      });
      tip.innerHTML = `<b>${p[1]}</b><span><i class="lt-key lt-L"></i>${names[0]} ${p[2]} (${p[4]}%)</span><span><i class="lt-key lt-D"></i>${names[1]} ${p[3]} (${100 - p[4]}%)</span>`;
      tip.hidden = false;
      const px = r.left - b.left + p[0] * r.width;
      tip.style.left = Math.max(0, Math.min(b.width - tip.offsetWidth, px + (p[0] > 0.5 ? -tip.offsetWidth - 10 : 10))) + 'px';
      tip.style.top = (r.top - b.top + 8) + 'px';
    };
    svg.addEventListener('pointermove', show);
    svg.addEventListener('pointerdown', show);
    svg.addEventListener('pointerleave', hide);
  });
}
