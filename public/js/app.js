// DOM Elements
const screenLobby = document.getElementById('lobby-screen');
const screenGame = document.getElementById('game-screen');
const playersList = document.getElementById('players-list');
const chatMsgs = document.getElementById('chat-messages');
const chatForm = document.getElementById('chat-form');
const chatInput = document.getElementById('chat-input');

const btnJoin = document.getElementById('btn-join');
const btnReady = document.getElementById('btn-ready');
const btnStart = document.getElementById('btn-start');

const inputUser = document.getElementById('username');
const teamGrid = document.getElementById('team-grid');
const controlsPanel = document.getElementById('player-controls');
const hostSettings = document.getElementById('host-settings');

const setTrack = document.getElementById('setting-track');
const setLaps = document.getElementById('setting-laps');
const setQuali = document.getElementById('setting-quali');
const setCollisions = document.getElementById('setting-collisions');
const setAi = document.getElementById('setting-ai');
const setAiLevel = document.getElementById('setting-ai-level');
const setAiCount = document.getElementById('setting-ai-count');
const setGhost = document.getElementById('setting-ghost');
const setFormation = document.getElementById('setting-formation');
const setTyres = document.getElementById('setting-tyres');
const setPenalties = document.getElementById('setting-penalties');
const setDamage = document.getElementById('setting-damage');
const setTime = document.getElementById('setting-time');
const MAX_RACERS = 22; // src/lobby.js: grid slots per track
const graphicsSelect = document.getElementById('graphics-select');
try { graphicsSelect.value = localStorage.getItem('lanrace.quality') || 'auto'; } catch (e) { /* storage blocked: Auto */ }
if (!graphicsSelect.value) graphicsSelect.value = 'auto';
graphicsSelect.addEventListener('change', () => {
    (window.lanraceMem ||= {})['lanrace.quality'] = graphicsSelect.value; // applies even when storage is blocked
    try { localStorage.setItem('lanrace.quality', graphicsSelect.value); } catch (e) { /* not remembered */ }
    document.getElementById('graphics-note').textContent = graphicsSelect.value === 'high' || window.lanraceQuality?.level === 'high'
        ? ' Applies next race (anti-aliasing after a page reload)' : ' Applies next race';
});
const lineSelect = document.getElementById('line-select');
try { lineSelect.value = localStorage.getItem('lanrace.line') || 'corners'; } catch (e) { /* storage blocked: default */ }
if (!lineSelect.value) lineSelect.value = 'corners';
lineSelect.addEventListener('change', () => {
    (window.lanraceMem ||= {})['lanrace.line'] = lineSelect.value; // applies even when storage is blocked
    try { localStorage.setItem('lanrace.line', lineSelect.value); } catch (e) { /* not remembered */ }
});

// Personal choices, remembered per browser: how other cars are drawn
function remembered(id, key, fallback, onChange) {
    const sel = document.getElementById(id);
    if (!sel) return null;
    try { sel.value = localStorage.getItem(key) || fallback; } catch (e) { /* storage blocked: default */ }
    if (!sel.value) sel.value = fallback;
    (window.lanraceMem ||= {})[key] = sel.value;
    sel.addEventListener('change', () => {
        window.lanraceMem[key] = sel.value;
        try { localStorage.setItem(key, sel.value); } catch (e) { /* not remembered */ }
        onChange?.(sel.value);
    });
    return sel;
}

let lastJoin = null; // join / reconnect state

const coachSeg = document.getElementById('coach-seg');
function renderCoach() {
    let v = (window.lanraceMem || {})['lanrace.coach'];
    if (v === undefined) try { v = localStorage.getItem('lanrace.coach'); } catch (e) { /* blocked */ }
    v = v === 'off' ? 'off' : 'on';
    coachSeg.querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.v === v));
    return v;
}
coachSeg.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    (window.lanraceMem ||= {})['lanrace.coach'] = b.dataset.v; // applies even when storage is blocked
    try { localStorage.setItem('lanrace.coach', b.dataset.v); } catch (err) { /* blocked */ }
    renderCoach();
    window.onCoachChange?.(b.dataset.v);
});
window.renderCoach = renderCoach;
renderCoach();

// Other remembered selects
remembered('others-select', 'lanrace.others', 'present');
const volumeRange = document.getElementById('volume-range');
try { volumeRange.value = localStorage.getItem('lanrace.volume') ?? 70; } catch (e) { /* default */ }
volumeRange.addEventListener('input', () => window.lanraceAudio?.setVolume(volumeRange.value / 100));
remembered('engine-select', 'lanrace.engine', 'all', (v) => window.lanraceAudio?.setMode(v));

let isJoined = false;
let amReady = false;
let teams = [];
let selectedTeam = null;

fetch('teams.json').then(r => r.json()).then((list) => { teams = list; window.updateLobbyUI(); }); // team names in the driver list too

