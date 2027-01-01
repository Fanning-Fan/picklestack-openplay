/* PickleStack v3 — Continuous Auto-Flow Stacking, 5 Open Play Modes, Late-Arrival Fairness & Reclub Importer */
const STORAGE_KEY = 'picklestack_clean_v2';

const MODE_DESCRIPTIONS = {
  social_mixer:
    '🔄 <strong>Social Mixer:</strong> All 4 rotate off. Continuously pairs waiting players with fresh partners &amp; equal court time.',
  winners_split:
    '🏆 <strong>Winners Stay &amp; Split:</strong> Winners stay &amp; split sides with 2 incoming players (capped at <strong>2 games in a row</strong> so everyone plays!).',
  winners_ladder:
    '⚔️ <strong>Winners vs. Challengers Queue:</strong> All 4 rotate off, grouping recent Winners together and Challengers together for competitive rallies.',
  skill_balanced:
    '⚖️ <strong>Balanced Teams:</strong> All 4 rotate off. Pairs <code>#1 + #4</code> vs <code>#2 + #3</code> by session win rate so teams stay even.',
  up_down_river:
    '👑 <strong>Up &amp; Down River:</strong> Winners flow toward Court 1 (Champ Court) &amp; split partners; Challengers flow toward lower courts.'
};

let waitTickCounter = 1;
function nextWaitTick() {
  waitTickCounter += 1;
  return Date.now() * 100 + (waitTickCounter % 100);
}

function createEmptyCourt(num) {
  return {
    id: `court_${num}`,
    name: `Court ${num}`,
    players: [null, null, null, null], // [A1, A2, B1, B2]
    scoreA: 0,
    scoreB: 0,
    startedAt: null
  };
}

function createEmptyStack(index, badge = '') {
  return {
    id: `stk_${Date.now()}_${Math.random().toString(36).slice(2, 6)}_${index}`,
    badge, // '', 'Winners Pod', 'Challengers Pod', 'Champ Next'
    slots: [null, null, null, null] // [TeamA1, TeamB1, TeamA2, TeamB2]
  };
}

function getCleanDefaultState() {
  return {
    courtCount: 1,
    rotationMode: 'social_mixer',
    autoFlow: true, // Continuous Auto-Stack ON by default!
    players: [],
    courts: [createEmptyCourt(1)],
    stacks: [],
    history: [],
    partnerCounts: {}, // { "idA|idB": count }
    opponentCounts: {} // { "idA|idB": count }
  };
}

let state = loadState();
let selectedBenchPlayerId = null;
let selectedStackSlot = null; // { sIdx, slotIdx, pid }
let finishingCourtIndex = null;
let chosenWinnerSide = 'A';
let roundSecondsLeft = 12 * 60;
let roundTimerInterval = null;
let deferredInstallPrompt = null;

// Reclub Importer Preview State
let previewCandidates = [];
let importArrivalStatus = 'expected';

function normalizeState(parsed) {
  if (parsed.autoFlow === undefined) parsed.autoFlow = true;
  if (parsed.rotationMode === 'four_off' || !MODE_DESCRIPTIONS[parsed.rotationMode]) {
    parsed.rotationMode = parsed.rotationMode === 'winners_split' ? 'winners_split' : 'social_mixer';
  }
  if (!parsed.partnerCounts) parsed.partnerCounts = {};
  if (!parsed.opponentCounts) parsed.opponentCounts = {};

  parsed.players.forEach((p, idx) => {
    if (p.status !== 'expected' && p.status !== 'active' && p.status !== 'resting') {
      p.status = p.active === false ? 'resting' : 'active';
    }
    if (typeof p.fairnessOffset !== 'number') p.fairnessOffset = 0;
    if (typeof p.waitingSince !== 'number') p.waitingSince = idx + 1;
    if (typeof p.courtStreak !== 'number') p.courtStreak = 0;
    if (!p.lastResult) p.lastResult = null;
  });
  return parsed;
}

function loadState() {
  try {
    localStorage.removeItem('picklestack_state_v1');
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return getCleanDefaultState();
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed.players) || !Array.isArray(parsed.courts) || !Array.isArray(parsed.stacks)) {
      return getCleanDefaultState();
    }
    return normalizeState(parsed);
  } catch {
    return getCleanDefaultState();
  }
}

function saveState() {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
}

