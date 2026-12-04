// The steward card: every verdict in plain words, with one tip on what to do next time (pure; node-tested)
const LINE_TIP = 'Keep two wheels inside the white line';
export function stewardText(e) {
    switch (e.kind) {
        case 'collision': return e.off
            ? { head: `+${e.add} s · You pushed ${e.victim} off`, tip: 'Leave a car\'s width on corner exits', tone: 'bad' }
            : { head: `+${e.add} s · You hit ${e.victim}`, tip: 'Brake earlier when following — leave a car\'s length', tone: 'bad' };
        case 'hit': return { head: `Hit by ${e.by} · +${e.add} s to ${e.by}`, tip: 'Not your fault — no penalty for you', tone: 'good' };
        case 'incident': return { head: 'Racing incident · no penalty', tip: `Contact with ${e.with} — not clear enough to blame either driver`, tone: 'info' };
        case 'warning': return { head: `Corner cut · warning ${e.count}/${e.of}`, tip: LINE_TIP, tone: 'warn' };
        case 'flag': return { head: 'Black & white flag', tip: 'Next corner cut = +5 s', tone: 'warn' };
        case 'penalty': return { head: `+${e.add} s · Corner cut`, tip: LINE_TIP, tone: 'bad' };
        case 'wide': return { head: 'Wide · lap time not counted', tip: '', tone: 'muted' };
        case 'jump': return { head: `Jump start · +${e.add} s`, tip: 'Wait for all five lights to go out', tone: 'bad' };
        case 'formation_pass': return { head: 'No overtaking on the formation lap', tip: `Let ${e.with} back past`, tone: 'warn' };
        case 'rc_penalty': return { head: `+${e.add} s · ${e.why[0].toUpperCase()}${e.why.slice(1)}`, tip: 'Race control decision', tone: 'bad' };
        case 'damage': return e.what === 'retired' ? { head: 'Car out · too much damage', tip: 'The marshals will recover it', tone: 'bad' }
            : { head: `Damage · ${e.what}`, tip: e.what === 'puncture' ? 'Box this lap for new tyres' : 'Less grip and downforce: brake earlier', tone: 'warn' };
        case 'blue': return { head: 'Blue flag', tip: `Let ${e.by} through: lift on the straight, keep your line`, tone: 'info' };
        case 'deleted': return { head: 'Lap deleted · track limits', tip: LINE_TIP, tone: 'warn' };
        default: return null;
    }
}

// The board that stays up while it applies (FIA: Safety Car and VSC boards, red, blue, yellow at the post I'm passing)
// mode: race control's; post: my post's flag (0 none, 1 yellow, 2 double, 3 green); me: my car (vscDelta, blueFor)
export function rcBoard(mode, post, me) {
    if (mode === 'red') return { head: 'RED FLAG', sub: 'Slow down · restart from the grid', tone: 'red' };
    if (mode === 'restart') return { head: 'RACE RESUMPTION', sub: 'Standing start · watch the lights', tone: 'red' };
    if (mode === 'sc') return { head: 'SAFETY CAR', sub: 'No overtaking · close up', tone: 'sc' };
    if (mode === 'scIn') return { head: 'SAFETY CAR IN THIS LAP', sub: 'No overtaking before the line', tone: 'sc' };
    if (mode === 'vsc' || mode === 'vscEnding') {
        const d = me?.vscDelta;
        const delta = typeof d === 'number' ? `Delta ${d >= 0 ? '+' : '−'}${Math.abs(d).toFixed(1)} s${d < -0.5 ? ' · SLOW DOWN' : ''}` : '';
        return { head: mode === 'vsc' ? 'VIRTUAL SAFETY CAR' : 'VSC ENDING', sub: delta, tone: typeof d === 'number' && d < 0 ? 'red' : 'sc' };
    }
    if (me?.blueFor) return { head: 'BLUE FLAG', sub: 'Let the faster car through', tone: 'blue' };
    if (post === 2) return { head: 'DOUBLE YELLOW', sub: 'Slow down · no overtaking · be prepared to stop', tone: 'yellow' };
    if (post === 1) return { head: 'YELLOW FLAG', sub: 'Slow down · no overtaking', tone: 'yellow' };
    return null;
}