function teamCounts() {
    const counts = {};
    for (const p of Object.values(clientState.players)) counts[p.teamId] = (counts[p.teamId] || 0) + 1;
    return counts;
}

// Name and team stay editable after joining, but only in the lobby (mid-session the car and livery are in use)
const canEditProfile = () => !isJoined || clientState.status === 'LOBBY';

// The server's copy of me wins: keep the picker, the name field and a reconnect's rejoin in step with it
function syncProfile() {
    const me = isJoined && clientState.players[clientState.me];
    if (!me) return;
    selectedTeam = me.teamId;
    if (lastJoin) Object.assign(lastJoin, { username: me.username, teamId: me.teamId });
    if (document.activeElement !== inputUser) inputUser.value = me.username;
}

// Joined: the Join button becomes Save, shown only while the typed name differs from the current one
function renderNameField() {
    const me = isJoined && clientState.players[clientState.me];
    inputUser.disabled = !canEditProfile();
    btnJoin.textContent = isJoined ? 'Save' : 'Join';
    document.getElementById('hint-enter').textContent = isJoined ? 'Save name' : 'Join';
    btnJoin.classList.toggle('hidden', isJoined && (!me || !canEditProfile() || inputUser.value.trim() === me.username || !inputUser.value.trim()));
}
inputUser.addEventListener('input', renderNameField);
inputUser.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !btnJoin.classList.contains('hidden')) btnJoin.click(); });

function renderTeamGrid() {
    syncProfile();
    renderNameField();
    const counts = teamCounts();
    // Start on the first team with a free seat so the showroom shows a car; any row click changes it before joining
    if (!isJoined && !teams.some((t) => t.id === selectedTeam && (counts[t.id] || 0) < t.maxPlayers)) {
        selectedTeam = teams.find((t) => (counts[t.id] || 0) < t.maxPlayers)?.id ?? null;
    }
    teamGrid.replaceChildren(...teams.map((t) => {
        const n = counts[t.id] || 0, full = n >= t.maxPlayers;
        const card = document.createElement('button');
        card.type = 'button';
        card.className = 'team-card' + (t.id === selectedTeam ? ' selected' : '') + (full ? ' full' : '');
        card.disabled = !canEditProfile() || (full && t.id !== selectedTeam);
        card.setAttribute('aria-pressed', t.id === selectedTeam);
        card.setAttribute('aria-label', `${t.name}, ${n} of ${t.maxPlayers} seats taken`);
        card.dataset.team = t.id;
        card.style.setProperty('--team', t.chatColor);
        const text = Object.assign(document.createElement('span'), { className: 'team-text' });
        text.append(Object.assign(document.createElement('span'), { className: 'team-name', textContent: t.name }),
            Object.assign(document.createElement('span'), { className: 'team-car', textContent: t.car }));
        const seats = Object.assign(document.createElement('span'), { className: 'team-seats' });
        for (let k = 0; k < t.maxPlayers; k++) seats.append(Object.assign(document.createElement('i'), { className: k < n ? 'taken' : '', textContent: t.drivers?.[k]?.number ?? k + 1 }));
        const livery = Object.assign(document.createElement('img'), { className: 'team-livery', src: `liveries/${t.id}-thumb.png`, alt: '', loading: 'lazy', decoding: 'async' });
        livery.addEventListener('error', () => livery.remove()); // no thumbnail: the colour chip alone
        card.append(Object.assign(document.createElement('span'), { className: 'team-chip' }), livery, text, seats);
        card.addEventListener('click', () => pickTeam(t.id));
        return card;
    }));
    renderHero();
}

function pickTeam(id) {
    if (id === selectedTeam || !canEditProfile()) return;
    if (isJoined) return socket.emit('update_profile', { teamId: id }); // switches once the server says the seat is free
    selectedTeam = id;
    renderTeamGrid();
}

// Garage keys: up / down move through the teams with a free seat (also while typing the name)
document.addEventListener('keydown', (e) => {
    if (screenLobby.dataset.step !== 'garage' || screenLobby.classList.contains('hidden') || !['ArrowUp', 'ArrowDown'].includes(e.key)) return;
    if (document.activeElement?.tagName === 'SELECT' || document.activeElement === chatInput) return;
    const counts = teamCounts(), open = teams.filter((t) => t.id === selectedTeam || (counts[t.id] || 0) < t.maxPlayers);
    const i = open.findIndex((t) => t.id === selectedTeam), next = open[(i + (e.key === 'ArrowDown' ? 1 : -1) + open.length) % open.length];
    if (!next) return;
    e.preventDefault();
    pickTeam(next.id);
});

