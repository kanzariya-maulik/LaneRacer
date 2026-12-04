const Game = require('./game/Game');
const Track = require('./game/Track');
const Physics = require('./game/Physics');
const lobby = require('./lobby');
const { withNetSim } = require('./netsim');
const netlog = require('./netlog');
const { fillGrid } = require('./game/bots/roster');

const TRACKS = Track.loadAll(); // throws at startup if track data is missing
const RESULTS_MS = 8000;
const FINISH_MS = 15000; // results screen time before everyone returns to the lobby
// The start waits at most this long for a slow (or stuck) browser to be ready (game3d.js getReady): on a cold shader cache,
// Ultra, a browser that didn't prebuild in the lobby needs ~30-40 s (models, ~100 pipelines, frames settling); at 30 s the
// start went without it and that screen froze through the lights while everyone else drove off
const DRAWN_WAIT_MS = 60000;

const state = {
    status: 'LOBBY', // LOBBY, QUALIFYING, QUALI_RESULTS, COUNTDOWN, FORMATION, RACE, FINISHED
    players: {},
    hostId: null,
    bots: [], // this session's AI drivers (never lobby players)
    settings: { trackId: 'monza', maxLaps: 3, qualifying: true, qualiFormat: 'full', collisions: true, tyreWear: true, contactPenalties: true, damage: true, ghostStart: true, formationLap: true, timeOfDay: 'day', outLaps: 1, qualiLaps: 2, aiDrivers: false, aiLevel: 'medium', aiCount: 21, help: { mode: 'choose', steer: 100, brake: 50 } }
};

let gameInstance = null;

// Prediction clients send sequenced batches; bots and old tabs send one plain input
function applyInput(id, inputData) {
    if (!gameInstance) return;
    const batch = lobby.sanitizeInputs(inputData);
    if (batch) gameInstance.handleInputs(id, batch);
    else gameInstance.handleInput(id, lobby.sanitizeInput(inputData));
}
const applyInputLater = withNetSim(applyInput); // NET_SIM: fake WiFi on incoming inputs too

// Every session timer goes through later() so an empty server can cancel them all at once
// This server run; a tab connected to an earlier run reloads, so nobody keeps old code after an update and restart
const BOOT_ID = Date.now().toString(36);
const RESUME_S = 3; // host resume: count down this long before the cars are let go
const timers = new Set();
function later(fn, ms) {
    const t = setTimeout(() => { timers.delete(t); fn(); }, ms);
    timers.add(t);
}
function clearTimers() {
    for (const t of timers) clearTimeout(t);
    timers.clear();
}

// Live sockets by id, so the host can tell a kicked player
const sockets = {};
const limits = new Map(); // address -> { conns, buckets }: rate limits per device (see allow)
// Drivers whose browser hasn't drawn the new session's world yet; the lights start when it empties
let notDrawn = new Set(), onAllDrawn = null;
function drawn(id) {
    if (!notDrawn.delete(id) || notDrawn.size) return;
    const go = onAllDrawn;
    onAllDrawn = null;
    go?.();
}

// A player leaves the session (disconnect or kick): their car goes, and the host role passes on
function removePlayer(io, id) {
    if (!state.players[id]) return;
    delete state.players[id];
    if (gameInstance) gameInstance.removePlayer(id);
    io.emit('player_left', id);

    if (id === state.hostId) {
        const remaining = Object.keys(state.players);
        if (remaining.length > 0) {
            state.hostId = remaining[0];
            io.emit('lobby_state_sync', lobbySnapshot());
        } else {
            state.hostId = null;
            clearTimers();
            if (gameInstance) {
                gameInstance.dispose();
                gameInstance = null;
            }
            state.status = 'LOBBY';
            state.bots = [];
        }
    }
}

function lobbySnapshot() {
    return { players: state.players, hostId: state.hostId, status: state.status, settings: state.settings };
}

// A car's driver: a human in the lobby, or one of this session's AI drivers
const driverById = (id) => state.players[id] || state.bots.find((b) => b.id === id);

function setStatus(io, status) {
    state.status = status;
    io.emit('status_change', status);
    netlog.log(`[SESSION] ${status} | track ${state.settings.trackId} | drivers ${Object.values(state.players).filter((p) => !p.isSpectating).map((p) => p.username).join(', ')}`);
}

