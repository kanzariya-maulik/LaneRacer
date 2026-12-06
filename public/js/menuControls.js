// Game-menu controls over the lobby's native form fields (index.html, app.js): a select with two choices becomes a pair of
// toggle tiles, a longer select an arrow selector (‹ value ›, Left / Right keys), a number input a stepper. The native
// field stays the source of truth, hidden: every pick sets its value and fires its 'change' (app.js listens there), and
// a value or disabled flag set from script redraws the control (the field's own setters are wrapped)
(function () {
    const SEL = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value');
    const NUM = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');
    const DIS = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'disabled') || Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'disabled');
    const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
    const chevron = (d) => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${d}"/></svg>`;

    function watch(field, desc, render) { // script sets of value / disabled redraw the control
        Object.defineProperty(field, 'value', { configurable: true, get() { return desc.get.call(this); }, set(v) { desc.set.call(this, v); render(); } });
        const dis = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), 'disabled') || DIS;
        Object.defineProperty(field, 'disabled', { configurable: true, get() { return dis.get.call(this); }, set(v) { dis.set.call(this, v); render(); } });
    }
    function commit(field, v) {
        if (field.disabled || String(field.value) === String(v)) return;
        field.value = v;
        field.dispatchEvent(new Event('change', { bubbles: true }));
    }

    // Two choices: both on show, the current one lit
    function tiles(field) {
        const box = el('div', 'mc-tiles');
        box.setAttribute('role', 'radiogroup');
        const buttons = [...field.options].map((o) => {
            const b = el('button', 'mc-tile', o.dataset.short || o.textContent);
            b.type = 'button';
            b.setAttribute('role', 'radio');
            b.dataset.v = o.value;
            b.addEventListener('click', () => commit(field, o.value));
            box.append(b);
            return [b, o];
        });
        const render = () => buttons.forEach(([b, o]) => { const on = o.value === SEL.get.call(field); b.classList.toggle('on', on); b.setAttribute('aria-checked', on); b.disabled = field.disabled; b.tabIndex = on ? 0 : -1; });
        box.addEventListener('keydown', (e) => {
            if (!['ArrowLeft', 'ArrowRight'].includes(e.key)) return;
            e.preventDefault();
            const i = (field.selectedIndex + (e.key === 'ArrowRight' ? 1 : -1) + field.options.length) % field.options.length;
            commit(field, field.options[i].value);
            buttons[field.selectedIndex]?.[0].focus();
        });
        return { node: box, render, desc: SEL };
    }

    // A list or a number: ‹ value ›, the value centred; Left / Right on the control step it (a list wraps, a number clamps)
    function arrows(field, isNumber) {
        const box = el('div', 'mc-arrows');
        box.tabIndex = 0;
        box.setAttribute('role', 'spinbutton');
        const prev = el('button', 'mc-step'), next = el('button', 'mc-step'), out = el('span', 'mc-value');
        prev.type = next.type = 'button';
        prev.tabIndex = next.tabIndex = -1;
        prev.innerHTML = chevron(isNumber ? 'M6 12h12' : 'M15 5l-7 7 7 7'); next.innerHTML = chevron(isNumber ? 'M6 12h12M12 6v12' : 'M9 5l7 7-7 7'); // a quantity: minus / plus
        prev.setAttribute('aria-label', isNumber ? 'Less' : 'Previous'); next.setAttribute('aria-label', isNumber ? 'More' : 'Next');
        const meter = field.dataset.meter != null ? el('span', 'mc-meter') : null; // AI level and the like: filled bars
        const label = el('span', 'mc-text');
        out.append(...(meter ? [meter] : []), label);
        box.append(prev, out, next);
        const unit = field.dataset.unit || '';
        const step = (dir) => {
            if (isNumber) {
                const min = +field.min || 0, max = +field.max || Infinity, s = +field.step || 1, v = +NUM.get.call(field) || min;
                commit(field, +Math.min(max, Math.max(min, v + dir * s)).toFixed(4)); // toFixed: 0.1 steps stay 0.1
            } else commit(field, field.options[(field.selectedIndex + dir + field.options.length) % field.options.length].value);
        };
        prev.addEventListener('click', () => step(-1));
        next.addEventListener('click', () => step(1));
        box.addEventListener('keydown', (e) => {
            if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { e.preventDefault(); e.stopPropagation(); step(e.key === 'ArrowRight' ? 1 : -1); }
        });
        const render = () => {
            const off = field.disabled;
            if (isNumber) {
                const v = +NUM.get.call(field);
                label.textContent = unit ? `${v} ${v === 1 ? unit.replace(/s$/, '') : unit}` : String(v);
                prev.disabled = off || v <= (+field.min || 0); next.disabled = off || v >= (+field.max || Infinity);
                box.setAttribute('aria-valuenow', v);
            } else {
                const o = field.options[field.selectedIndex];
                label.textContent = o ? (o.dataset.short || o.textContent) : '';
                prev.disabled = next.disabled = off;
                box.setAttribute('aria-valuetext', label.textContent);
                if (meter) meter.replaceChildren(...[...field.options].map((_, k) => el('i', k <= field.selectedIndex ? 'on' : '')));
            }
            box.classList.toggle('off', off);
            box.tabIndex = off ? -1 : 0;
        };
        return { node: box, render, desc: isNumber ? NUM : SEL };
    }

    const made = new Set();
    function enhance(root) {
        for (const field of root.querySelectorAll('select:not([data-mc]), input[type="number"]:not([data-mc])')) {
            field.dataset.mc = '1';
            const isNumber = field.tagName === 'INPUT';
            const c = isNumber ? arrows(field, true) : field.options.length === 2 ? tiles(field) : arrows(field, false);
            const name = field.closest('label')?.firstChild?.textContent?.trim() || field.getAttribute('aria-label') || '';
            c.node.setAttribute('aria-label', name);
            const label = field.closest('label');
            if (field.title && label?.closest('.setup-page')) label.insertBefore(el('small', 'mc-note', field.title), field); // the race setup explains each rule
            else if (field.title) c.node.title = field.title;
            field.classList.add('mc-native');
            field.tabIndex = -1;
            field.setAttribute('aria-hidden', 'true');
            field.after(c.node);
            watch(field, c.desc, c.render);
            field.addEventListener('change', c.render);
            c.render();
            made.add(c);
        }
    }
    window.menuControls = { enhance, refresh: () => made.forEach((c) => c.render()) };
})();