// Team colours, title and the showroom car (game3d.js reads window.lobbyView) for the selected team
const heroTeam = document.getElementById('hero-team');
function renderHero() {
    const t = teams.find((x) => x.id === selectedTeam);
    window.lobbyView = { ...window.lobbyView, team: t?.id ?? null };
    screenLobby.style.setProperty('--team', t ? t.chatColor : '#64748b');
    if (heroTeam.textContent !== (t ? t.name : 'Pick your team')) {
        heroTeam.textContent = t ? t.name : 'Pick your team';
        heroTeam.style.animation = 'none'; void heroTeam.offsetWidth; heroTeam.style.animation = ''; // the title rises in again
    }
    const n = t ? teamCounts()[t.id] || 0 : 0;
    document.getElementById('hero-sub').textContent = t ? `${t.car} · ${n} / ${t.maxPlayers} seats taken` : `${teams.length || 11} teams · 2 seats each`;
    // The team's two cars: number, and who on the grid has taken a seat (in joining order)
    const mates = t ? Object.values(clientState.players).filter((p) => p.teamId === t.id) : [];
    document.getElementById('hero-seats').replaceChildren(...(t?.drivers || []).slice(0, t?.maxPlayers).map((d, k) => {
        const card = Object.assign(document.createElement('div'), { className: 'seat-card' + (mates[k] ? ' taken' : '') });
        card.append(Object.assign(document.createElement('b'), { textContent: d.number }),
            Object.assign(document.createElement('span'), { textContent: mates[k] ? mates[k].username : 'Open seat' }));
        return card;
    }));
    const me = isJoined && clientState.players[clientState.me];
    document.getElementById('me-team').textContent = t ? `${t.name} · ${t.car}` : '';
    heroTeam.classList.toggle('long', !!t && t.name.length > 16); // one line, even for the Suzuka special
    document.getElementById('me-name').textContent = me ? me.username : inputUser.value.trim();
}

// Step 1 garage, step 2 race lobby; the paddock opens once you're on the grid
const stepPaddock = document.getElementById('step-paddock'), btnToPaddock = document.getElementById('btn-to-paddock');
function setStep(step) {
    if (step === 'paddock' && !isJoined) step = 'garage';
    screenLobby.dataset.step = step;
    window.lobbyView = { ...window.lobbyView, step };
    if (step === 'garage' && !inputUser.disabled) inputUser.focus();
}
document.querySelectorAll('.lb-step').forEach((b) => b.addEventListener('click', () => setStep(b.dataset.go)));
btnToPaddock.addEventListener('click', () => setStep('paddock'));

// My settings: a drawer over either step
const drawer = document.getElementById('my-settings'), btnSettings = document.getElementById('btn-settings');
function setDrawer(open) {
    drawer.classList.toggle('open', open);
    drawer.inert = !open;
    cancelBinding(); // a slot waiting for a key must not outlive the drawer
    btnSettings.setAttribute('aria-expanded', open);
    if (open) drawer.querySelector('select, button')?.focus(); else btnSettings.focus();
}
btnSettings.addEventListener('click', () => setDrawer(!drawer.classList.contains('open')));
document.getElementById('settings-close').addEventListener('click', () => setDrawer(false));
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && drawer.classList.contains('open')) setDrawer(false); });

function setJoinedUI(joined) {
    isJoined = joined;
    controlsPanel.classList.toggle('hidden', !joined);
    stepPaddock.disabled = !joined;
    btnToPaddock.classList.toggle('hidden', !joined);
    renderTeamGrid();
    setStep(joined ? 'paddock' : 'garage');
}

setStep('garage');

const compoundSelect = document.getElementById('compound-select');
try { compoundSelect.value = localStorage.getItem('lanrace.compound') || 'M'; } catch (e) { /* storage blocked */ }
compoundSelect.addEventListener('change', () => {
    try { localStorage.setItem('lanrace.compound', compoundSelect.value); } catch (e) { /* storage blocked */ }
    socket.emit('set_compound', compoundSelect.value);
});

btnJoin.addEventListener('click', () => {
    if (isJoined) { // Save: a new name for the driver already on the grid
        socket.emit('update_profile', { username: inputUser.value });
        inputUser.blur();
        return;
    }
    if (!selectedTeam) return window.appendChat('SYSTEM', '#f43f5e', 'Pick a team first.');
    const username = inputUser.value.trim() || `Player${Math.floor(Math.random() * 1000)}`;
    lastJoin = { username, teamId: selectedTeam, compound: compoundSelect.value };
    window.lanraceAudio?.unlock(); // the click is the gesture browsers need to start sound
    socket.emit('join_lobby', lastJoin);
    setJoinedUI(true);
});

// Removed by the host: back to the join screen (and not auto-rejoined on a reconnect); joining again is allowed
socket.on('kicked', () => {
    lastJoin = null;
    amReady = false;
    setJoinedUI(false);
    window.appendChat('SYSTEM', '#f43f5e', 'You were removed by the host. You can join again.');
});