let net = null; // WebRTC UDP transport (src/webrtcManager.js); tests pass a stub

function setupSocketManager(io, transport = require('./webrtcManager')) {
    net = transport;
    io.on('connection', (socket) => {
        console.log(`Player connected: ${socket.id}`);
        sockets[socket.id] = socket;
        netlog.log(`[CONNECT] ${socket.id} | ${socket.handshake?.address || '?'} | ${socket.handshake?.headers?.['user-agent'] || '?'}`);
        let lastTelemetry = 0;
        // A throw in one handler (bad input nobody foresaw) is logged, never the end of the server for everyone
        const on = socket.on.bind(socket);
        socket.on = (ev, fn) => on(ev, (...args) => { try { fn(...args); } catch (e) { console.error(`[${ev}] ${socket.id}:`, e); } });
        // Per address, shared by all its connections: a burst, then perSec (a flooding client can't make the server send to
        // everyone at will, nor buy more by opening more sockets). Dropped when the address's last connection goes.
        const addr = socket.handshake?.address || socket.id, lim = limits.get(addr) || { conns: 0, buckets: {} };
        lim.conns++; limits.set(addr, lim);
        const buckets = lim.buckets;
        const allow = (key, burst, perSec) => {
            const now = Date.now(), b = (buckets[key] ||= { n: burst, at: now });
            b.n = Math.min(burst, b.n + ((now - b.at) / 1000) * perSec); b.at = now;
            return b.n >= 1 && b.n-- >= 1;
        };
        // WebRTC signalling over Socket.IO; inputs arriving on the UDP DataChannel go to the game like socket inputs
        net.setupPeer(socket, (id, inputData) => {
            applyInputLater(id, inputData);
        });
        socket.emit('boot', BOOT_ID);
        // Visitors see live team counts before they join
        socket.emit('lobby_state_sync', lobbySnapshot());

        socket.on('join_lobby', (data) => {
            if (state.players[socket.id]) return;
            const check = lobby.canJoinTeam(state.players, data && data.teamId);
            if (!check.ok) return socket.emit('join_error', check.reason);

            const isFirstPlayer = Object.keys(state.players).length === 0;
            const own = lobby.sanitizeAssist(data.assist);
            state.players[socket.id] = {
                id: socket.id,
                username: lobby.uniqueName(lobby.sanitizeUsername(data.username), state.players, socket.id),
                teamId: check.team.id,
                color: check.team.chatColor,
                ownAssist: own,                                     // the driver's own choice, kept while the host fixes help
                assist: lobby.effectiveAssist(state.settings, own), // what the car drives with
                compound: lobby.sanitizeCompound(data.compound),
                isReady: false,
                isSpectating: state.status !== 'LOBBY'
            };
            if (isFirstPlayer) state.hostId = socket.id;
            netlog.log(`[JOIN] ${state.players[socket.id].username} (${socket.id}) | team ${check.team.id}`);

            // Everyone (visitors included) needs the new counts and the current host
            io.emit('lobby_state_sync', lobbySnapshot());
            socket.broadcast.emit('player_joined', state.players[socket.id]);

            // Late joiner: give them the running session so the spectator view has something to draw
            if (gameInstance && state.status !== 'LOBBY') socket.emit('game_init', gameInstance.initPayload());
        });

        // Change name and/or team after joining: lobby only (mid-session the car and livery are in use)
        socket.on('update_profile', (data) => {
            const player = state.players[socket.id];
            if (!player || state.status !== 'LOBBY' || !data || typeof data !== 'object' || !allow('lobby', 10, 5)) return;
            if (typeof data.teamId === 'string' && data.teamId !== player.teamId) {
                const check = lobby.canJoinTeam(state.players, data.teamId, socket.id);
                if (!check.ok) return socket.emit('profile_error', check.reason);
                player.teamId = check.team.id;
                player.color = check.team.chatColor;
            }
            if (typeof data.username === 'string' && data.username.trim()) player.username = lobby.uniqueName(lobby.sanitizeUsername(data.username), state.players, socket.id);
            io.emit('lobby_state_sync', lobbySnapshot());
        });

        // Host controls during a session: pause/resume (driving only, not the lights or results), restart, kick
        const isHost = () => socket.id === state.hostId;
        // Resume: a RESUME_S count for everyone first (cars held), so nobody is caught off guard; pausing again calls it off
        socket.on('pause_session', (on) => {
            const g = gameInstance;
            if (!isHost() || !g || !['QUALIFYING', 'FORMATION', 'RACE'].includes(state.status)) return;
            if (on) {
                g.resuming = 0;
                g.paused = true;
                io.emit('paused', { paused: true });
                netlog.log('[SESSION] PAUSED by host');
                return;
            }
            if (!g.paused || g.resuming) return;
            const id = g.resuming = (g.resumeSeq || 0) + 1;
            g.resumeSeq = id;
            io.emit('resuming', { seconds: RESUME_S });
            later(() => {
                if (gameInstance !== g || g.resuming !== id) return; // restarted, or paused again during the count
                g.resuming = 0;
                g.paused = false;
                io.emit('paused', { paused: false });
                netlog.log('[SESSION] RESUMED by host');
            }, RESUME_S * 1000);
        });
        socket.on('restart_session', () => {
            if (!isHost() || !gameInstance || !['QUALIFYING', 'COUNTDOWN', 'FORMATION', 'RACE'].includes(state.status)) return;
            const racers = Object.keys(gameInstance.players).map(driverById).filter(Boolean);
            const quali = gameInstance.mode === 'quali';
            clearTimers(); // the old session's lights must not fire into the new one
            gameInstance.stop();
            netlog.log('[SESSION] RESTART by host');
            if (quali) startQuali(io, racers);
            else startRace(io, racers);
            io.emit('paused', { paused: false }); // after the new game_init, which already says not paused: no resume banner
        });
        socket.on('kick_player', (id) => {
            if (!isHost() || id === socket.id || typeof id !== 'string' || !Object.hasOwn(state.players, id)) return; // own keys: '__proto__' threw
            netlog.log(`[KICK] ${state.players[id].username} (${id}) by host`);
            sockets[id]?.emit('kicked');
            removePlayer(io, id); // their connection stays open: they're back on the join screen and may join again
            io.emit('lobby_state_sync', lobbySnapshot());
        });

        socket.on('chat_msg', (msg) => {
            const player = state.players[socket.id];
            const clean = lobby.sanitizeChat(msg);
            if (!player || !clean || !allow('chat', 5, 2)) return;
            io.emit('chat_msg', { from: socket.id, username: player.username, color: player.color, msg: clean }); // from: a player, never SYSTEM
        });

        socket.on('toggle_ready', (isReady) => {
            if (state.status !== 'LOBBY' || !state.players[socket.id]) return;
            state.players[socket.id].isReady = !!isReady;
            io.emit('player_ready_sync', { id: socket.id, isReady: !!isReady });
        });

        // The lobby builds and compiles the selected track ahead of the start (game3d.js lobbyPrebuild): same data as game_init
        // (~260 KB each: a couple, then one a second; a flood froze the server for everyone)
        socket.on('track_data', (id, ack) => { if (typeof ack === 'function') ack(allow('track', 2, 1) && Object.hasOwn(TRACKS, id) ? TRACKS[id] : null); });
        socket.on('update_settings', (settings) => {
            if (socket.id !== state.hostId || state.status !== 'LOBBY') return;
            state.settings = lobby.sanitizeSettings(state.settings, settings, Track.TRACK_IDS);
            io.emit('settings_updated', state.settings);
            for (const p of Object.values(state.players)) p.assist = lobby.effectiveAssist(state.settings, p.ownAssist ?? p.assist);
            io.emit('lobby_state_sync', lobbySnapshot());
        });

        socket.on('start_game', () => {
            if (socket.id !== state.hostId || state.status !== 'LOBBY') return;

            const notReady = Object.values(state.players)
                .some(p => p.id !== state.hostId && !p.isReady && !p.isSpectating);
            if (notReady) {
                socket.emit('chat_msg', { username: 'SYSTEM', color: '#ff0000', msg: 'Not all players are ready!' });
                return;
            }

            const { racers, overflow } = lobby.pickRacers(state.players);
            overflow.forEach((p) => { p.isSpectating = true; });
            if (overflow.length) io.emit('lobby_state_sync', lobbySnapshot());

            state.bots = state.settings.aiDrivers ? fillGrid(racers, state.settings.aiLevel, Date.now(), Math.min(22, racers.length + (state.settings.aiCount ?? 21))) : [];
            const grid = racers.concat(state.bots);
            if (state.settings.qualifying) startQuali(io, grid);
            else startRace(io, grid);
        });

        // "Box, box": the driver calls (or cancels) their pit stop
        socket.on('box_call', (d) => {
            if (gameInstance && d && typeof d.on === 'boolean') gameInstance.setBoxCall(socket.id, d.on);
        });

        socket.on('set_compound', (c) => {
            const player = state.players[socket.id];
            if (!player) return;
            player.compound = lobby.sanitizeCompound(c); // start compound for the next session
            if (allow('lobby', 10, 5)) io.emit('lobby_state_sync', lobbySnapshot()); // the change always lands, its broadcast is limited
        });

        socket.on('tyre_next', (c) => gameInstance?.setNextCompound(socket.id, c));

        socket.on('set_assist', (assist) => {
            const player = state.players[socket.id];
            if (!player) return;
            player.ownAssist = lobby.sanitizeAssist(assist);
            player.assist = lobby.effectiveAssist(state.settings, player.ownAssist); // fixed by the host: unchanged
            const car = gameInstance?.players[socket.id];
            if (car) car.assist = player.assist; // takes effect on the next tick
            if (allow('lobby', 10, 5)) io.emit('lobby_state_sync', lobbySnapshot()); // (Q pressed fast mid-race: every press counts)
        });

        socket.on('net_ping', (t, ack) => { if (typeof ack === 'function') ack(t); }); // RTT for the stats overlay (TCP link)

        socket.on('input', (inputData) => {
            // Fallback while the UDP channel isn't open. Accepted in every session phase; a frozen race keeps it until lights out
            if (net.hasOpenChannel(socket.id)) return;
            applyInputLater(socket.id, inputData);
        });

        // Every 2 s from each browser: its view of the link, logged with the server's view of this driver's inputs
        socket.on('latency_telemetry', (data) => {
            const player = state.players[socket.id], d = netlog.sanitizeTelemetry(data), now = Date.now();
            if (!player || !d || now - lastTelemetry < 1000) return; // drivers only; a flooding client can't flood the log
            lastTelemetry = now;
            const car = gameInstance?.players[socket.id], f = (v, u = '') => (v === null ? '?' : `${Math.round(v * 10) / 10}${u}`);
            netlog.log(`[NET] ${player.username} (${socket.id}) | ${d.link} ping ${f(d.rttMs, 'ms')} jitter ${f(d.jitterMs, 'ms')} ` +
                `loss ${f(d.lossPct, '%')} delay ${f(d.delayMs, 'ms')} predErr ${f(d.predErrCm, 'cm')} fps ${f(d.fps)}` +
                (car ? ` | late inputs ${car.starveLast ?? 0}/s re-syncs ${car.realigns || 0}` : ''));
        });

        // A correction the driver saw (game3d.js reportGlitch): where on the lap and what led to it
        socket.on('glitch', (data) => {
            const player = state.players[socket.id], d = netlog.sanitizeGlitch(data), car = gameInstance?.players[socket.id];
            if (!player || !d || !gameInstance || !allow('glitch', 4, 2)) return;
            const t = gameInstance.track, f = (v, u = '', k = 10) => (v === null ? '?' : `${Math.round(v * k) / k}${u}`);
            let lap = null;
            if (d.x !== null && d.y !== null) { const n = Physics.nearestOnTrack(d.x, d.y, t), total = t.cum[t.path.length]; lap = ((((t.cum[n.i] - t.startS) % total) + total) % total) / t.scale; }
            netlog.log(`[GLITCH] ${player.username} (${socket.id}) | ${t.id} lap ${f(lap, ' m', 1)} | ${d.kind === 'stall' ? 'frame stall' : `correction ${f(d.errM, ' m', 100)} (${f(d.alongM, ' m along', 100)})`} ` +
                `at ${f(d.kmh, ' km/h', 1)} | server cushion ${f(d.slack, '', 1)} unanswered inputs ${f(d.pending, '', 1)} (peak ${f(d.peakPending, '', 1)}) frame ${f(d.frameMs, ' ms', 1)} packet gap ${f(d.gapMs, ' ms', 1)}` +
                (car ? ` | late inputs ${car.starveLast ?? 0}/s re-syncs ${car.realigns || 0}` : ''));
        });

        socket.on('world_drawn', () => drawn(socket.id));

        socket.on('disconnect', () => {
            if (--lim.conns === 0) limits.delete(addr);
            drawn(socket.id); // no one waits for a browser that left
            console.log(`Player disconnected: ${socket.id}`);
            netlog.log(`[DISCONNECT] ${state.players[socket.id]?.username ?? 'visitor'} (${socket.id})`);
            net.cleanup(socket.id);
            delete sockets[socket.id];
            removePlayer(io, socket.id);
        });
    });
}