function showToast(msg) {
  const el = document.getElementById('toastMsg');
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(showToast._t);
  showToast._t = setTimeout(() => el.classList.remove('show'), 2600);
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function pairKey(id1, id2) {
  return id1 < id2 ? `${id1}|${id2}` : `${id2}|${id1}`;
}

function getPartnerCount(id1, id2) {
  return state.partnerCounts[pairKey(id1, id2)] || 0;
}

function getOpponentCount(id1, id2) {
  return state.opponentCounts[pairKey(id1, id2)] || 0;
}

function recordMatchPairings(teamAIds, teamBIds) {
  if (teamAIds.length === 2) {
    const k = pairKey(teamAIds[0], teamAIds[1]);
    state.partnerCounts[k] = (state.partnerCounts[k] || 0) + 1;
  }
  if (teamBIds.length === 2) {
    const k = pairKey(teamBIds[0], teamBIds[1]);
    state.partnerCounts[k] = (state.partnerCounts[k] || 0) + 1;
  }
  teamAIds.forEach((a) => {
    teamBIds.forEach((b) => {
      const k = pairKey(a, b);
      state.opponentCounts[k] = (state.opponentCounts[k] || 0) + 1;
    });
  });
}

function getPlayer(id) {
  return state.players.find((p) => p.id === id) || null;
}

function getCourtPlayerIds() {
  const onCourt = new Set();
  state.courts.forEach((c) => c.players.forEach((pid) => pid && onCourt.add(pid)));
  return onCourt;
}

function getBusyPlayerIds() {
  const busy = getCourtPlayerIds();
  state.stacks.forEach((s) => s.slots.forEach((pid) => pid && busy.add(pid)));
  return busy;
}

function getExpectedPlayers() {
  const busy = getBusyPlayerIds();
  return state.players.filter((p) => p.status === 'expected' && !busy.has(p.id));
}

function getBenchPlayers() {
  const busy = getBusyPlayerIds();
  return state.players.filter((p) => p.status === 'active' && !busy.has(p.id));
}

/* Floor-match fairness offset when a player arrives mid-session so they play right away without hogging 4 straight games */
function assignArrivalFairness(player) {
  const activePeers = state.players.filter((p) => p.id !== player.id && p.status === 'active');
  if (activePeers.length === 0) {
    player.fairnessOffset = 0;
  } else {
    const minPeerEffective = Math.min(...activePeers.map((p) => p.games + (p.fairnessOffset || 0)));
    if (player.games === 0 && minPeerEffective >= 1) {
      // Give a 0.5-game priority boost ahead of the floor so they enter the very next pod, then sync with everyone
      player.fairnessOffset = Math.max(0, minPeerEffective - 0.5);
    }
  }
  player.waitingSince = nextWaitTick();
}

function getEffectiveGames(p) {
  return p.games + (p.fairnessOffset || 0);
}

function getPlayerSkillScore(p) {
  const winRate = p.games > 0 ? p.wins / p.games : 0.5;
  const netWins = p.wins - p.losses;
  return winRate * 100 + netWins * 5;
}

/* Choose optimal [TeamA1, TeamB1, TeamA2, TeamB2] slot arrangement for 4 players */
function arrangeQuartetSlots(quartet, mode) {
  if (quartet.length < 4) {
    return [quartet[0]?.id || null, quartet[1]?.id || null, quartet[2]?.id || null, null];
  }

  // Skill-Balanced mode: rank #1..#4 and pair (#1 + #4) vs (#2 + #3)
  if (mode === 'skill_balanced') {
    const ranked = [...quartet].sort(
      (a, b) => (getPlayerSkillScore(b) - getPlayerSkillScore(a)) || (getPartnerCount(a.id, b.id))
    );
    // Team A = ranked[0] & ranked[3], Team B = ranked[1] & ranked[2]
    return [ranked[0].id, ranked[1].id, ranked[3].id, ranked[2].id];
  }

  // Partner-Variety optimizer: test all 3 ways to split 4 players into 2 teams and pick fewest repeated partners/opponents
  const [p0, p1, p2, p3] = quartet;
  const candidates = [
    { slots: [p0.id, p2.id, p1.id, p3.id], teamA: [p0.id, p1.id], teamB: [p2.id, p3.id] },
    { slots: [p0.id, p1.id, p2.id, p3.id], teamA: [p0.id, p2.id], teamB: [p1.id, p3.id] },
    { slots: [p0.id, p1.id, p3.id, p2.id], teamA: [p0.id, p3.id], teamB: [p1.id, p2.id] }
  ];

  let best = candidates[0];
  let bestCost = Infinity;

  candidates.forEach((cand) => {
    const partnerPenalty =
      (getPartnerCount(cand.teamA[0], cand.teamA[1]) + getPartnerCount(cand.teamB[0], cand.teamB[1])) * 12;
    const oppPenalty =
      getOpponentCount(cand.teamA[0], cand.teamB[0]) +
      getOpponentCount(cand.teamA[0], cand.teamB[1]) +
      getOpponentCount(cand.teamA[1], cand.teamB[0]) +
      getOpponentCount(cand.teamA[1], cand.teamB[1]);
    // Tiny random jitter breaks 0-0 ties nicely on session start
    const cost = partnerPenalty + oppPenalty + Math.random() * 0.25;
    if (cost < bestCost) {
      bestCost = cost;
      best = cand;
    }
  });

  return best.slots;
}

/* ---------- CONTINUOUS AUTO-FLOW STACKING ENGINE ---------- */
function syncContinuousAutoStack(forceRebuildAll = false) {
  const onCourt = getCourtPlayerIds();

  // 1. Scrub any non-active or on-court player out of existing stacks
  state.stacks.forEach((stk) => {
    stk.slots = stk.slots.map((pid) => {
      if (!pid || onCourt.has(pid)) return null;
      const p = getPlayer(pid);
      if (!p || p.status !== 'active') return null;
      return pid;
    });
  });

  if (!state.autoFlow) {
    // Manual self-stacking mode: just ensure at least 1 open slot pod exists
    state.stacks = state.stacks.filter((s, idx) => idx === 0 || s.slots.some((x) => x !== null));
    if (state.stacks.length === 0 || !state.stacks.some((s) => s.slots.some((x) => x === null))) {
      state.stacks.push(createEmptyStack(state.stacks.length + 1));
    }
    return;
  }

  // 2. Keep already-full 4-player pods at the front locked (unless forceRebuildAll e.g. user clicked Reshuffle or changed mode)
  const lockedPods = [];
  const lockedIds = new Set();
  const partialFrontIds = [];

  if (!forceRebuildAll) {
    for (const stk of state.stacks) {
      const validIds = stk.slots.filter(Boolean);
      if (validIds.length === 4 && partialFrontIds.length === 0) {
        // Keep full waiting pod intact so players next in line don't suddenly change
        lockedPods.push(stk);
        validIds.forEach((id) => lockedIds.add(id));
      } else {
        // Collect players from partial pods in order so they stay first in line for the next forming pod!
        validIds.forEach((id) => {
          if (!lockedIds.has(id) && !partialFrontIds.includes(id)) {
            partialFrontIds.push(id);
          }
        });
      }
    }
  }

  // 3. Gather all remaining active off-court players
  const remainingBench = state.players.filter(
    (p) => p.status === 'active' && !onCourt.has(p.id) && !lockedIds.has(p.id) && !partialFrontIds.includes(p.id)
  );

  // Sort remaining bench by fairness (effectiveGames) -> mode grouping -> longest wait time
  remainingBench.sort((a, b) => {
    const egDiff = getEffectiveGames(a) - getEffectiveGames(b);
    if (Math.abs(egDiff) > 0.01) return egDiff;

    if (state.rotationMode === 'winners_ladder' || state.rotationMode === 'up_down_river') {
      const tierA = a.lastResult === 'W' ? 0 : a.lastResult === 'L' ? 2 : 1;
      const tierB = b.lastResult === 'W' ? 0 : b.lastResult === 'L' ? 2 : 1;
      if (tierA !== tierB) return tierA - tierB;
    }

    return (a.waitingSince || 0) - (b.waitingSince || 0);
  });

  const partialFrontPlayers = partialFrontIds.map((id) => getPlayer(id)).filter(Boolean);
  const pool = [...partialFrontPlayers, ...remainingBench];

  const newPods = [...lockedPods];

  while (pool.length >= 4) {
    const quartet = pool.splice(0, 4);
    let badge = '';
    if (state.rotationMode === 'winners_ladder') {
      const winCount = quartet.filter((p) => p.lastResult === 'W').length;
      if (winCount >= 3) badge = 'Winners Pod';
      else if (quartet.filter((p) => p.lastResult === 'L').length >= 3) badge = 'Challengers';
    } else if (state.rotationMode === 'up_down_river' && newPods.length === 0) {
      badge = 'Court 1 Priority';
    }
    const pod = createEmptyStack(newPods.length + 1, badge);
    pod.slots = arrangeQuartetSlots(quartet, state.rotationMode);
    newPods.push(pod);
  }

  // If 1–3 leftover players are waiting for an active court to finish, show them queued in the trailing partial pod!
  if (pool.length > 0) {
    const tailPod = createEmptyStack(newPods.length + 1);
    tailPod.slots = [pool[0]?.id || null, pool[1]?.id || null, pool[2]?.id || null, null];
    newPods.push(tailPod);
  }

  state.stacks = newPods;
}

/* ---------- RENDER ---------- */
function renderAll() {
  syncContinuousAutoStack(false);
  renderTopStats();
  renderControls();
  renderExpectedTray();
  renderBench();
  renderCourts();
  renderStacks();
  renderStandings();
  saveState();
}

function renderTopStats() {
  const presentCount = state.players.filter((p) => p.status === 'active').length;
  const totalCount = state.players.length;
  let queuedCount = 0;
  state.stacks.forEach((s) => s.slots.forEach((pid) => { if (pid) queuedCount++; }));

  document.getElementById('statHereCount').textContent =
    totalCount > presentCount ? `${presentCount}/${totalCount}` : `${presentCount}`;
  document.getElementById('statQueuedCount').textContent = queuedCount;
  document.getElementById('statGamesCount').textContent = state.history.length;
}

function renderControls() {
  document.getElementById('courtCountSelect').value = String(state.courtCount);
  document.getElementById('rotationModeSelect').value = state.rotationMode;
  document.getElementById('modeDescriptionText').innerHTML =
    MODE_DESCRIPTIONS[state.rotationMode] || MODE_DESCRIPTIONS.social_mixer;

  const autoBtn = document.getElementById('toggleAutoFlowBtn');
  const manualFillBtn = document.getElementById('manualRestackBtn');
  const addPodBtn = document.getElementById('addPodBtn');

  if (state.autoFlow) {
    autoBtn.textContent = '🔄 Auto-Stack: ON';
    autoBtn.classList.add('btn-autoflow-on');
    manualFillBtn.style.display = 'none';
    addPodBtn.style.display = 'none';
  } else {
    autoBtn.textContent = '✋ Auto-Stack: OFF (Manual)';
    autoBtn.classList.remove('btn-autoflow-on');
    manualFillBtn.style.display = 'inline-flex';
    addPodBtn.style.display = 'inline-flex';
  }
}

function renderExpectedTray() {
  const expected = getExpectedPlayers();
  const tray = document.getElementById('expectedTray');
  const countSpan = document.getElementById('expectedCountSpan');
  const list = document.getElementById('expectedChipList');

  if (expected.length === 0) {
    tray.style.display = 'none';
    return;
  }

  tray.style.display = 'block';
  countSpan.textContent = String(expected.length);
  list.innerHTML = expected
    .map(
      (p) => `
      <div class="expected-chip" style="padding-right:6px;">
        <span data-checkin-id="${p.id}" style="display:inline-flex; align-items:center; gap:6px; cursor:pointer;" title="Tap to check in ${escapeHtml(p.name)}">
          <span class="expected-plus">✓ Check In</span>
          <span>${escapeHtml(p.name)}</span>
        </span>
        <button type="button" data-remove-expected="${p.id}" title="Remove ${escapeHtml(p.name)}"
                style="background:rgba(239,68,68,0.2); border:none; color:#fecaca; border-radius:50%; width:20px; height:20px; font-size:0.7rem; cursor:pointer; margin-left:4px; display:inline-flex; align-items:center; justify-content:center;">✕</button>
      </div>
    `
    )
    .join('');

  list.querySelectorAll('[data-checkin-id]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const p = getPlayer(btn.getAttribute('data-checkin-id'));
      if (!p) return;
      p.status = 'active';
      assignArrivalFairness(p);
      showToast(
        state.autoFlow
          ? `✅ ${p.name} checked in & auto-queued!`
          : `✅ ${p.name} checked in to Ready Bench!`
      );
      renderAll();
    });
  });

  list.querySelectorAll('[data-remove-expected]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      removePlayerCompletely(btn.getAttribute('data-remove-expected'));
    });
  });
}

function renderBench() {
  const bench = getBenchPlayers();
  const expected = getExpectedPlayers();
  const section = document.getElementById('readyBenchSection');
  const list = document.getElementById('benchChipList');
  const actions = document.getElementById('selectedBenchActions');
  const hint = document.getElementById('benchHint');

  if (selectedBenchPlayerId && !bench.some((p) => p.id === selectedBenchPlayerId)) {
    selectedBenchPlayerId = null;
  }

  // When Auto-Flow is ON and all checked-in players are already placed into Stacks/Courts, keep the bench compact & clean!
  if (state.autoFlow && bench.length === 0) {
    if (state.players.length === 0) {
      section.style.display = 'block';
      actions.style.display = 'none';
      hint.innerHTML = `🏓 Ready to Start`;
      list.innerHTML = `<div class="section-sub" style="padding:2px 0;">Tap <strong>📥 Import from Reclub</strong> above or enter player names — Auto-Stack will organize your matches automatically!</div>`;
    } else if (expected.length > 0 && state.players.filter((p) => p.status === 'active').length === 0) {
      section.style.display = 'block';
      actions.style.display = 'none';
      hint.innerHTML = `🏓 Waiting for Arrivals`;
      list.innerHTML = `<div class="section-sub" style="padding:2px 0;">Tap players in the yellow <strong>Expected</strong> box above as they arrive — they will flow straight into Upcoming Stacks!</div>`;
    } else {
      section.style.display = 'none';
    }
    return;
  }

  section.style.display = 'block';
  actions.style.display = selectedBenchPlayerId ? 'flex' : 'none';

  if (selectedBenchPlayerId) {
    const sel = getPlayer(selectedBenchPlayerId);
    hint.innerHTML = `🏓 Selected: <strong>${escapeHtml(sel.name)}</strong>`;
  } else {
    hint.innerHTML = `🏓 Unstacked Bench (${bench.length})`;
  }

  if (bench.length === 0) {
    list.innerHTML = `<div class="section-sub" style="padding:2px 0;">All checked-in players are stacked or on a court.</div>`;
    return;
  }

  const sorted = [...bench].sort((a, b) => getEffectiveGames(a) - getEffectiveGames(b));
  list.innerHTML = sorted
    .map((p) => {
      const isSel = p.id === selectedBenchPlayerId;
      return `
        <button type="button" class="player-chip ${isSel ? 'selected' : ''}" data-bench-id="${p.id}">
          <span>${escapeHtml(p.name)}</span>
          <span class="chip-games">${p.games}g</span>
        </button>
      `;
    })
    .join('');

  list.querySelectorAll('[data-bench-id]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const pid = btn.getAttribute('data-bench-id');
      // If a stacked player was selected, swap them with this bench player!
      if (selectedStackSlot) {
        state.stacks[selectedStackSlot.sIdx].slots[selectedStackSlot.slotIdx] = pid;
        selectedStackSlot = null;
        showToast('Swapped player into stack!');
        renderAll();
        return;
      }
      if (selectedBenchPlayerId === pid) {
        quickStackPlayer(pid);
        selectedBenchPlayerId = null;
      } else {
        selectedBenchPlayerId = pid;
      }
      renderAll();
    });
  });
}