// A reconnect (WiFi drop, sleep, server restart) is a new socket the server doesn't know: join again as the same driver
socket.on('connect', () => {
    if (!lastJoin || !isJoined) return;
    amReady = false;
    socket.emit('join_lobby', lastJoin);
});

socket.on('profile_error', (reason) => window.appendChat('SYSTEM', '#f43f5e', reason));

window.handleJoinError = (reason) => {
    setJoinedUI(false);
    window.appendChat('SYSTEM', '#f43f5e', reason);
};

function renderReady() {
    btnReady.textContent = amReady ? 'Ready' : 'Ready up';
    btnReady.title = amReady ? 'Click to stand down' : '';
    btnReady.classList.toggle('primary', !amReady);
    btnReady.classList.toggle('success', amReady);
}
btnReady.addEventListener('click', () => {
    amReady = !amReady;
    socket.emit('toggle_ready', amReady);
    renderReady();
});

btnStart.addEventListener('click', () => {
    socket.emit('start_game');
});

function emitSettings() {
    socket.emit('update_settings', {
        trackId: setTrack.value,
        timeOfDay: setTime.value,
        maxLaps: parseInt(setLaps.value, 10),
        qualiFormat: setQuali.value,
        collisions: setCollisions.value === '1',
        ghostStart: setGhost.value === '1',
        formationLap: setFormation.value === '1',
        tyreWear: setTyres.value === '1',
        contactPenalties: setPenalties.value === '1',
        damage: setDamage.value === '1',
        aiDrivers: setAi.value === '1',
        aiLevel: setAiLevel.value,
        aiCount: parseInt(setAiCount.value, 10)
    });
}
setTrack.addEventListener('change', emitSettings);
setLaps.addEventListener('change', emitSettings);
setQuali.addEventListener('change', emitSettings);
setCollisions.addEventListener('change', emitSettings);
setGhost.addEventListener('change', emitSettings);
setFormation.addEventListener('change', emitSettings);
setTyres.addEventListener('change', emitSettings);
setPenalties.addEventListener('change', emitSettings);
setDamage.addEventListener('change', emitSettings);
setAi.addEventListener('change', emitSettings);
setAiLevel.addEventListener('change', emitSettings);
setAiCount.addEventListener('change', emitSettings);
setTime.addEventListener('change', emitSettings);

chatForm.addEventListener('submit', (e) => {
    e.preventDefault();
    if (chatInput.value.trim() === '') return;
    if (!isJoined) return window.appendChat('SYSTEM', '#f43f5e', 'Join the lobby first to chat.');
    socket.emit('chat_msg', chatInput.value);
    chatInput.value = '';
});