function startQuali(io, racers) {
    setStatus(io, 'QUALIFYING');
    gameInstance?.dispose(); // the session it replaces: its ticker and physics world
    gameInstance = new Game(io, racers, TRACKS[state.settings.trackId], state.settings, (results) => {
        setStatus(io, 'QUALI_RESULTS');
        io.emit('quali_results', results.map((r, i) => ({ id: r.id, bestLap: r.bestLap, position: i + 1, segment: r.segment, time: r.time })));
        io.emit('session', { phase: 'QUALI_RESULTS', endsInMs: RESULTS_MS });
        later(() => {
            // Drivers who left during the results screen aren't on the grid
            const grid = results.map((r) => driverById(r.id)).filter(Boolean);
            startRace(io, grid);
        }, RESULTS_MS);
    }, 'quali', net);
    gameInstance.start();
}

function startRace(io, grid) {
    setStatus(io, 'COUNTDOWN');
    gameInstance?.dispose(); // the session it replaces (qualifying, or a restarted race): its ticker and physics world
    const race = new Game(io, grid, TRACKS[state.settings.trackId], state.settings, () => finishRace(io), 'race', net);
    gameInstance = race;

    // The lights wait for every driver's browser to draw the grid: a slow laptop building the track missed the start
    const lights = () => {
        onAllDrawn = null;
        if (gameInstance !== race) return;
        for (let n = 1; n <= 5; n++) later(() => { if (gameInstance === race) io.emit('lights', { count: n }); }, n * 1000);
        later(() => {
            if (gameInstance !== race) return; // race already ended (e.g. its grid emptied)
            io.emit('lights', { count: 0 });
            race.release();
            setStatus(io, 'RACE');
            io.emit('session', { phase: 'RACE', endsInMs: null });
        }, 5000 + 500 + Math.random() * 2000);
    };
    // Then the formation lap (host setting, humans on the grid): one untimed lap while every browser finishes loading,
    // back onto the grid slots, and the lights once Game says the grid has formed
    const go = () => {
        onAllDrawn = null;
        if (gameInstance !== race) return;
        if (!race.wantsFormation) return lights();
        setStatus(io, 'FORMATION');
        race.onFormationDone = () => { if (gameInstance === race) { setStatus(io, 'COUNTDOWN'); lights(); } };
        race.startFormation();
        io.emit('formation', { phase: 'start' });
    };
    notDrawn = new Set(grid.map((p) => p.id).filter((id) => sockets[id]));
    onAllDrawn = go;
    race.start(); // cars are drawn on the grid, frozen until lights out; game_init asks each browser to draw them
    if (onAllDrawn !== go) return; // every browser has drawn already
    if (!notDrawn.size) go(); // bots only
    else later(() => onAllDrawn === go && go(), DRAWN_WAIT_MS);
}

function finishRace(io) {
    clearTimers(); // pending lights must not fire after the race is over
    setStatus(io, 'FINISHED');
    later(() => {
        state.status = 'LOBBY';
        for (const id in state.players) {
            state.players[id].isReady = false;
            state.players[id].isSpectating = false;
        }
        state.bots = [];
        io.emit('lobby_state_sync', lobbySnapshot());
        gameInstance = null;
    }, FINISH_MS);
}

module.exports = setupSocketManager;