function quickStackPlayer(pid) {
  for (const stk of state.stacks) {
    const emptyIdx = stk.slots.indexOf(null);
    if (emptyIdx !== -1) {
      stk.slots[emptyIdx] = pid;
      const p = getPlayer(pid);
      showToast(`${p ? p.name : 'Player'} added to queue!`);
      return;
    }
  }
  const newStk = createEmptyStack(state.stacks.length + 1);
  newStk.slots[0] = pid;
  state.stacks.push(newStk);
}

function formatElapsed(startedAt) {
  if (!startedAt) return 'Open';
  const sec = Math.max(0, Math.floor((Date.now() - startedAt) / 1000));
  const m = String(Math.floor(sec / 60)).padStart(2, '0');
  const s = String(sec % 60).padStart(2, '0');
  return `${m}:${s}`;
}

function getNextReadyStackIndex() {
  return state.stacks.findIndex((s) => s.slots.every((pid) => pid !== null));
}

function formatStackMatchupShort(stk) {
  if (!stk) return '';
  const a1 = getPlayer(stk.slots[0])?.name || '?';
  const b1 = getPlayer(stk.slots[1])?.name || '?';
  const a2 = getPlayer(stk.slots[2])?.name || '?';
  const b2 = getPlayer(stk.slots[3])?.name || '?';
  return `${a1} & ${a2} vs ${b1} & ${b2}`;
}

function renderCourts() {
  const grid = document.getElementById('courtsGrid');
  const readyStackIdx = getNextReadyStackIndex();
  const readyStack = readyStackIdx !== -1 ? state.stacks[readyStackIdx] : null;
  const readyLabel = readyStack ? formatStackMatchupShort(readyStack) : '';

  grid.innerHTML = state.courts
    .map((court, cIdx) => {
      const filledCount = court.players.filter(Boolean).length;
      const isLive = filledCount === 4;
      const pA1 = getPlayer(court.players[0]);
      const pA2 = getPlayer(court.players[1]);
      const pB1 = getPlayer(court.players[2]);
      const pB2 = getPlayer(court.players[3]);

      return `
        <div class="court-card ${isLive ? 'live' : ''}">
          <div class="court-top">
            <div class="court-name">
              <span class="${isLive ? 'live-dot' : 'idle-dot'}"></span>
              ${escapeHtml(court.name)}
              ${state.rotationMode === 'up_down_river' && cIdx === 0 && state.courts.length > 1 ? `<span class="badge-volt">👑 Champ</span>` : ''}
            </div>
            <span class="section-sub" style="color:#e2e8f0;" data-court-timer="${cIdx}">
              ${isLive ? '⏱ ' + formatElapsed(court.startedAt) : 'Free Court'}
            </span>
          </div>

          <div class="court-surface">
            ${
              filledCount === 0
                ? `<div class="court-empty">
                    <div style="font-weight:800; margin-bottom:4px;">${escapeHtml(court.name)} is Free</div>
                    <div style="font-size:0.82rem; opacity:0.92;">
                      ${
                        readyStack
                          ? `Next Up: <strong>${escapeHtml(readyLabel)}</strong>`
                          : 'Waiting for 4 checked-in players to form next stack'
                      }
                    </div>
                   </div>`
                : `
                  <div class="court-team">
                    <div class="slot-team-tag" style="color:#ffffff;">Team A</div>
                    <div class="court-player-slot">${pA1 ? escapeHtml(pA1.name) : 'Waiting...'}</div>
                    <div class="court-player-slot">${pA2 ? escapeHtml(pA2.name) : 'Waiting...'}</div>
                  </div>
                  <div>
                    <div class="court-vs-score">${court.scoreA} - ${court.scoreB}</div>
                  </div>
                  <div class="court-team">
                    <div class="slot-team-tag" style="color:#ffffff; text-align:right;">Team B</div>
                    <div class="court-player-slot">${pB1 ? escapeHtml(pB1.name) : 'Waiting...'}</div>
                    <div class="court-player-slot">${pB2 ? escapeHtml(pB2.name) : 'Waiting...'}</div>
                  </div>
                `
            }
          </div>

          ${
            filledCount > 0
              ? `
                <div class="score-mini-controls">
                  <div class="score-team-ctrl">
                    <button type="button" class="btn btn-sm" data-score-act="a-" data-cidx="${cIdx}">-</button>
                    <span style="font-size:0.78rem; font-weight:700;">Team A</span>
                    <button type="button" class="btn btn-sm" data-score-act="a+" data-cidx="${cIdx}">+1</button>
                  </div>
                  <div class="score-team-ctrl">
                    <button type="button" class="btn btn-sm" data-score-act="b-" data-cidx="${cIdx}">-</button>
                    <span style="font-size:0.78rem; font-weight:700;">Team B</span>
                    <button type="button" class="btn btn-sm" data-score-act="b+" data-cidx="${cIdx}">+1</button>
                  </div>
                </div>
                <div class="court-footer">
                  <button type="button" class="btn btn-volt btn-sm" style="flex:1;" data-finish-court="${cIdx}">🏁 Finish Game</button>
                  <button type="button" class="btn btn-sm" title="Cancel game without saving score" data-clear-court="${cIdx}">Cancel</button>
                </div>
              `
              : `
                <div class="court-footer">
                  <button type="button" class="btn btn-volt btn-sm" style="width:100%;" data-pull-stack="${cIdx}" ${readyStack ? '' : 'disabled'}>
                    ${readyStack ? `▶ Place Stack #${readyStackIdx + 1} on ${escapeHtml(court.name)}` : 'Waiting for 4 Present Players...'}
                  </button>
                </div>
              `
          }
        </div>
      `;
    })
    .join('');

  grid.querySelectorAll('[data-score-act]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const cIdx = Number(btn.getAttribute('data-cidx'));
      const act = btn.getAttribute('data-score-act');
      const c = state.courts[cIdx];
      if (act === 'a+') c.scoreA++;
      if (act === 'a-') c.scoreA = Math.max(0, c.scoreA - 1);
      if (act === 'b+') c.scoreB++;
      if (act === 'b-') c.scoreB = Math.max(0, c.scoreB - 1);
      renderAll();
    });
  });

  grid.querySelectorAll('[data-finish-court]').forEach((btn) => {
    btn.addEventListener('click', () => openFinishModal(Number(btn.getAttribute('data-finish-court'))));
  });

  grid.querySelectorAll('[data-clear-court]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const cIdx = Number(btn.getAttribute('data-clear-court'));
      state.courts[cIdx].players.forEach((pid) => {
        const p = pid ? getPlayer(pid) : null;
        if (p) p.courtStreak = 0;
      });
      state.courts[cIdx].players = [null, null, null, null];
      state.courts[cIdx].scoreA = 0;
      state.courts[cIdx].scoreB = 0;
      state.courts[cIdx].startedAt = null;
      showToast(`${state.courts[cIdx].name} freed — players returned to queue.`);
      renderAll();
    });
  });

  grid.querySelectorAll('[data-pull-stack]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const cIdx = Number(btn.getAttribute('data-pull-stack'));
      assignStackToCourt(getNextReadyStackIndex(), cIdx);
    });
  });
}

function assignStackToCourt(sIdx, cIdx) {
  if (sIdx === -1 || !state.stacks[sIdx]) {
    showToast('Need 4 checked-in players to start a match!');
    return false;
  }
  const stk = state.stacks[sIdx];
  if (!stk.slots.every(Boolean)) {
    showToast('That stack still needs 4 players!');
    return false;
  }
  state.stacks.splice(sIdx, 1);
  const court = state.courts[cIdx];
  court.players = [stk.slots[0], stk.slots[2], stk.slots[1], stk.slots[3]];
  court.players.forEach((pid) => {
    const p = getPlayer(pid);
    if (p) p.courtStreak = (p.courtStreak || 0) + 1;
  });
  court.scoreA = 0;
  court.scoreB = 0;
  court.startedAt = Date.now();
  selectedStackSlot = null;
  showToast(`▶ Placed stack onto ${court.name}!`);
  renderAll();
  return true;
}