window.updateLobbyUI = () => {
    playersList.innerHTML = '';
    const myId = clientState.me;
    const amHost = clientState.hostId === myId;

    const entries = Object.entries(clientState.players);
    entries.forEach(([id, player], i) => {
        const li = document.createElement('li');
        li.className = 'player-item' + (id === myId ? ' me' : '');

        const num = document.createElement('span');
        num.className = 'player-num';
        num.textContent = String(i + 1).padStart(2, '0');

        const colorIndicator = document.createElement('span');
        colorIndicator.className = 'player-color';
        colorIndicator.style.backgroundColor = player.color;

        const nameNode = document.createElement('span');
        nameNode.className = 'player-name';
        nameNode.textContent = player.username;
        li.title = `${player.username} · ${teams.find((t) => t.id === player.teamId)?.name || ''}`;
        const teamNode = document.createElement('span');
        teamNode.className = 'player-team';
        teamNode.textContent = teams.find((t) => t.id === player.teamId)?.name || '';
        nameNode.append(teamNode);

        const statusNode = document.createElement('span');
        statusNode.className = 'player-status';
        if (player.isSpectating) {
            statusNode.classList.add('spectating');
            statusNode.textContent = 'Spectating';
        } else if (id === clientState.hostId) {
            statusNode.classList.add('host');
            statusNode.textContent = 'Host';
        } else if (player.isReady) {
            statusNode.classList.add('ready');
            statusNode.textContent = 'Ready';
        } else {
            statusNode.textContent = 'Waiting';
        }

        li.append(num, colorIndicator, nameNode, statusNode);
        if (amHost && id !== myId) { // the host can remove anyone else
            const kick = Object.assign(document.createElement('button'), { className: 'kick-btn', textContent: '✕', title: `Remove ${player.username}` });
            kick.setAttribute('aria-label', `Remove ${player.username}`);
            kick.addEventListener('click', () => socket.emit('kick_player', id));
            li.append(kick);
        }
        playersList.appendChild(li);
    });
    // Every box on the grid, the empty ones waiting to fill
    for (let i = entries.length; i < MAX_RACERS; i++) {
        const li = document.createElement('li');
        li.className = 'player-item open';
        const num = Object.assign(document.createElement('span'), { className: 'player-num', textContent: String(i + 1).padStart(2, '0') });
        li.append(num, Object.assign(document.createElement('span'), { className: 'player-color' }),
            Object.assign(document.createElement('span'), { className: 'player-name', textContent: 'Open' }));
        playersList.appendChild(li);
    }
    document.getElementById('driver-count').textContent = `${entries.length} / ${MAX_RACERS}`;
    renderGridFill();

    // Everyone sees the race setup; only the host's controls work
    hostSettings.querySelectorAll('select, input').forEach((f) => { f.disabled = !amHost; });
    hostSettings.classList.toggle('locked', !amHost);
    renderCircuits();
    const host = clientState.players[clientState.hostId];
    document.getElementById('setup-who').textContent = amHost ? 'You set the race' : host ? `${host.username} sets the race` : '';
    btnStart.classList.toggle('hidden', !amHost || !isJoined);
    btnReady.classList.toggle('hidden', amHost || !isJoined);
    // Who the start waits for: everyone racing but the host must be ready
    const racers = entries.filter(([id, p]) => id !== clientState.hostId && !p.isSpectating), ready = racers.filter(([, p]) => p.isReady).length;
    document.getElementById('ready-note').innerHTML = !isJoined ? '' : amHost
        ? (racers.length ? `<b>${ready} / ${racers.length}</b> drivers ready` : 'Just you on the grid: start when you like')
        : (clientState.players[myId]?.isReady ? 'Waiting for the host to start' : 'Ready up when you are set');

    const me = clientState.players[myId];
    const spOverlay = document.getElementById('spectator-overlay');
    if (clientState.status === 'LOBBY' || !me) {
        // Visitors who haven't joined stay in the lobby even mid-race
        screenLobby.classList.remove('hidden');
        screenGame.classList.add('hidden');
        // Server state wins: syncs arrive whenever anyone joins, so don't reset a ready player
        amReady = !!me?.isReady;
        renderReady();
    } else {
        screenLobby.classList.add('hidden');
        screenGame.classList.remove('hidden');
        spOverlay.classList.toggle('hidden', !me.isSpectating);
    }

    renderTeamGrid();
};

window.updateSettingsUI = () => {
    setTrack.value = clientState.settings.trackId;
    setLaps.value = clientState.settings.maxLaps;
    setTime.value = clientState.settings.timeOfDay === 'night' ? 'night' : 'day';
    setQuali.value = clientState.settings.qualiFormat ?? (clientState.settings.qualifying ? 'short' : 'off');
    document.querySelectorAll('.quali-only').forEach((el) => el.classList.toggle('hidden', !clientState.settings.qualifying));
    setCollisions.value = clientState.settings.collisions === false ? '0' : '1';
    setGhost.value = clientState.settings.ghostStart === false ? '0' : '1';
    setFormation.value = clientState.settings.formationLap === false ? '0' : '1';
    setTyres.value = clientState.settings.tyreWear === false ? '0' : '1';
    setPenalties.value = clientState.settings.contactPenalties === false ? '0' : '1';
    setDamage.value = clientState.settings.damage === false ? '0' : '1';
    setAi.value = clientState.settings.aiDrivers ? '1' : '0';
    setAiLevel.value = clientState.settings.aiLevel || 'medium';
    setAiCount.value = clientState.settings.aiCount ?? 21;
    document.querySelectorAll('.collisions-only').forEach((el) => el.classList.toggle('hidden', clientState.settings.collisions === false));
    document.querySelectorAll('.ai-only').forEach((el) => el.classList.toggle('hidden', !clientState.settings.aiDrivers));
    renderGridFill();

    // Header chips and the read-only view non-hosts see
    const s = clientState.settings;
    const track = setTrack.selectedOptions[0]?.textContent || s.trackId;
    const quali = { full: 'Full · Q1 / Q2 / Q3', short: 'Short', oneshot: 'One-shot', off: 'Off' }[s.qualiFormat ?? (s.qualifying ? 'short' : 'off')];
    const time = s.timeOfDay === 'night' ? 'Night' : 'Day';
    renderCircuits();
    document.getElementById('circuit-name').textContent = track;
    // the circuit's three compounds (sim/tyres.js CIRCUIT_TYRES, through game3d.js once it has loaded)
    const cOf = window.lanraceTyres?.cOf || (() => ''), trio = ['H', 'M', 'S'].map((c) => cOf(c, s.trackId)).filter(Boolean);
    document.getElementById('circuit-meta').textContent = [time, `${s.maxLaps} ${s.maxLaps === 1 ? 'lap' : 'laps'}`, quali === 'Off' ? 'no qualifying' : `qualifying ${quali}`, trio.length ? `tyres ${trio.join(' / ')}` : ''].filter(Boolean).join(' · ');
    for (const o of compoundSelect.options) o.textContent = [{ S: 'Soft', M: 'Medium', H: 'Hard' }[o.value], cOf(o.value, s.trackId)].filter(Boolean).join(' ');
    window.menuControls.refresh();
    document.getElementById('session-summary').replaceChildren(...[track, time, `${s.maxLaps} ${s.maxLaps === 1 ? 'lap' : 'laps'}`,
        quali === 'Off' ? 'Quali off' : `Quali: ${quali}`, `Collisions ${s.collisions === false ? 'off' : 'on'}`]
        .map((text) => Object.assign(document.createElement('span'), { textContent: text })));
};

