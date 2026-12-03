const test = require('node:test');
const assert = require('node:assert');
const { encodeFast, decodeFast, saneFast, staleFormat } = require('../public/js/netcodec.js');

test('binary fast update round-trips every field within its rounding', () => {
    // ... and format 2's rigid body: height, tilt (quaternion x y z), vertical speed, spin
    const e = [3, 12345.6, -40000.2, 7.1234, 512.3, -0.4567, 45, -300.1, 255.4, 0.15, 98765, 0.4321, 2, 3.4, -1, 431.7, 0.0123, -0.7071, 0.05, -2.37, 0.412, -1.5, 3.25];
    const pkt = { s: 123456, t: 4567.891, g: 4500.123, c: [e, [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, -1, 0, 0, 0]] };
    const out = decodeFast(encodeFast(pkt));
    assert.strictEqual(out.s, 123456);
    assert.strictEqual(out.t, 4567.891);
    assert.strictEqual(out.g, 4500.123);
    const tol = [0, 0.01, 0.01, 1e-5, 0.05, 1e-4, 0, 0.05, 0.05, 1e-3, 0, 2e-5, 0, 0.05, 0, 1e-4, 4e-5, 4e-5, 4e-5, 0.005, 1e-3, 1e-3, 1e-3];
    out.c[0].forEach((v, i) => assert.ok(Math.abs(v - e[i]) <= tol[i], `field ${i}: ${v} vs ${e[i]}`));
    assert.strictEqual(out.c[1][10], -1, 'no input applied yet');
    assert.strictEqual(out.c[1][14], 0, 'slack defaults to 0');
});

test('a full 22-car grid fits one UDP datagram, a Node Buffer decodes too, junk does not', () => {
    const car = (i) => [i, 1, 2, 3, 4, 0.1, 0, 5, 6, 0, i, 0, 0, 0, 1, 30, 0, 0.01, 0, 0, 0, 0.1, 0];
    const bin = encodeFast({ s: 1, t: 1, g: 1, c: Array.from({ length: 22 }, (_, i) => car(i)) });
    assert.ok(bin.byteLength <= 1200, `${bin.byteLength} bytes`);
    assert.strictEqual(decodeFast(Buffer.from(bin)).c.length, 22);
    assert.strictEqual(decodeFast(new ArrayBuffer(3)), null);
    assert.strictEqual(decodeFast(Buffer.from('{"type":"PONG"}')), null);
});

// Hostile or stale packets: never throw, never hang. A format 2 packet (a server or client from before the float32
// height) decodes to null rather than misreading every field after the height
test('random bytes and an older format never throw, finish fast, and decode only when well formed', { timeout: 5000 }, () => {
    const car = [1, 1, 2, 3, 4, 0.1, 0, 5, 6, 0, 1, 0, 0, 0, 1, 30, 0, 0.01, 0, 0, 0, 0.1, 0];
    const good = new Uint8Array(encodeFast({ s: 1, t: 1, g: 1, c: [car] }));
    const old = good.slice(); old[0] = 2;
    assert.strictEqual(decodeFast(old.buffer), null);
    let seed = 7;
    const rnd = () => ((seed = (seed * 1103515245 + 12345) >>> 0) / 2 ** 32);
    const t0 = Date.now();
    for (let k = 0; k < 20000; k++) {
        const b = new Uint8Array(Math.floor(rnd() * 400));
        for (let i = 0; i < b.length; i++) b[i] = rnd() * 256;
        if (b.length && rnd() < 0.5) b[0] = 3; // past the version check: the length checks must hold
        const out = decodeFast(b.buffer);
        if (out) assert.ok(out.c.length === b[21] && b.length >= 22 + 52 * b[21]);
    }
    assert.ok(Date.now() - t0 < 2000, `${Date.now() - t0} ms`);
});

test('a packet carrying NaN or Infinity in a float field is dropped', () => {
    const e = [1, 10, 20, 0.5, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1.2, 0, 0, 0, 0, 0, 0, 0];
    const good = Buffer.from(encodeFast({ s: 1, t: 1, g: 1, c: [e] }));
    assert.ok(decodeFast(good));
    const car = good.length - 52;
    for (const off of [4, 8, 12, 34]) for (const bad of [NaN, Infinity, -Infinity]) {
        const b = Buffer.from(good);
        b.writeFloatLE(bad, car + off);
        assert.strictEqual(decodeFast(b), null, `offset ${off} = ${bad}`);
    }
});

test('plain-object packets pass the same finite check as binary ones', () => {
    const car = [1, 10, 20, 0.5, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1.2];
    assert.ok(saneFast({ s: 1, c: [car] }));
    for (const i of [1, 2, 3, 15]) for (const bad of [NaN, Infinity, '5', null]) {
        const c = car.slice(); c[i] = bad;
        assert.strictEqual(saneFast({ s: 1, c: [c] }), false, `index ${i} = ${bad}`);
    }
    for (const bad of [null, {}, { c: 'x' }, { c: [null] }, { c: [[]] }]) assert.strictEqual(saneFast(bad), false);
});

test('a binary packet of another format is told apart from a corrupt one', () => {
    const good = Buffer.from(encodeFast({ s: 1, t: 1, g: 1, c: [] }));
    assert.strictEqual(staleFormat(good), false);
    const old = Buffer.from(good); old[0] = 2;
    assert.strictEqual(staleFormat(old), true);
    assert.strictEqual(staleFormat(new ArrayBuffer(0)), false);
});