function renderStacks() {
  const grid = document.getElementById('stacksGrid');
  const banner = document.getElementById('slotActionBanner');
  const unstackBtn = document.getElementById('slotUnstackBtn');

  // Validate selectedStackSlot still points to same player
  if (selectedStackSlot) {
    const cur = state.stacks[selectedStackSlot.sIdx]?.slots[selectedStackSlot.slotIdx];
    if (!cur || cur !== selectedStackSlot.pid) {
      selectedStackSlot = null;
    }
  }

  if (selectedStackSlot) {
    const p = getPlayer(selectedStackSlot.pid);
    banner.style.display = 'flex';
    document.getElementById('slotActionText').innerHTML =
      `Selected <strong>${escapeHtml(p?.name || 'Player')}</strong> — tap any other stacked player to <strong>swap spots</strong>, or choose:`;
    unstackBtn.style.display = state.autoFlow ? 'none' : 'inline-flex';
  } else {
    banner.style.display = 'none';
  }

  const freeCourts = state.courts
    .map((c, idx) => ({ court: c, idx }))
    .filter(({ court }) => court.players.every((p) => p === null));

  const slotLabels = ['Team A • P1', 'Team B • P1', 'Team A • P2', 'Team B • P2'];

  if (state.stacks.length === 0) {
    const onCourtCount = getCourtPlayerIds().size;
    grid.innerHTML = `
      <div class="card" style="grid-column: 1 / -1; text-align:center; padding:18px; margin-bottom:0;">
        <div class="section-sub">
          ${
            onCourtCount > 0
              ? 'Everyone checked in is currently playing on a court! When a court finishes (or more friends check in), the next stack will auto-fill here.'
              : 'Check in players above — Continuous Auto-Stack will build your 4-player pods here automatically!'
          }
        </div>
      </div>
    `;
    return;
  }

  grid.innerHTML = state.stacks
    .map((stk, sIdx) => {
      const filledCount = stk.slots.filter(Boolean).length;
      const isFull = filledCount === 4;
      const isNext = sIdx === 0;

      const slotsHtml = stk.slots
        .map((pid, slotIdx) => {
          const p = pid ? getPlayer(pid) : null;
          if (!p) {
            return `
              <div class="paddle-slot empty ${selectedBenchPlayerId ? 'highlight-target' : ''}"
                   data-stack-idx="${sIdx}" data-slot-idx="${slotIdx}">
                <span class="slot-team-tag">${slotLabels[slotIdx]}</span>
                <span>${state.autoFlow ? 'Waiting...' : '+ Open Slot'}</span>
              </div>
            `;
          }
          const isSelectedSlot =
            selectedStackSlot && selectedStackSlot.sIdx === sIdx && selectedStackSlot.slotIdx === slotIdx;
          return `
            <div class="paddle-slot filled ${isSelectedSlot ? 'selected-slot' : ''}"
                 title="Tap to swap or rest ${escapeHtml(p.name)}"
                 data-stack-idx="${sIdx}" data-slot-idx="${slotIdx}">
              <span class="slot-team-tag">${slotLabels[slotIdx]} &bull; ${p.games}g</span>
              <span class="slot-player-name">🏓 ${escapeHtml(p.name)}</span>
            </div>
          `;
        })
        .join('');

      let actionFooterHtml = '';
      if (isFull && freeCourts.length > 0) {
        actionFooterHtml = `<div style="display:flex; gap:6px; flex-wrap:wrap;">` +
          freeCourts
            .map(
              ({ court, idx }) =>
                `<button type="button" class="btn btn-volt btn-sm" style="flex:1;" data-send-stack="${sIdx}" data-target-court="${idx}">
                  ▶ Place on ${escapeHtml(court.name)}
                 </button>`
            )
            .join('') +
          `</div>`;
      } else {
        actionFooterHtml = `<div class="section-sub" style="font-size:0.8rem;">${
          isFull
            ? 'Ready — will take the next free court in 1 tap'
            : `Waiting for ${4 - filledCount} more player(s) from finishing court / check-in`
        }</div>`;
      }

      return `
        <div class="stack-pod ${isNext ? 'next-up' : ''}">
          <div class="stack-pod-header">
            <div style="display:flex; align-items:center; gap:6px; flex-wrap:wrap;">
              <strong>Stack #${sIdx + 1}</strong>
              ${isNext ? `<span class="badge-volt">Next Up</span>` : ''}
              ${stk.badge ? `<span class="badge-volt" style="color:#38bdf8; border-color:rgba(56,189,248,0.4);">${escapeHtml(stk.badge)}</span>` : ''}
            </div>
            ${
              !state.autoFlow && state.stacks.length > 1
                ? `<button type="button" class="btn btn-sm" style="padding:2px 8px; min-height:26px;" data-remove-stack="${sIdx}" title="Remove stack">✕</button>`
                : ''
            }
          </div>

          <div class="stack-slots">${slotsHtml}</div>

          ${actionFooterHtml}
        </div>
      `;
    })
    .join('');

  grid.querySelectorAll('.paddle-slot').forEach((slotEl) => {
    slotEl.addEventListener('click', () => {
      const sIdx = Number(slotEl.getAttribute('data-stack-idx'));
      const slotIdx = Number(slotEl.getAttribute('data-slot-idx'));
      const currentPid = state.stacks[sIdx].slots[slotIdx];

      if (!currentPid) {
        if (selectedBenchPlayerId) {
          state.stacks[sIdx].slots[slotIdx] = selectedBenchPlayerId;
          const p = getPlayer(selectedBenchPlayerId);
          selectedBenchPlayerId = null;
          showToast(`Placed ${p ? p.name : 'player'} into Stack #${sIdx + 1}!`);
          renderAll();
        } else if (selectedStackSlot) {
          // Move selected stacked player into this empty slot
          state.stacks[selectedStackSlot.sIdx].slots[selectedStackSlot.slotIdx] = null;
          state.stacks[sIdx].slots[slotIdx] = selectedStackSlot.pid;
          selectedStackSlot = null;
          renderAll();
        } else if (!state.autoFlow) {
          showToast('Tap a player on the Bench first, then tap this slot.');
        }
        return;
      }

      // Clicking a filled slot!
      if (selectedBenchPlayerId) {
        // Swap bench player with this slot!
        state.stacks[sIdx].slots[slotIdx] = selectedBenchPlayerId;
        selectedBenchPlayerId = null;
        showToast('Swapped bench player into stack!');
        renderAll();
        return;
      }

      if (selectedStackSlot) {
        if (selectedStackSlot.sIdx === sIdx && selectedStackSlot.slotIdx === slotIdx) {
          selectedStackSlot = null;
        } else {
          // Swap the two stacked players!
          const otherPid = state.stacks[sIdx].slots[slotIdx];
          state.stacks[sIdx].slots[slotIdx] = selectedStackSlot.pid;
          state.stacks[selectedStackSlot.sIdx].slots[selectedStackSlot.slotIdx] = otherPid;
          selectedStackSlot = null;
          showToast('🔄 Swapped players!');
        }
        renderAll();
        return;
      }

      selectedStackSlot = { sIdx, slotIdx, pid: currentPid };
      renderAll();
    });
  });

  grid.querySelectorAll('[data-send-stack]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const sIdx = Number(btn.getAttribute('data-send-stack'));
      const cIdx = Number(btn.getAttribute('data-target-court'));
      assignStackToCourt(sIdx, cIdx);
    });
  });

  grid.querySelectorAll('[data-remove-stack]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const sIdx = Number(btn.getAttribute('data-remove-stack'));
      state.stacks.splice(sIdx, 1);
      renderAll();
    });
  });
}

/* ---------- FINISH MATCH & SMART ROTATION ---------- */
function setWinnerChoice(side) {
  chosenWinnerSide = side;
  document.getElementById('pickWinnerABtn').classList.toggle('chosen', side === 'A');
  document.getElementById('pickWinnerBBtn').classList.toggle('chosen', side === 'B');
}

function openFinishModal(cIdx) {
  finishingCourtIndex = cIdx;
  const court = state.courts[cIdx];
  const pA1 = getPlayer(court.players[0]);
  const pA2 = getPlayer(court.players[1]);
  const pB1 = getPlayer(court.players[2]);
  const pB2 = getPlayer(court.players[3]);

  document.getElementById('finishModalTitle').textContent = `🏁 Finish ${court.name}`;
  document.getElementById('finishTeamALabel').textContent = `${pA1?.name || 'P1'} & ${pA2?.name || 'P2'}`;
  document.getElementById('finishTeamBLabel').textContent = `${pB1?.name || 'P3'} & ${pB2?.name || 'P4'}`;

  const sA = court.scoreA;
  const sB = court.scoreB;
  document.getElementById('finishScoreA').value = sA || sB ? sA : '';
  document.getElementById('finishScoreB').value = sA || sB ? sB : '';

  setWinnerChoice(sB > sA ? 'B' : 'A');
  document.getElementById('finishMatchModal').classList.add('open');
}

function pullNextNWaitingPlayers(n, excludeIds = new Set()) {
  const picked = [];
  // First pull from existing stacks in order
  for (const stk of state.stacks) {
    for (let i = 0; i < 4 && picked.length < n; i++) {
      const pid = stk.slots[i];
      if (pid && !excludeIds.has(pid)) {
        picked.push(pid);
        excludeIds.add(pid);
        stk.slots[i] = null;
      }
    }
  }
  // Then pull from any unstacked active bench players
  if (picked.length < n) {
    const onCourt = getCourtPlayerIds();
    const extras = state.players
      .filter((p) => p.status === 'active' && !onCourt.has(p.id) && !excludeIds.has(p.id))
      .sort((a, b) => (getEffectiveGames(a) - getEffectiveGames(b)) || ((a.waitingSince || 0) - (b.waitingSince || 0)));
    while (picked.length < n && extras.length > 0) {
      const p = extras.shift();
      picked.push(p.id);
      excludeIds.add(p.id);
    }
  }
  return picked;
}

