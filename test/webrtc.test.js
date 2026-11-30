const { test } = require('node:test');
const assert = require('node:assert');
const net = require('../src/webrtcManager');

test('UDP fallback goes over Socket.IO only to sockets without an open channel', () => {
    const got = [];
    const sock = (id) => ({ id, volatile: { emit: (ev) => got.push([id, ev]) } });
    const io = { sockets: { sockets: new Map([['udp', sock('udp')], ['tcp', sock('tcp')], ['visitor', sock('visitor')]]) },
        volatile: { emit: () => got.push(['ALL', 'game_state']) } };
    const sent = [];
    net.peers = { udp: { isOpen: true, dc: { isOpen: () => true, sendMessageBinary: (m) => sent.push(m) } }, tcp: { isOpen: false, dc: null } };
    net.broadcastGameState({ s: 1, t: 0, c: [] }, io);
    assert.strictEqual(sent.length, 1, 'UDP peer gets it over the DataChannel');
    assert.strictEqual(require('../public/js/netcodec.js').decodeFast(sent[0]).s, 1, 'as the binary fast update');
    assert.deepStrictEqual(got.sort(), [['tcp', 'game_state'], ['visitor', 'game_state']], 'no broadcast to everyone');
    net.peers = {};
});

test('a UDP channel that has gone quiet (WiFi roam) counts as down: Socket.IO takes over both ways', () => {
    const got = [];
    const io = { sockets: { sockets: new Map([['quiet', { id: 'quiet', volatile: { emit: (ev) => got.push(ev) } }]]) } };
    const sent = [];
    net.peers = { quiet: { isOpen: true, lastRx: Date.now() - 2000, dc: { isOpen: () => true, sendMessageBinary: (m) => sent.push(m) } } };
    net.broadcastGameState({ s: 1, t: 0, c: [] }, io);
    assert.deepStrictEqual(got, ['game_state'], 'falls back to Socket.IO');
    assert.strictEqual(net.hasOpenChannel('quiet'), false, 'so its Socket.IO inputs are accepted');
    net.peers.quiet.lastRx = Date.now();
    assert.strictEqual(net.hasOpenChannel('quiet'), true);
    net.peers = {};
});

test('a send on a channel closed under us (PONG, UDP_READY, state) never throws: libdatachannel aborted the server', () => {
    const ndc = require('node-datachannel'), Real = ndc.PeerConnection;
    const closed = () => { throw new Error('libdatachannel error while sending data channel message: DataChannel is closed'); };
    let dc;
    ndc.PeerConnection = class {
        onLocalDescription() {} onLocalCandidate() {}
        createDataChannel() {
            dc = { cb: {}, isOpen: () => true, sendMessage: closed, sendMessageBinary: closed };
            for (const k of ['onOpen', 'onClosed', 'onError', 'onMessage']) dc[k] = (f) => (dc.cb[k] = f);
            return dc;
        }
    };
    try {
        const socket = { id: 'x', on() {}, emit() {} };
        net.setupPeer(socket, () => {});
        assert.doesNotThrow(() => dc.cb.onOpen(), 'UDP_READY');
        assert.doesNotThrow(() => dc.cb.onMessage(JSON.stringify({ type: 'PING', clientTime: 1 })), 'PONG');
        assert.strictEqual(net.peers.x.isOpen, false, 'the failed send marks the channel down');
        net.peers.x.isOpen = true;
        assert.doesNotThrow(() => net.broadcastGameState({ s: 1, t: 0, c: [] }, null), 'state');
    } finally {
        ndc.PeerConnection = Real;
        net.peers = {};
    }
});