// The Grid tab's picture of the 22 slots: drivers on the LAN, the AI that fills in (as socketManager.js fillGrid sizes it), open
function renderGridFill() {
    const s = clientState.settings, humans = Object.values(clientState.players || {}).filter((p) => !p.isSpectating).length;
    const ai = s.aiDrivers ? Math.max(0, Math.min(MAX_RACERS, humans + (s.aiCount ?? 21)) - humans) : 0, open = Math.max(0, MAX_RACERS - humans - ai);
    document.getElementById('grid-fill-bar').replaceChildren(...Array.from({ length: MAX_RACERS }, (_, k) =>
        Object.assign(document.createElement('i'), { className: k < humans ? 'human' : k < humans + ai ? 'ai' : '' })));
    const n = (v, one, many) => `${v} ${v === 1 ? one : many}`;
    document.getElementById('grid-fill-text').innerHTML = `<b>${n(humans, 'driver', 'drivers')}</b> · <span class="ai">${n(ai, 'AI car', 'AI cars')}</span> · ${n(open, 'slot', 'slots')} open`;
}

// Tab lists (the race setup's and My settings'): Left / Right between tabs, one page shown at a time
function tabList(list) {
    const tabs = [...list.querySelectorAll('[role="tab"]')];
    function show(tab) {
        for (const t of tabs) {
            const on = t === tab;
            t.setAttribute('aria-selected', on);
            t.tabIndex = on ? 0 : -1;
            document.getElementById(t.getAttribute('aria-controls')).hidden = !on;
        }
    }
    tabs.forEach((t, i) => {
        t.addEventListener('click', () => show(t));
        t.addEventListener('keydown', (e) => {
            if (!['ArrowLeft', 'ArrowRight'].includes(e.key)) return;
            e.preventDefault();
            const next = tabs[(i + (e.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length];
            show(next); next.focus();
        });
    });
    return show;
}
tabList(document.querySelector('.setup-tabs:not(.drawer-tabs)'));
tabList(document.querySelector('.drawer-tabs'));

// The circuit picker: one card per circuit with its drawn outline (server.js /circuits.json); a card sets the track field
const circuitGrid = document.getElementById('circuit-grid');
let circuits = {};
function renderCircuits() {
    if (!circuitGrid.children.length) {
        circuitGrid.replaceChildren(...[...setTrack.options].map((o) => {
            const b = document.createElement('button');
            b.type = 'button';
            b.className = 'circuit-card';
            b.dataset.track = o.value;
            b.setAttribute('role', 'radio');
            const pts = circuits[o.value];
            const NS = 'http://www.w3.org/2000/svg', svg = document.createElementNS(NS, 'svg');
            svg.setAttribute('viewBox', '-6 -6 112 112');
            svg.setAttribute('aria-hidden', 'true');
            if (pts) {
                const path = document.createElementNS(NS, 'path');
                path.setAttribute('d', `${pts.map(([x, y], k) => `${k ? 'L' : 'M'}${x} ${y}`).join('')}Z`);
                svg.append(path);
            }
            b.append(svg, Object.assign(document.createElement('span'), { textContent: o.dataset.short || o.textContent }));
            b.title = o.textContent;
            b.addEventListener('click', () => {
                if (setTrack.disabled || setTrack.value === o.value) return;
                setTrack.value = o.value;
                setTrack.dispatchEvent(new Event('change'));
                renderCircuits();
            });
            return b;
        }));
    }
    for (const b of circuitGrid.children) {
        const on = b.dataset.track === setTrack.value;
        b.classList.toggle('on', on);
        b.setAttribute('aria-checked', on);
        b.disabled = setTrack.disabled && !on;
        b.tabIndex = on ? 0 : -1; // one stop in the tab order; the arrows move along the cards
    }
}
circuitGrid.addEventListener('keydown', (e) => {
    const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
    if (!step || setTrack.disabled) return;
    e.preventDefault();
    const cards = [...circuitGrid.children], i = cards.findIndex((b) => b.dataset.track === setTrack.value), next = cards[(i + step + cards.length) % cards.length];
    next.click();
    next.focus();
});
fetch('circuits.json').then((r) => r.json()).then((c) => { circuits = c; circuitGrid.replaceChildren(); renderCircuits(); }).catch(() => {});

// My settings > Controls: rebind keys and gamepad buttons, steering feel, lift-off (controls.js, exposed by game3d.js).
// Saved through controls.save and mirrored into lanraceMem so the bindings apply with storage blocked; the game reloads on 'lanrace-controls'.
const bindRows = document.getElementById('bind-rows'), bindNote = document.getElementById('bind-note');
const feelRange = document.getElementById('feel-range'), stickSel = document.getElementById('stick-select'), curveIn = document.getElementById('curve-input');
const deadIn = document.getElementById('dead-input'), liftSel = document.getElementById('lift-select');
let ctl = null, listening = null, padWatch = 0; // settings in use; the slot waiting for a key or button
const ctlStore = { getItem: (k) => { const m = (window.lanraceMem || {})[k]; if (m != null) return m; try { return localStorage.getItem(k); } catch (e) { return null; } } };
function ctlCommit(next) {
    const C = window.lanraceControls;
    ctl = next;
    const json = JSON.stringify(ctl);
    (window.lanraceMem ||= {})['lanrace.controls'] = json;
    try { C.save(localStorage, ctl); } catch (e) { /* storage blocked: lanraceMem carries it */ }
    window.dispatchEvent(new Event('lanrace-controls'));
    renderControls();
}
function stopListening() { listening = null; cancelAnimationFrame(padWatch); }
function renderControls() {
    const C = window.lanraceControls;
    if (!C) return;
    ctl ||= C.load(ctlStore);
    const list = C.rows(ctl);
    bindRows.replaceChildren(...list.map((r) => {
        const row = document.createElement('div');
        row.className = 'bind-row';
        const name = document.createElement('span');
        name.textContent = r.label;
        row.append(name);
        [['key', 0, r.keys[0]], ['key', 1, r.keys[1]], ['pad', 0, r.pad]].forEach(([kind, slot, text]) => {
            const b = document.createElement('button'), on = listening && listening.id === r.id && listening.kind === kind && listening.slot === slot;
            b.type = 'button';
            b.className = 'bind-cap' + (on ? ' listening' : '') + (text === '-' && !on ? ' empty' : '');
            b.dataset.id = r.id; b.dataset.kind = kind; b.dataset.slot = slot;
            b.setAttribute('aria-label', `${r.label}, ${kind === 'key' ? 'key ' + (slot + 1) : 'gamepad'}: ${text === '-' ? 'unbound' : text}`);
            const k = document.createElement('kbd');
            k.textContent = on ? 'PRESS' : text;
            if (text === 'STICK') b.disabled = true; // not bindable
            b.append(k);
            row.append(b);
        });
        return row;
    }));
    feelRange.value = ctl.feel; stickSel.value = ctl.steerStick; curveIn.value = ctl.curve; deadIn.value = ctl.deadZone; liftSel.value = ctl.liftOff;
    const hint = (id, tail) => { const r = list.find((x) => x.id === id), k = r.keys.find((t) => t !== '-'); return ([k, r.pad !== '-' && `gamepad ${r.pad}`].filter(Boolean).join(' / ') || 'unbound') + ` ${tail}`; };
    document.getElementById('line-hint').textContent = hint('line', 'during a race');
    document.getElementById('mute-hint').textContent = hint('mute', 'mutes during a race');
}
function listen(id, kind, slot) {
    stopListening();
    listening = { id, kind, slot };
    bindNote.textContent = '';
    renderControls();
    if (kind !== 'pad') return;
    const down = (p) => new Set((p?.buttons || []).flatMap((b, i) => (b.pressed ? [i] : [])));
    const pad = () => (navigator.getGamepads ? [...navigator.getGamepads()] : []).find(Boolean);
    let held = down(pad()); // buttons already down when we start do not count
    const poll = () => {
        if (!listening) return;
        const now = down(pad()), hit = [...now].find((i) => !held.has(i));
        held = now;
        if (hit == null) { padWatch = requestAnimationFrame(poll); return; }
        const r = window.lanraceControls.bindPad(ctl, id, hit);
        stopListening();
        bindNote.textContent = r.swapped ? `${window.lanraceControls.padCap(hit)} moved from ${window.lanraceControls.ACTIONS.find((a) => a.id === r.swapped).label}` : '';
        ctlCommit(r.settings);
    };
    padWatch = requestAnimationFrame(poll);
}
bindRows.addEventListener('click', (e) => {
    const b = e.target.closest('.bind-cap');
    if (!b) return;
    if (listening && b.classList.contains('listening')) { stopListening(); renderControls(); return; }
    listen(b.dataset.id, b.dataset.kind, +b.dataset.slot);
});
// While a key slot waits: the next key binds (Backspace clears, Esc cancels); the game and the drawer never see it
window.addEventListener('keydown', (e) => {
    if (!listening) return;
    if (!drawer.classList.contains('open')) { cancelBinding(); return; }
    e.preventDefault(); e.stopImmediatePropagation();
    if (e.repeat) return;
    const C = window.lanraceControls, r = C.captureKey(ctl, listening, e.code);
    if (r?.cancel) { cancelBinding(); return; }
    if (!r) return; // waiting for a gamepad button
    stopListening();
    if (r.refused) { bindNote.textContent = 'That key is reserved'; renderControls(); return; }
    bindNote.textContent = r.swapped ? `${C.keyCap(e.code)} moved from ${C.ACTIONS.find((a) => a.id === r.swapped).label}` : '';
    ctlCommit(r.settings);
}, true);
function cancelBinding() { if (!listening) return; stopListening(); renderControls(); }
const setCtl = (patch) => ctlCommit({ ...ctl, ...patch });
const inRange = (key, v) => { const C = window.lanraceControls; return C.clamp(+v, C.RANGES[key]); };
feelRange.addEventListener('change', () => setCtl({ feel: inRange('feel', feelRange.value) }));
stickSel.addEventListener('change', () => setCtl({ steerStick: stickSel.value }));
curveIn.addEventListener('change', () => setCtl({ curve: inRange('curve', curveIn.value) }));
deadIn.addEventListener('change', () => setCtl({ deadZone: inRange('deadZone', deadIn.value) }));
liftSel.addEventListener('change', () => setCtl({ liftOff: liftSel.value }));
document.getElementById('controls-reset').addEventListener('click', () => { stopListening(); bindNote.textContent = 'Controls reset'; ctlCommit(JSON.parse(JSON.stringify(window.lanraceControls.DEFAULTS))); });
document.querySelectorAll('.drawer-tabs [role="tab"]').forEach((t) => t.addEventListener('click', cancelBinding));
document.getElementById('tab-controls').addEventListener('click', renderControls);
btnSettings.addEventListener('click', () => { stopListening(); renderControls(); });

window.menuControls.enhance(screenLobby);
window.updateSettingsUI();

// fromPlayer: a player's message (the server tags it): never drawn as SYSTEM, whatever lookalike name it carries
window.appendChat = (username, color, msg, fromPlayer = false) => {
    const div = document.createElement('div');
    div.className = fromPlayer ? 'chat-msg' : 'chat-msg chat-system';
    const author = document.createElement('span');
    author.className = 'chat-author';
    author.style.color = color;
    author.textContent = `${username}:`;
    const body = document.createElement('span');
    body.textContent = msg;
    div.append(author, ' ', body);
    chatMsgs.appendChild(div);
    chatMsgs.scrollTop = chatMsgs.scrollHeight;
};

window.handleStatusChange = (status) => {
    renderTeamGrid(); // name and team lock for the session, unlock back in the lobby
    const cdOverlay = document.getElementById('countdown-overlay');
    const spOverlay = document.getElementById('spectator-overlay');
    const results = document.getElementById('quali-results');
    const raceResults = document.getElementById('race-results');
    const lights = document.getElementById('lights');

    if (status === 'LOBBY') {
        screenLobby.classList.remove('hidden');
        screenGame.classList.add('hidden');
        [cdOverlay, spOverlay, results, lights].forEach(el => el.classList.add('hidden')); // the race classification stays up over the lobby
        return;
    }

    const me = clientState.players[clientState.me];
    if (!me) return; // visitors who haven't joined stay in the lobby

    // Leaving the lobby: the server builds the session for a few seconds before game_init brings the circuit, so the
    // loading screen goes up now, over the empty world (game_init restarts it with the drawing)
    if (!screenLobby.classList.contains('hidden')) window.loadingSoon?.(setTrack.selectedOptions[0]?.textContent);
    screenLobby.classList.add('hidden');
    screenGame.classList.remove('hidden');
    spOverlay.classList.toggle('hidden', !me.isSpectating);
    cdOverlay.classList.add('hidden');
    results.classList.toggle('hidden', status !== 'QUALI_RESULTS');

    if (status === 'FORMATION') lights.classList.add('hidden'); // the lights come back once the grid has formed
    else if (status === 'COUNTDOWN') {
        lights.classList.remove('hidden');
        lights.querySelectorAll('.light').forEach(l => l.classList.remove('on'));
    } else if (status === 'FINISHED' && !clientState.raceResults) { // the classification replaces the FINISH! banner
        cdOverlay.classList.remove('hidden', 'resume', 'go', 'tick'); // not the resume count's look
        document.getElementById('countdown-label').classList.add('hidden');
        document.getElementById('countdown-text').innerText = 'FINISH!';
    }
};