function finishMatch(autoStartNextOnCourt = true) {
  if (finishingCourtIndex === null) return;
  const cIdx = finishingCourtIndex;
  const court = state.courts[cIdx];
  const rawA = document.getElementById('finishScoreA').value.trim();
  const rawB = document.getElementById('finishScoreB').value.trim();
  const hasScores = rawA !== '' && rawB !== '';
  const scoreA = hasScores ? Math.max(0, Number(rawA) || 0) : null;
  const scoreB = hasScores ? Math.max(0, Number(rawB) || 0) : null;

  let aWon = chosenWinnerSide === 'A';
  if (hasScores && scoreA !== scoreB) {
    aWon = scoreA > scoreB;
  }

  const teamAIds = [court.players[0], court.players[1]].filter(Boolean);
  const teamBIds = [court.players[2], court.players[3]].filter(Boolean);

  recordMatchPairings(teamAIds, teamBIds);

  teamAIds.forEach((pid) => {
    const p = getPlayer(pid);
    if (!p) return;
    p.games++;
    p.lastResult = aWon ? 'W' : 'L';
    p.waitingSince = nextWaitTick();
    if (aWon) p.wins++;
    else p.losses++;
  });

  teamBIds.forEach((pid) => {
    const p = getPlayer(pid);
    if (!p) return;
    p.games++;
    p.lastResult = !aWon ? 'W' : 'L';
    p.waitingSince = nextWaitTick();
    if (!aWon) p.wins++;
    else p.losses++;
  });

  const namesA = teamAIds.map((id) => getPlayer(id)?.name || '?').join(' & ');
  const namesB = teamBIds.map((id) => getPlayer(id)?.name || '?').join(' & ');

  state.history.unshift({
    id: Date.now(),
    court: court.name,
    teamA: namesA,
    teamB: namesB,
    winner: aWon ? namesA : namesB,
    scoreText: hasScores ? `${scoreA} - ${scoreB}` : (aWon ? 'Team A Won' : 'Team B Won'),
    time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
  });

  const winners = aWon ? teamAIds : teamBIds;
  const losers = aWon ? teamBIds : teamAIds;

  // Free the court first
  court.players = [null, null, null, null];
  court.scoreA = 0;
  court.scoreB = 0;
  court.startedAt = null;

  // Handle Winners Stay & Split (with max 2-game streak cap so everyone enjoys court time!)
  if (state.rotationMode === 'winners_split') {
    losers.forEach((pid) => {
      const p = getPlayer(pid);
      if (p) p.courtStreak = 0;
    });

    const eligibleWinners = winners.filter((pid) => {
      const p = getPlayer(pid);
      if (!p || p.status !== 'active') return false;
      if ((p.courtStreak || 1) >= 2) {
        p.courtStreak = 0; // Hit 2-game streak cap! Rotate off fairly
        return false;
      }
      return true;
    });

    const exclude = new Set(eligibleWinners);
    const needed = 4 - eligibleWinners.length;
    let challengers = pullNextNWaitingPlayers(needed, exclude);

    // If fewer than 4 total active players exist off other courts, recycle from losers/winners so court can still fill
    if (eligibleWinners.length + challengers.length < 4) {
      const fallback = [...winners, ...losers].filter((id) => !exclude.has(id) && getPlayer(id)?.status === 'active');
      while (eligibleWinners.length + challengers.length < 4 && fallback.length > 0) {
        challengers.push(fallback.shift());
      }
    }

    // Build the split pod: if 2 winners stay, split them onto Team A (slot 0) and Team B (slot 1)!
    let nextPodSlots = null;
    if (eligibleWinners.length + challengers.length === 4) {
      if (eligibleWinners.length === 2) {
        nextPodSlots = [eligibleWinners[0], eligibleWinners[1], challengers[0], challengers[1]];
      } else if (eligibleWinners.length === 1) {
        nextPodSlots = [eligibleWinners[0], challengers[0], challengers[1], challengers[2]];
      } else {
        nextPodSlots = arrangeQuartetSlots(challengers.map(getPlayer), 'social_mixer');
      }
    }

    // Rebuild remaining stacks cleanly
    const reservedSet = new Set(nextPodSlots || []);
    state.stacks.forEach((s) => {
      s.slots = s.slots.map((id) => (id && reservedSet.has(id) ? null : id));
    });
    // Remove partial empty holes by compacting via syncContinuousAutoStack
    if (nextPodSlots) {
      const frontPod = createEmptyStack(0, eligibleWinners.length > 0 ? 'Winners Split' : 'Streak Reset');
      frontPod.slots = nextPodSlots;
      state.stacks.unshift(frontPod);
    }

    syncContinuousAutoStack(false);

    if (autoStartNextOnCourt && getNextReadyStackIndex() !== -1) {
      assignStackToCourt(getNextReadyStackIndex(), cIdx);
      showToast(
        eligibleWinners.length > 0
          ? `🏆 Winners stayed & split on ${court.name}!`
          : `🔥 2-game streak reached — rotated fresh 4 onto ${court.name}!`
      );
    } else {
      showToast(`Game saved! ${court.name} is free — tap Place Stack #1 when ready.`);
    }
  } else {
    // All 4-off modes (Social Mixer, Winners Ladder, Balanced Teams, Up & Down River)
    [...winners, ...losers].forEach((pid) => {
      const p = getPlayer(pid);
      if (p) p.courtStreak = 0;
    });

    // Refill stacks immediately so returning players + any waiting bench/late-arrival players form complete 4-player pods!
    syncContinuousAutoStack(false);

    if (autoStartNextOnCourt) {
      const nextIdx = getNextReadyStackIndex();
      if (nextIdx !== -1) {
        assignStackToCourt(nextIdx, cIdx);
        showToast(`▶ Saved & rotated next stack onto ${court.name}!`);
      } else {
        showToast('Game saved! Waiting for 4 active players.');
      }
    } else {
      showToast(`Saved! ${court.name} is free — tap Place Stack #1 on whichever court you want.`);
    }
  }

  document.getElementById('finishMatchModal').classList.remove('open');
  finishingCourtIndex = null;
  renderAll();
}

/* ---------- STANDINGS & ATTENDANCE ---------- */
function getSortedStandings() {
  const statusOrder = { active: 0, resting: 1, expected: 2 };
  return [...state.players].sort((a, b) => {
    const pctA = a.games ? a.wins / a.games : 0;
    const pctB = b.games ? b.wins / b.games : 0;
    return (
      (b.wins - a.wins) ||
      (pctB - pctA) ||
      (b.games - a.games) ||
      (statusOrder[a.status] - statusOrder[b.status]) ||
      a.name.localeCompare(b.name)
    );
  });
}

function getStatusBadgeLabel(status) {
  if (status === 'active') return '🟢 Checked In';
  if (status === 'resting') return '☕ Resting';
  return '⏳ Not Here';
}

function cyclePlayerStatus(status) {
  if (status === 'expected') return 'active';
  if (status === 'active') return 'resting';
  return 'expected';
}

function renderStandings() {
  const tbody = document.getElementById('leaderboardBody');
  const sorted = getSortedStandings();

  if (sorted.length === 0) {
    tbody.innerHTML = `<tr><td colspan="6" class="section-sub" style="text-align:center; padding:22px;">No players imported or checked in yet.</td></tr>`;
  } else {
    tbody.innerHTML = sorted
      .map((p, idx) => {
        const winPct = p.games ? Math.round((p.wins / p.games) * 100) : 0;
        const rankClass = p.games > 0 ? (idx === 0 ? 'rank-1' : idx === 1 ? 'rank-2' : idx === 2 ? 'rank-3' : '') : '';
        return `
          <tr>
            <td><span class="rank-medal ${rankClass}">${idx + 1}</span></td>
            <td><strong>${escapeHtml(p.name)}</strong></td>
            <td><strong>${p.wins}</strong> - ${p.losses}</td>
            <td>${winPct}%</td>
            <td>${p.games}</td>
            <td>
              <button type="button" class="btn btn-sm" data-cycle-status="${p.id}" style="min-height:30px; padding:4px 9px;">
                ${getStatusBadgeLabel(p.status)}
              </button>
              <button type="button" class="btn btn-sm" data-delete-player="${p.id}" style="min-height:30px; padding:4px 9px;" title="Remove player">✕</button>
            </td>
          </tr>
        `;
      })
      .join('');
  }

  tbody.querySelectorAll('[data-cycle-status]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const pid = btn.getAttribute('data-cycle-status');
      if (getCourtPlayerIds().has(pid)) {
        showToast('Finish or cancel the active court match before changing this player’s attendance.');
        return;
      }
      const p = getPlayer(pid);
      if (!p) return;
      p.status = cyclePlayerStatus(p.status);
      if (p.status === 'active') {
        assignArrivalFairness(p);
      }
      showToast(`${p.name}: ${getStatusBadgeLabel(p.status)}`);
      renderAll();
    });
  });

  tbody.querySelectorAll('[data-delete-player]').forEach((btn) => {
    btn.addEventListener('click', () => {
      removePlayerCompletely(btn.getAttribute('data-delete-player'));
    });
  });

  const histEl = document.getElementById('matchHistoryList');
  if (state.history.length === 0) {
    histEl.innerHTML = `<div class="section-sub">Finished games will show up here.</div>`;
  } else {
    histEl.innerHTML = state.history
      .map(
        (m) => `
        <div style="background:var(--bg-elevated); padding:10px 12px; border-radius:10px; border:1px solid var(--border); display:flex; justify-content:space-between; align-items:center; gap:8px;">
          <div style="font-size:0.86rem;">
            <div><strong>${escapeHtml(m.teamA)}</strong> vs <strong>${escapeHtml(m.teamB)}</strong></div>
            <div class="section-sub" style="font-size:0.76rem;">Winner: ${escapeHtml(m.winner)} &bull; ${escapeHtml(m.court)} (${m.time})</div>
          </div>
          <span class="badge-volt">${escapeHtml(m.scoreText)}</span>
        </div>
      `
      )
      .join('');
  }
}

/* ---------- ADD PLAYERS & RECLUB IMPORTER ENGINE ---------- */
function addPlayersBulk(names, initialStatus = 'active') {
  let added = 0;
  let updated = 0;

  // Snapshot floor BEFORE adding batch so a batch of newcomers share the same floor
  const existingActive = state.players.filter((p) => p.status === 'active');
  const floorGames =
    existingActive.length > 0 ? Math.min(...existingActive.map((p) => getEffectiveGames(p))) : 0;

  names.forEach((rawName) => {
    const name = rawName.trim();
    if (!name) return;
    const existing = state.players.find((p) => p.name.toLowerCase() === name.toLowerCase());
    if (!existing) {
      const p = {
        id: `p_${Date.now()}_${Math.random().toString(36).slice(2, 6)}_${added}`,
        name,
        wins: 0,
        losses: 0,
        games: 0,
        status: initialStatus,
        fairnessOffset: initialStatus === 'active' && floorGames >= 1 ? Math.max(0, floorGames - 0.5) : 0,
        waitingSince: nextWaitTick(),
        courtStreak: 0,
        lastResult: null
      };
      state.players.push(p);
      added++;
    } else if (initialStatus === 'active' && existing.status === 'expected') {
      existing.status = 'active';
      existing.fairnessOffset = floorGames >= 1 && existing.games === 0 ? Math.max(0, floorGames - 0.5) : 0;
      existing.waitingSince = nextWaitTick();
      updated++;
    }
  });

  renderAll();
  return { added, updated };
}

/* Smart Reclub / Messenger / OCR Text Line Cleaner */
const RECLUB_IGNORE_EXACT = new Set([
  'confirmed', 'waitlist', 'waiting list', 'participants', 'going', 'interested',
  'not going', 'maybe', 'host', 'hosts', 'admin', 'organizer', 'co-host', 'paid',
  'unpaid', 'pending', 'payment', 'gcash', 'cash', 'reclub', 'open play', 'pickleball',
  'chat', 'share', 'details', 'activity', 'meet', 'players', 'spots', 'full',
  'join', 'leave', 'cancel', 'request', 'requested', 'approved', 'dupr', 'nr',
  'beginner', 'intermediate', 'advanced', 'all levels', 'court', 'courts'
]);

function parseReclubRawText(rawText, includeWaitlist = false) {
  const lines = rawText.split(/\r?\n/);
  const extracted = [];
  const seen = new Set();

  for (let line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;

    if (!includeWaitlist && /^(waitlist|waiting\s+list)\b/i.test(trimmed)) {
      break;
    }

    if (/^(confirmed|going|participants|attending|roster|players|open\s*play)\b.*[:\)]?$/i.test(trimmed)) {
      continue;
    }

    if (/^@\S+$/.test(trimmed) || /^https?:\/\//i.test(trimmed)) continue;
    if (/^\d{1,2}:\d{2}\s*(am|pm)?$/i.test(trimmed)) continue;
    if (/\b(5g|4g|lte|wifi|volte|\d{1,3}%)\b/i.test(trimmed) && trimmed.length < 22) continue;

    let clean = trimmed
      .replace(/^[\d#]+[\.\)\-:\s]+/, '')
      .replace(/^[\-\*\•\+\[\]✓✔✅☑️🟢🔵⏳]+\s*/, '')
      .replace(/\((paid|unpaid|gcash|cash|host|admin|confirmed|dupr[^)]*|\+?\d+\.\d+)\)/gi, '')
      .replace(/\b(dupr|rating|skill)\s*[:\-]?\s*\d+(\.\d+)?\b/gi, '')
      .replace(/\s+[\-–—•|]\s+(paid|unpaid|gcash|cash|host|admin|\d+\.\d+)\b.*$/gi, '')
      .replace(/@[a-z0-9_.-]+/gi, '')
      .replace(/[✅✔✓☑️💰🔥⚡🏓]/g, '')
      .replace(/\b\d\.\d{1,2}\b/g, '')
      .replace(/\s{2,}/g, ' ')
      .trim();

    clean = clean.replace(/^[\-–—:;,.]+|[\-–—:;,.]+$/g, '').trim();

    if (clean.length < 2 || clean.length > 34) continue;
    if (!/[a-zA-Z]/.test(clean)) continue;
    if (RECLUB_IGNORE_EXACT.has(clean.toLowerCase())) continue;
    if (/^\d+\s*\/\s*\d+$/.test(clean)) continue;
    if (/^(php|₱|\$)\s*\d+/i.test(clean)) continue;
    if (/^(mon|tue|wed|thu|fri|sat|sun|jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)\b.*\d{1,4}/i.test(clean)) continue;

    const key = clean.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      extracted.push(clean);
    }
  }

  return extracted;
}

function compressImageFile(file, maxWidth = 1150) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Failed to read image'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('Invalid image file'));
      img.onload = () => {
        const scale = img.width > maxWidth ? maxWidth / img.width : 1;
        const canvas = document.createElement('canvas');
        canvas.width = Math.round(img.width * scale);
        canvas.height = Math.round(img.height * scale);
        const ctx = canvas.getContext('2d');
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        const dataUrl = canvas.toDataURL('image/jpeg', 0.84);
        const base64 = dataUrl.split(',')[1];
        resolve({ mimeType: 'image/jpeg', base64, dataUrl });
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
}

let tesseractLoadPromise = null;
function loadTesseractScript() {
  if (window.Tesseract) return Promise.resolve(window.Tesseract);
  if (tesseractLoadPromise) return tesseractLoadPromise;
  tesseractLoadPromise = new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = 'https://cdn.jsdelivr.net/npm/tesseract.js@5/dist/tesseract.min.js';
    script.onload = () => resolve(window.Tesseract);
    script.onerror = () => reject(new Error('Could not load offline OCR engine'));
    document.head.appendChild(script);
  });
  return tesseractLoadPromise;
}

async function runLocalOcrFallback(compressedImages, includeWaitlist, setStatus) {
  setStatus('🔍 Running on-device OCR scan on screenshot(s)...');
  const Tesseract = await loadTesseractScript();
  const combinedLines = [];
  for (let i = 0; i < compressedImages.length; i++) {
    setStatus(`🔍 Scanning screenshot ${i + 1} of ${compressedImages.length}...`);
    const result = await Tesseract.recognize(compressedImages[i].dataUrl, 'eng');
    if (result?.data?.text) {
      combinedLines.push(result.data.text);
    }
  }
  return parseReclubRawText(combinedLines.join('\n'), includeWaitlist);
}

async function handleScreenshotFiles(fileList) {
  const files = Array.from(fileList || []).filter((f) => f.type.startsWith('image/'));
  if (files.length === 0) return;

  const statusEl = document.getElementById('importStatusMsg');
  const setStatus = (msg, isErr = false) => {
    statusEl.style.display = msg ? 'block' : 'none';
    statusEl.style.color = isErr ? '#fca5a5' : 'var(--volt)';
    statusEl.textContent = msg;
  };

  try {
    setStatus(`📷 Preparing ${files.length} screenshot${files.length > 1 ? 's' : ''}...`);
    const compressed = await Promise.all(files.slice(0, 6).map((f) => compressImageFile(f)));
    const includeWaitlist = document.getElementById('includeWaitlistCheck').checked;

    setStatus('✨ Extracting Reclub player names...');
    let names = null;

    try {
      const res = await fetch('https://pickle-stack-api.uziah-eslit.workers.dev/api/parse-reclub', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          images: compressed.map((c) => ({ mimeType: c.mimeType, base64: c.base64 })),
          includeWaitlist
        })
      });
      if (res.ok) {
        const data = await res.json();
        if (Array.isArray(data.names) && data.names.length > 0) {
          names = data.names;
        }
      }
    } catch {
      // Fallback to local Tesseract OCR below
    }

    if (!names) {
      names = await runLocalOcrFallback(compressed, includeWaitlist, setStatus);
    }

    if (!names || names.length === 0) {
      setStatus('Could not detect player names in that image. Try cropping to the Confirmed list or use Paste List!', true);
      return;
    }

    setStatus(`✅ Found ${names.length} player${names.length > 1 ? 's' : ''}! Review below:`);
    setImportPreviewNames(names);
  } catch (err) {
    setStatus(`Error reading screenshot: ${err.message || err}`, true);
  }
}

function setImportPreviewNames(names) {
  previewCandidates = names.map((name) => ({ name, included: true }));
  renderImportPreview();
}

function renderImportPreview() {
  const box = document.getElementById('importPreviewBox');
  const chipsEl = document.getElementById('importPreviewChips');
  const countEl = document.getElementById('previewSelectedCount');
  const confirmBtn = document.getElementById('confirmImportPlayersBtn');

  if (previewCandidates.length === 0) {
    box.style.display = 'none';
    return;
  }

  box.style.display = 'block';
  const activeCount = previewCandidates.filter((c) => c.included).length;
  countEl.textContent = String(activeCount);
  confirmBtn.disabled = activeCount === 0;
  confirmBtn.textContent =
    importArrivalStatus === 'expected'
      ? `Import ${activeCount} Player${activeCount === 1 ? '' : 's'} (Check In on Arrival)`
      : `Import & Auto-Stack ${activeCount} Player${activeCount === 1 ? '' : 's'} Now`;

  chipsEl.innerHTML = previewCandidates
    .map(
      (c, idx) => `
      <button type="button" class="preview-chip ${c.included ? '' : 'excluded'}" data-preview-idx="${idx}">
        <span>${c.included ? '✓' : '✕'}</span>
        <span>${escapeHtml(c.name)}</span>
      </button>
    `
    )
    .join('');

  chipsEl.querySelectorAll('[data-preview-idx]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const idx = Number(btn.getAttribute('data-preview-idx'));
      previewCandidates[idx].included = !previewCandidates[idx].included;
      renderImportPreview();
    });
  });
}

function setArrivalModeChoice(mode) {
  importArrivalStatus = mode;
  document.getElementById('choiceExpectedBtn').classList.toggle('chosen', mode === 'expected');
  document.getElementById('choicePresentBtn').classList.toggle('chosen', mode === 'active');
  renderImportPreview();
}

/* ---------- COURT TOOLS ---------- */
function playCourtHorn() {
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    const ctx = new AudioCtx();
    const now = ctx.currentTime;
    [440, 554.37].forEach((freq) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(freq, now);
      gain.gain.setValueAtTime(0.18, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.85);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.85);
    });
  } catch {
    // Ignore if audio blocked
  }
}

function updateRoundTimerDisplay() {
  const m = String(Math.floor(roundSecondsLeft / 60)).padStart(2, '0');
  const s = String(roundSecondsLeft % 60).padStart(2, '0');
  document.getElementById('roundTimerDisplay').textContent = `${m}:${s}`;
}

function switchTab(tabId) {
  document.querySelectorAll('.tab-panel').forEach((p) => p.classList.toggle('active', p.id === tabId));
  document.querySelectorAll('.nav-btn').forEach((b) => b.classList.toggle('active', b.getAttribute('data-tab') === tabId));
}

function removePlayerCompletely(pid) {
  if (!pid) return;
  const p = getPlayer(pid);
  const name = p ? p.name : 'Player';
  state.courts.forEach((c) => {
    if (c.players.includes(pid)) {
      c.players = [null, null, null, null];
      c.scoreA = 0;
      c.scoreB = 0;
      c.startedAt = null;
    }
  });
  state.stacks.forEach((s) => {
    s.slots = s.slots.map((id) => (id === pid ? null : id));
  });
  state.players = state.players.filter((x) => x.id !== pid);
  if (selectedBenchPlayerId === pid) selectedBenchPlayerId = null;
  if (selectedStackSlot && selectedStackSlot.pid === pid) selectedStackSlot = null;
  showToast(`🗑️ Removed ${name}.`);
  renderAll();
}

function wipeAllPlayersAndReset() {
  const count = state.courtCount;
  const mode = state.rotationMode;
  const autoFlow = state.autoFlow;
  state = getCleanDefaultState();
  state.courtCount = count;
  state.rotationMode = mode;
  state.autoFlow = autoFlow;
  while (state.courts.length < count) {
    state.courts.push(createEmptyCourt(state.courts.length + 1));
  }
  selectedBenchPlayerId = null;
  selectedStackSlot = null;
  document.getElementById('resetConfirmModal').classList.remove('open');
  showToast('🗑️ Reset complete — all players, stacks, and courts removed!');
  renderAll();
}

function resetScoresKeepPlayers() {
  state.courts.forEach((c) => {
    c.players = [null, null, null, null];
    c.scoreA = 0;
    c.scoreB = 0;
    c.startedAt = null;
  });
  state.stacks = [];
  state.history = [];
  state.partnerCounts = {};
  state.opponentCounts = {};
  state.players.forEach((p) => {
    p.wins = 0;
    p.losses = 0;
    p.games = 0;
    p.fairnessOffset = 0;
    p.courtStreak = 0;
    p.lastResult = null;
    p.waitingSince = nextWaitTick();
  });
  selectedBenchPlayerId = null;
  selectedStackSlot = null;
  document.getElementById('resetConfirmModal').classList.remove('open');
  showToast('↺ Courts and scores reset (players kept)!');
  renderAll();
}

function openResetModal() {
  if (state.players.length === 0 && state.history.length === 0) {
    wipeAllPlayersAndReset();
    return;
  }
  document.getElementById('resetConfirmModal').classList.add('open');
}

function openReclubModal() {
  document.getElementById('reclubImportModal').classList.add('open');
}

function closeReclubModal() {
  document.getElementById('reclubImportModal').classList.remove('open');
}

document.addEventListener('DOMContentLoaded', () => {
  document.querySelectorAll('.nav-btn').forEach((btn) => {
    btn.addEventListener('click', () => switchTab(btn.getAttribute('data-tab')));
  });

  document.getElementById('courtCountSelect').addEventListener('change', (e) => {
    const target = Number(e.target.value);
    while (state.courts.length < target) {
      state.courts.push(createEmptyCourt(state.courts.length + 1));
    }
    while (state.courts.length > target) {
      const removed = state.courts.pop();
      removed?.players.forEach((pid) => {
        const p = pid ? getPlayer(pid) : null;
        if (p) p.courtStreak = 0;
      });
    }
    state.courtCount = target;
    renderAll();
  });

  document.getElementById('rotationModeSelect').addEventListener('change', (e) => {
    state.rotationMode = e.target.value;
    syncContinuousAutoStack(true);
    showToast('Updated stacking mode & rebuilt upcoming pods!');
    renderAll();
  });

  document.getElementById('toggleAutoFlowBtn').addEventListener('click', () => {
    state.autoFlow = !state.autoFlow;
    showToast(
      state.autoFlow
        ? '🔄 Continuous Auto-Stack ON — stacks will refill automatically!'
        : '✋ Manual Self-Stack Mode — tap players to place paddles manually.'
    );
    renderAll();
  });

  document.getElementById('manualRestackBtn').addEventListener('click', () => {
    const bench = getBenchPlayers();
    if (bench.length === 0) {
      showToast('No unstacked players on the bench!');
      return;
    }
    bench.sort((a, b) => getEffectiveGames(a) - getEffectiveGames(b)).forEach((p) => quickStackPlayer(p.id));
    renderAll();
  });

  document.getElementById('reshuffleQueueBtn').addEventListener('click', () => {
    syncContinuousAutoStack(true);
    showToast('🎲 Reshuffled upcoming stacks with fresh partnerships!');
    renderAll();
  });

  // Walk-In Fast Check-In
  document.getElementById('fastCheckInForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const inp = document.getElementById('fastCheckInInput');
    const names = inp.value
      .split(/[,\n]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    if (names.length === 0) return;
    const { added, updated } = addPlayersBulk(names, 'active');
    inp.value = '';
    if (added + updated > 0) {
      showToast(
        state.autoFlow
          ? `✅ Checked in & auto-stacked ${added + updated} player${added + updated > 1 ? 's' : ''}!`
          : `✅ Checked in ${added + updated} player${added + updated > 1 ? 's' : ''}!`
      );
    } else {
      showToast('Already checked in!');
    }
  });

  // Check In Everyone button in Expected tray
  document.getElementById('checkInAllBtn').addEventListener('click', () => {
    const exp = getExpectedPlayers();
    const existingActive = state.players.filter((p) => p.status === 'active');
    const floorGames =
      existingActive.length > 0 ? Math.min(...existingActive.map((p) => getEffectiveGames(p))) : 0;

    exp.forEach((p) => {
      p.status = 'active';
      p.fairnessOffset = floorGames >= 1 && p.games === 0 ? Math.max(0, floorGames - 0.5) : 0;
      p.waitingSince = nextWaitTick();
    });
    showToast(`✅ Checked in all ${exp.length} players & filled stacks!`);
    renderAll();
  });

  // Selected Bench Player actions
  document.getElementById('quickStackSelectedBtn').addEventListener('click', () => {
    if (!selectedBenchPlayerId) return;
    quickStackPlayer(selectedBenchPlayerId);
    selectedBenchPlayerId = null;
    renderAll();
  });

  document.getElementById('restSelectedBenchBtn').addEventListener('click', () => {
    if (!selectedBenchPlayerId) return;
    const p = getPlayer(selectedBenchPlayerId);
    if (p) {
      p.status = 'resting';
      showToast(`☕ ${p.name} is on a rest break.`);
    }
    selectedBenchPlayerId = null;
    renderAll();
  });

  document.getElementById('markNotHereSelectedBtn').addEventListener('click', () => {
    if (!selectedBenchPlayerId) return;
    const p = getPlayer(selectedBenchPlayerId);
    if (p) {
      p.status = 'expected';
      showToast(`⏳ Moved ${p.name} back to Expected.`);
    }
    selectedBenchPlayerId = null;
    renderAll();
  });

  document.getElementById('deleteSelectedBenchBtn').addEventListener('click', () => {
    if (!selectedBenchPlayerId) return;
    removePlayerCompletely(selectedBenchPlayerId);
  });

  document.getElementById('cancelSelectBtn').addEventListener('click', () => {
    selectedBenchPlayerId = null;
    renderAll();
  });

  // Selected Stacked Player Banner actions
  document.getElementById('slotRestBtn').addEventListener('click', () => {
    if (!selectedStackSlot) return;
    const p = getPlayer(selectedStackSlot.pid);
    if (p) {
      p.status = 'resting';
      showToast(`☕ ${p.name} moved to Rest Break — stack auto-updated!`);
    }
    selectedStackSlot = null;
    renderAll();
  });

  document.getElementById('slotNotHereBtn').addEventListener('click', () => {
    if (!selectedStackSlot) return;
    const p = getPlayer(selectedStackSlot.pid);
    if (p) {
      p.status = 'expected';
      showToast(`⏳ ${p.name} moved back to Expected — stack auto-updated!`);
    }
    selectedStackSlot = null;
    renderAll();
  });

  document.getElementById('slotUnstackBtn').addEventListener('click', () => {
    if (!selectedStackSlot) return;
    state.stacks[selectedStackSlot.sIdx].slots[selectedStackSlot.slotIdx] = null;
    selectedStackSlot = null;
    renderAll();
  });

  document.getElementById('slotDeletePlayerBtn').addEventListener('click', () => {
    if (!selectedStackSlot) return;
    removePlayerCompletely(selectedStackSlot.pid);
  });

  document.getElementById('slotCancelBtn').addEventListener('click', () => {
    selectedStackSlot = null;
    renderAll();
  });

  document.getElementById('addPodBtn').addEventListener('click', () => {
    state.stacks.push(createEmptyStack(state.stacks.length + 1));
    renderAll();
  });

  document.getElementById('newSessionBtn').addEventListener('click', openResetModal);
  document.getElementById('confirmWipeAllPlayersBtn').addEventListener('click', wipeAllPlayersAndReset);
  document.getElementById('confirmResetScoresOnlyBtn').addEventListener('click', resetScoresKeepPlayers);
  document.getElementById('cancelResetModalBtn').addEventListener('click', () => {
    document.getElementById('resetConfirmModal').classList.remove('open');
  });

  /* ---------- RECLUB IMPORT MODAL EVENTS ---------- */
  document.getElementById('openReclubImportBtn').addEventListener('click', openReclubModal);
  document.getElementById('openReclubFromStandingsBtn').addEventListener('click', openReclubModal);
  document.getElementById('closeReclubModalTopBtn').addEventListener('click', closeReclubModal);

  document.querySelectorAll('.import-tab-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const mode = btn.getAttribute('data-import-mode');
      document.querySelectorAll('.import-tab-btn').forEach((b) => b.classList.toggle('active', b === btn));
      document.querySelectorAll('.import-mode-pane').forEach((p) => p.classList.toggle('active', p.id === `import-pane-${mode}`));
    });
  });

  const fileInput = document.getElementById('reclubScreenshotInput');
  const dropzone = document.getElementById('screenshotDropzone');

  dropzone.addEventListener('click', () => fileInput.click());
  fileInput.addEventListener('change', (e) => {
    handleScreenshotFiles(e.target.files);
    fileInput.value = '';
  });

  dropzone.addEventListener('dragover', (e) => {
    e.preventDefault();
    dropzone.style.borderColor = 'var(--volt)';
  });
  dropzone.addEventListener('dragleave', () => {
    dropzone.style.borderColor = '';
  });
  dropzone.addEventListener('drop', (e) => {
    e.preventDefault();
    dropzone.style.borderColor = '';
    handleScreenshotFiles(e.dataTransfer.files);
  });

  window.addEventListener('paste', (e) => {
    const modalOpen = document.getElementById('reclubImportModal').classList.contains('open');
    if (!modalOpen) return;
    const items = Array.from(e.clipboardData?.items || []);
    const imgFiles = items
      .filter((it) => it.type.startsWith('image/'))
      .map((it) => it.getAsFile())
      .filter(Boolean);
    if (imgFiles.length > 0) {
      e.preventDefault();
      handleScreenshotFiles(imgFiles);
    }
  });

  document.getElementById('extractTextBtn').addEventListener('click', () => {
    const raw = document.getElementById('reclubPasteTextarea').value;
    const includeWaitlist = document.getElementById('includeWaitlistCheck').checked;
    const names = parseReclubRawText(raw, includeWaitlist);
    const statusEl = document.getElementById('importStatusMsg');
    statusEl.style.display = 'block';
    if (names.length === 0) {
      statusEl.style.color = '#fca5a5';
      statusEl.textContent = 'No player names detected — paste your list with one player per line.';
      return;
    }
    statusEl.style.color = 'var(--volt)';
    statusEl.textContent = `✅ Extracted ${names.length} player${names.length > 1 ? 's' : ''}!`;
    setImportPreviewNames(names);
  });

  document.getElementById('fetchReclubUrlBtn').addEventListener('click', async () => {
    const urlVal = document.getElementById('reclubUrlInput').value.trim();
    const statusEl = document.getElementById('importStatusMsg');
    if (!urlVal) return;
    statusEl.style.display = 'block';
    statusEl.style.color = 'var(--volt)';
    statusEl.textContent = '🔍 Checking Reclub meet link...';

    try {
      const res = await fetch('https://pickle-stack-api.uziah-eslit.workers.dev/api/parse-reclub', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          reclubUrl: urlVal,
          includeWaitlist: document.getElementById('includeWaitlistCheck').checked
        })
      });
      const data = await res.json();
      if (!res.ok || !Array.isArray(data.names) || data.names.length === 0) {
        statusEl.style.color = '#fca5a5';
        statusEl.textContent =
          data.error || 'Reclub requires login to view this roster — take a quick screenshot and use the Screenshot tab!';
        return;
      }
      statusEl.style.color = 'var(--volt)';
      statusEl.textContent = `✅ Pulled ${data.names.length} players from Reclub link!`;
      setImportPreviewNames(data.names);
    } catch {
      statusEl.style.color = '#fca5a5';
      statusEl.textContent = 'Link fetch requires an internet connection — use Screenshot or Paste List while offline.';
    }
  });

  document.getElementById('manualAddPreviewBtn').addEventListener('click', () => {
    const inp = document.getElementById('manualAddPreviewInput');
    const val = inp.value.trim();
    if (!val) return;
    previewCandidates.push({ name: val, included: true });
    inp.value = '';
    renderImportPreview();
  });

  document.getElementById('choiceExpectedBtn').addEventListener('click', () => setArrivalModeChoice('expected'));
  document.getElementById('choicePresentBtn').addEventListener('click', () => setArrivalModeChoice('active'));

  document.getElementById('confirmImportPlayersBtn').addEventListener('click', () => {
    const chosenNames = previewCandidates.filter((c) => c.included).map((c) => c.name);
    if (chosenNames.length === 0) return;
    const { added, updated } = addPlayersBulk(chosenNames, importArrivalStatus);
    previewCandidates = [];
    document.getElementById('importPreviewBox').style.display = 'none';
    document.getElementById('importStatusMsg').style.display = 'none';
    document.getElementById('reclubPasteTextarea').value = '';
    closeReclubModal();

    if (importArrivalStatus === 'expected') {
      showToast(`📥 Imported ${added} player(s) to Expected list — tap names as they arrive!`);
    } else {
      showToast(`✅ Checked in & auto-stacked ${added + updated} player(s)!`);
    }
    switchTab('tab-play');
  });

  /* ---------- FINISH MATCH MODAL ---------- */
  document.getElementById('pickWinnerABtn').addEventListener('click', () => setWinnerChoice('A'));
  document.getElementById('pickWinnerBBtn').addEventListener('click', () => setWinnerChoice('B'));
  document.getElementById('finishScoreA').addEventListener('input', () => {
    const a = Number(document.getElementById('finishScoreA').value) || 0;
    const b = Number(document.getElementById('finishScoreB').value) || 0;
    if (a !== b) setWinnerChoice(a > b ? 'A' : 'B');
  });
  document.getElementById('finishScoreB').addEventListener('input', () => {
    const a = Number(document.getElementById('finishScoreA').value) || 0;
    const b = Number(document.getElementById('finishScoreB').value) || 0;
    if (a !== b) setWinnerChoice(a > b ? 'A' : 'B');
  });
  document.getElementById('cancelFinishModalBtn').addEventListener('click', () => {
    document.getElementById('finishMatchModal').classList.remove('open');
  });
  // Option 1: Save & leave court free so host can 1-tap place Stack #1 on whichever court is ready
  document.getElementById('saveAndFreeCourtBtn').addEventListener('click', () => finishMatch(false));
  // Option 2: Save & immediately place next stack onto that same court
  document.getElementById('confirmFinishMatchBtn').addEventListener('click', () => finishMatch(true));

  /* ---------- STANDINGS & TOOLS ---------- */
  document.getElementById('clearAllDataBtn').addEventListener('click', openResetModal);

  document.getElementById('copyRecapBtn').addEventListener('click', async () => {
    const sorted = getSortedStandings().filter((p) => p.games > 0 || p.status === 'active');
    if (sorted.length === 0) {
      showToast('No standings to copy yet.');
      return;
    }
    const lines = [
      `🏓 PickleStack Open Play Results (${state.history.length} games)`,
      ...sorted.map((p, i) => `${i + 1}. ${p.name} — ${p.wins}W-${p.losses}L (${p.games}g)`)
    ];
    try {
      await navigator.clipboard.writeText(lines.join('\n'));
      showToast('Copied standings to clipboard!');
    } catch {
      showToast(lines[0]);
    }
  });

  document.getElementById('roundTimerStartBtn').addEventListener('click', (e) => {
    if (roundTimerInterval) {
      clearInterval(roundTimerInterval);
      roundTimerInterval = null;
      e.target.textContent = 'Resume';
    } else {
      e.target.textContent = 'Pause';
      roundTimerInterval = setInterval(() => {
        if (roundSecondsLeft > 0) {
          roundSecondsLeft--;
          updateRoundTimerDisplay();
          if (roundSecondsLeft === 0) {
            playCourtHorn();
            showToast('⏰ 12-minute round is up!');
            clearInterval(roundTimerInterval);
            roundTimerInterval = null;
            e.target.textContent = 'Start';
          }
        }
      }, 1000);
    }
  });

  document.getElementById('roundTimerResetBtn').addEventListener('click', () => {
    clearInterval(roundTimerInterval);
    roundTimerInterval = null;
    roundSecondsLeft = 12 * 60;
    updateRoundTimerDisplay();
    document.getElementById('roundTimerStartBtn').textContent = 'Start';
  });

  document.getElementById('roundTimerHornBtn').addEventListener('click', () => {
    playCourtHorn();
    showToast('📯 Horn sounded!');
  });

  document.getElementById('serveTossBtn').addEventListener('click', () => {
    const num = Math.random() < 0.5 ? 1 : 2;
    document.getElementById('serveTossResult').innerHTML = `Result: <strong>#${num}</strong> serves first!`;
  });

  setInterval(() => {
    state.courts.forEach((c, idx) => {
      if (c.startedAt && c.players.filter(Boolean).length === 4) {
        const el = document.querySelector(`[data-court-timer="${idx}"]`);
        if (el) el.textContent = '⏱ ' + formatElapsed(c.startedAt);
      }
    });
  }, 1000);

  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  }

  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferredInstallPrompt = e;
    document.getElementById('installPwaBtn').style.display = 'inline-flex';
  });

  document.getElementById('installPwaBtn').addEventListener('click', async () => {
    if (!deferredInstallPrompt) return;
    deferredInstallPrompt.prompt();
    await deferredInstallPrompt.userChoice;
    deferredInstallPrompt = null;
    document.getElementById('installPwaBtn').style.display = 'none';
  });

  renderAll();
});
