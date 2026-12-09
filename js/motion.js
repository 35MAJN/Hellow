/**
 * Motion layer: style switching, EEG title intro, scroll reveal, text decode,
 * magnetic buttons, pointer light, and the DVSI diagram.
 * Mohammadali Javadinasab | Portfolio
 * Plain ES2018, no dependencies.
 */
(function () {
    'use strict';

    const root = document.documentElement;
    const reduceMQ = window.matchMedia('(prefers-reduced-motion: reduce)');
    const fineMQ = window.matchMedia('(pointer: fine)');
    const reduced = () => reduceMQ.matches;
    const isCinema = () => root.dataset.style === 'cinema';
    const isDark = () => root.getAttribute('data-theme') === 'dark';
    const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
    const clamp01 = (v) => clamp(v, 0, 1);
    const easeInOutCubic = (t) => t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    const brain = () => window.Brain || null;

    /* ===================================================== 1. STYLE SWITCH */
    let current = isCinema() ? 'cinema' : 'paper';
    let switching = false;

    function syncPressed() {
        document.querySelectorAll('.style-switch [data-style-set]').forEach((b) => {
            b.setAttribute('aria-pressed', b.getAttribute('data-style-set') === current ? 'true' : 'false');
        });
    }

    function apply(next) {
        root.dataset.style = next;
        current = next;
        syncPressed();
        document.dispatchEvent(new CustomEvent('stylechange', { detail: { style: next } }));
    }

    async function setStyle(next, origin) {
        if ((next !== 'paper' && next !== 'cinema') || next === current || switching) return;
        switching = true;
        try { localStorage.setItem('style', next); } catch (e) { /* ignore */ }

        if (reduced()) {
            apply(next);
            switching = false;
            return;
        }

        const x = origin && typeof origin.x === 'number' ? origin.x : window.innerWidth / 2;
        const y = origin && typeof origin.y === 'number' ? origin.y : 0;
        root.style.setProperty('--vt-x', x + 'px');
        root.style.setProperty('--vt-y', y + 'px');

        const b = brain();
        if (b && b.snap) b.snap();
        await sleep(380);

        if (document.startViewTransition) {
            const vt = document.startViewTransition(() => apply(next));
            if (b && b.reassemble) vt.updateCallbackDone.then(() => b.reassemble()).catch(() => {});
            if (next === 'cinema') vt.ready.then(() => sleep(500)).then(runEegIntro).catch(() => {});
            try { await vt.finished; } catch (e) { /* ignore */ }
        } else {
            const body = document.body;
            body.style.transition = 'opacity 150ms ease';
            body.style.opacity = '0';
            await sleep(160);
            apply(next);
            body.style.opacity = '1';
            await sleep(160);
            body.style.transition = '';
            body.style.opacity = '';
            if (b && b.reassemble) b.reassemble();
            if (next === 'cinema') runEegIntro();
        }
        switching = false;
    }

    document.addEventListener('click', (e) => {
        const btn = e.target.closest && e.target.closest('[data-style-set]');
        if (!btn) return;
        let x = e.clientX, y = e.clientY;
        if (!x && !y) {
            const r = btn.getBoundingClientRect();
            x = r.left + r.width / 2; y = r.top + r.height / 2;
        }
        setStyle(btn.getAttribute('data-style-set'), { x, y });
    });
    document.addEventListener('stylechange', (e) => {
        if (e.detail && e.detail.style) current = e.detail.style;
        syncPressed();
    });
    syncPressed();

    window.SiteMotion = { setStyle };

    /* ================================================== 2. EEG TITLE INTRO */
    let eegRunning = false;
    let eegToken = 0;

    function sampleTargets(name, w, h, pad, wanted) {
        const cs = getComputedStyle(name);
        const off = document.createElement('canvas');
        off.width = Math.ceil(w); off.height = Math.ceil(h);
        const c = off.getContext('2d', { willReadFrequently: true });
        const fs = parseFloat(cs.fontSize) || 48;
        let lh = parseFloat(cs.lineHeight);
        if (!isFinite(lh)) lh = fs * 1.15;
        c.font = cs.fontStyle + ' ' + cs.fontWeight + ' ' + cs.fontSize + ' ' + cs.fontFamily;
        if ('letterSpacing' in c && cs.letterSpacing !== 'normal') c.letterSpacing = cs.letterSpacing;
        c.fillStyle = '#000';
        c.textBaseline = 'middle';
        let text = (name.textContent || '').trim().replace(/\s+/g, ' ');
        if (cs.textTransform === 'uppercase') text = text.toUpperCase();
        const maxW = name.getBoundingClientRect().width;
        const words = text.split(' ');
        const lines = [];
        let line = '';
        words.forEach((wd) => {
            const test = line ? line + ' ' + wd : wd;
            if (line && c.measureText(test).width > maxW + 1) { lines.push(line); line = wd; } else line = test;
        });
        if (line) lines.push(line);
        const center = cs.textAlign === 'center';
        lines.forEach((ln, i) => {
            const lw = c.measureText(ln).width;
            const x = pad + (center ? (maxW - lw) / 2 : 0);
            c.fillText(ln, x, pad + i * lh + lh / 2);
        });
        const data = c.getImageData(0, 0, off.width, off.height).data;
        const pts = [];
        for (let y = 0; y < off.height; y += 2) {
            for (let x = 0; x < off.width; x += 2) {
                if (data[(y * off.width + x) * 4 + 3] > 128) pts.push(x, y);
            }
        }
        const n = pts.length / 2;
        const take = Math.min(wanted, n);
        const out = [];
        // random selection without replacement (partial Fisher-Yates over indices)
        const idx = new Uint32Array(n);
        for (let i = 0; i < n; i++) idx[i] = i;
        for (let i = 0; i < take; i++) {
            const j = i + Math.floor(Math.random() * (n - i));
            const t = idx[i]; idx[i] = idx[j]; idx[j] = t;
            out.push([pts[idx[i] * 2] + Math.random() * 2, pts[idx[i] * 2 + 1] + Math.random() * 2]);
        }
        return out;
    }

    function traceY(c, x, t, H) {
        const base = H * (0.14 + c * 0.145);
        const amp = H * 0.045;
        const u = x + t * 140;
        let y = Math.sin(u * 0.021 + c * 1.7) + 0.55 * Math.sin(u * 0.047 + c * 2.3) + 0.3 * Math.sin(u * 0.113 + c * 0.9);
        const ph = ((u + c * 131) % 470 + 470) % 470 / 470;
        let spike = 0;
        if (ph < 0.07) spike = Math.sin(ph / 0.07 * Math.PI * 2) * (1 - ph / 0.07) * 2.6;
        return base + (y * 0.6 + spike) * amp;
    }

    async function runEegIntro() {
        if (eegRunning || !isCinema() || reduced()) return;
        const cv = document.getElementById('eeg-title-canvas');
        const hero = document.getElementById('hero');
        const name = hero && hero.querySelector('.hero-name');
        if (!cv || !hero || !name) return;
        if (window.scrollY > window.innerHeight * 0.8) return;
        eegRunning = true;
        const token = ++eegToken;
        try { if (document.fonts && document.fonts.ready) await document.fonts.ready; } catch (e) { /* ignore */ }
        if (!isCinema() || token !== eegToken) { eegRunning = false; return; }

        const pad = 40;
        const hr = hero.getBoundingClientRect();
        const nr = name.getBoundingClientRect();
        const W = Math.ceil(nr.width + pad * 2), H = Math.ceil(nr.height + pad * 2);
        if (W < 80 || H < 40) { eegRunning = false; return; }
        const mobile = window.innerWidth <= 768;
        const targets = sampleTargets(name, W, H, pad, mobile ? 800 : 1600);
        if (!targets.length) { eegRunning = false; return; }

        const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
        cv.style.position = 'absolute';
        cv.style.left = (nr.left - hr.left - pad) + 'px';
        cv.style.top = (nr.top - hr.top - pad) + 'px';
        cv.style.width = W + 'px';
        cv.style.height = H + 'px';
        cv.style.opacity = '1';
        cv.style.display = 'block';
        cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr);
        const ctx = cv.getContext('2d');
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

        const dark = isDark();
        const BINS = 12;
        const colors = [];
        for (let i = 0; i < BINS; i++) {
            const k = i / (BINS - 1);
            if (dark) colors.push('hsl(' + Math.round(188 + (262 - 188) * k) + ',90%,' + Math.round(64 + 4 * k) + '%)');
            else colors.push('hsl(' + Math.round(226 + (244 - 226) * k) + ',80%,' + Math.round(42 - 8 * k) + '%)');
        }
        const parts = targets.map((tg, i) => ({
            c: i % 6,
            sx: Math.random() * W,
            tx: tg[0], ty: tg[1],
            d: (tg[0] / W) * 0.5 + Math.random() * 0.06,
            bin: Math.min(BINS - 1, Math.floor(tg[0] / W * BINS))
        }));

        root.classList.add('eeg-intro');
        const t0 = performance.now();
        let textBack = false;

        const finish = () => {
            ctx.clearRect(0, 0, W, H);
            cv.style.opacity = '0';
            root.classList.remove('eeg-intro');
            eegRunning = false;
        };
        const onResize = () => { eegToken++; };
        window.addEventListener('resize', onResize, { once: true });

        const frame = (now) => {
            if (token !== eegToken || !isCinema()) { window.removeEventListener('resize', onResize); finish(); return; }
            const t = (now - t0) / 1000;
            ctx.clearRect(0, 0, W, H);
            const size = t < 0.8 ? 1.5 : 1.7;
            for (let b = 0; b < BINS; b++) {
                ctx.fillStyle = colors[b];
                ctx.globalAlpha = t < 2.0 ? 0.9 : 0.9;
                for (let i = 0; i < parts.length; i++) {
                    const p = parts[i];
                    if (p.bin !== b) continue;
                    const ty0 = traceY(p.c, p.sx, t, H);
                    let x = p.sx, y = ty0;
                    if (t > 0.8) {
                        const k = easeInOutCubic(clamp01((t - 0.8 - p.d) / 0.7));
                        x = p.sx + (p.tx - p.sx) * k;
                        y = ty0 + (p.ty - ty0) * k;
                    }
                    ctx.fillRect(x, y, size, size);
                }
            }
            ctx.globalAlpha = 1;
            if (t >= 2.0 && !textBack) { textBack = true; root.classList.remove('eeg-intro'); }
            if (t >= 2.0) cv.style.opacity = String(clamp01(1 - (t - 2.0) / 0.4));
            if (t < 2.4) requestAnimationFrame(frame);
            else { window.removeEventListener('resize', onResize); finish(); }
        };
        requestAnimationFrame(frame);
    }

    function startEegOnLoad() {
        const go = () => {
            if (isCinema() && !reduced()) {
                (document.fonts && document.fonts.ready ? document.fonts.ready : Promise.resolve()).then(runEegIntro);
            }
        };
        if (document.readyState === 'complete') go();
        else window.addEventListener('load', go, { once: true });
    }
    startEegOnLoad();

    /* ======================================================= 3. SCROLL REVEAL */
    function initReveal() {
        const els = Array.prototype.slice.call(document.querySelectorAll('.reveal'));
        if (!els.length) return;
        if (reduced() || !('IntersectionObserver' in window)) {
            els.forEach((el) => el.classList.add('is-in'));
            return;
        }
        root.classList.add('js-reveal');
        const vh = window.innerHeight;
        const io = new IntersectionObserver((entries) => {
            entries.forEach((en) => {
                if (en.isIntersecting) { en.target.classList.add('is-in'); io.unobserve(en.target); }
            });
        }, { rootMargin: '0px 0px -8% 0px' });
        els.forEach((el) => {
            const sibs = el.parentElement ? Array.prototype.filter.call(el.parentElement.children, (c) => c.classList.contains('reveal')) : [el];
            const idx = Math.max(0, sibs.indexOf(el));
            el.style.setProperty('--reveal-delay', Math.min(idx * 60, 240) + 'ms');
            const r = el.getBoundingClientRect();
            if (r.top < vh && r.bottom > 0) el.classList.add('is-in');
            else io.observe(el);
        });
    }

    /* ============================================================ 4. SCRAMBLE */
    function initScramble() {
        const titles = document.querySelectorAll('.section-title');
        if (!titles.length || !('IntersectionObserver' in window)) return;
        const GLYPHS = '01∿≈⌿◇▲abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ';
        const io = new IntersectionObserver((entries) => {
            entries.forEach((en) => {
                if (!en.isIntersecting) return;
                const el = en.target;
                io.unobserve(el);
                if (!isCinema() || reduced() || root.lang === 'fa') return;
                if (el.children.length || !el.firstChild || el.firstChild.nodeType !== 3) return;
                const node = el.firstChild;
                const final = node.nodeValue;
                const n = final.length;
                const start = performance.now();
                const dur = 700;
                const tick = (now) => {
                    const k = clamp01((now - start) / dur);
                    if (k >= 1) { node.nodeValue = final; return; }
                    let s = '';
                    for (let i = 0; i < n; i++) {
                        const ch = final[i];
                        if (ch === ' ' || ch === '\n' || k > (i / n) * 0.7 + 0.3) s += ch;
                        else s += GLYPHS[Math.floor(Math.random() * GLYPHS.length)];
                    }
                    node.nodeValue = s;
                    requestAnimationFrame(tick);
                };
                requestAnimationFrame(tick);
            });
        }, { threshold: 0.4 });
        titles.forEach((t) => io.observe(t));
    }

    /* ================================== 5 + 6. MAGNETIC BUTTONS / POINTER LIGHT */
    const MAG_SEL = '.magnetic, .hero-btn, .btn-siglab, .style-switch';
    let magEl = null, lastMove = null, moveRaf = 0;

    function resetMag() {
        if (magEl) { magEl.style.transform = ''; magEl = null; }
    }
    function processMove() {
        moveRaf = 0;
        const e = lastMove;
        if (!e || !fineMQ.matches || !isCinema() || reduced()) { resetMag(); return; }
        const target = e.target;
        if (!target || !target.closest) return;
        const mag = target.closest(MAG_SEL);
        if (mag !== magEl) resetMag();
        if (mag) {
            magEl = mag;
            const r = mag.getBoundingClientRect();
            const dx = clamp((e.clientX - (r.left + r.width / 2)) * 0.25, -8, 8);
            const dy = clamp((e.clientY - (r.top + r.height / 2)) * 0.25, -8, 8);
            mag.style.transform = 'translate3d(' + dx.toFixed(1) + 'px,' + dy.toFixed(1) + 'px,0)';
        }
        const card = target.closest('.glass-card');
        if (card) {
            const r = card.getBoundingClientRect();
            card.style.setProperty('--mx', (e.clientX - r.left).toFixed(0) + 'px');
            card.style.setProperty('--my', (e.clientY - r.top).toFixed(0) + 'px');
        }
    }
    document.addEventListener('pointermove', (e) => {
        if (e.pointerType && e.pointerType !== 'mouse' && e.pointerType !== 'pen') return;
        if (!isCinema() || !fineMQ.matches) return;
        lastMove = e;
        if (!moveRaf) moveRaf = requestAnimationFrame(processMove);
    }, { passive: true });
    document.addEventListener('pointerleave', resetMag, true);
    document.addEventListener('stylechange', resetMag);

    /* ============================================================ 7. DVSI GLYPH */
    function initDvsi() {
        const cv = document.getElementById('dvsi-canvas');
        if (!cv) return;
        const ctx = cv.getContext('2d');
        const parent = cv.parentElement;
        cv.style.width = '100%'; cv.style.height = '100%'; cv.style.display = 'block';
        let W = 0, H = 0, dpr = 1;
        let dots = null, bw = 1, bh = 1, minA = 0, minV = 0, centers = [];
        let visible = false, raf = 0, pulsed = false, startT = performance.now();

        function size() {
            let w = parent.clientWidth, h = parent.clientHeight;
            if (!w) w = 480;
            if (h < 40) { h = Math.round(w * 0.4); parent.style.minHeight = h + 'px'; }
            W = w; H = h;
            dpr = Math.min(window.devicePixelRatio || 1, 2);
            cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr);
            if (!raf) draw(performance.now());
        }

        fetch('/graymatter_coords.json').then((r) => r.json()).then((raw) => {
            const step = Math.max(1, Math.floor(raw.length / 900));
            const pts = [];
            for (let i = 0; i < raw.length; i += step) pts.push([raw[i][1], raw[i][2]]);
            let a0 = Infinity, a1 = -Infinity, v0 = Infinity, v1 = -Infinity;
            pts.forEach((p) => { a0 = Math.min(a0, p[0]); a1 = Math.max(a1, p[0]); v0 = Math.min(v0, p[1]); v1 = Math.max(v1, p[1]); });
            minA = a0; minV = v0; bw = a1 - a0 || 1; bh = v1 - v0 || 1;
            dots = pts.map((p) => ({ a: (p[0] - a0) / bw, v: (p[1] - v0) / bh }));
            const spots = [[0.78, 0.42], [0.5, 0.82], [0.22, 0.52], [0.58, 0.32], [0.4, 0.4]];
            centers = spots.map((s) => {
                let best = 0, bd = Infinity;
                dots.forEach((d, i) => { const dd = (d.a - s[0]) * (d.a - s[0]) + (d.v - s[1]) * (d.v - s[1]); if (dd < bd) { bd = dd; best = i; } });
                return best;
            });
            if (!raf) draw(performance.now());
        }).catch(() => {});

        function palette() {
            const cin = isCinema(), dark = isDark();
            if (cin) return { dot: dark ? '#38bdf8' : '#0369a1', a1: dark ? '#22d3ee' : '#0891b2', a2: dark ? '#fbbf24' : '#d97706', add: dark, line: dark ? '#38bdf8' : '#0284c7', base: dark ? 0.5 : 0.55 };
            return { dot: dark ? '#cbd5e1' : '#1e293b', a1: dark ? '#2dd4bf' : '#0f766e', a2: dark ? '#fb923c' : '#c2410c', add: false, line: dark ? '#94a3b8' : '#475569', base: dark ? 0.5 : 0.55 };
        }

        function draw(now) {
            if (!W) return;
            const t = reduced() ? 2.4 : (now - startT) / 1000;
            const pal = palette();
            ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
            ctx.clearRect(0, 0, W, H);
            ctx.globalCompositeOperation = pal.add ? 'lighter' : 'source-over';
            const labels = W >= 360;
            const Hp = H - (labels ? 20 : 6);
            const zl = [W * 0.02, W * 0.30], zm = [W * 0.34, W * 0.56], zr = [W * 0.60, W * 0.98];

            // ---------- LEFT: isometric 7x7x7 lattice
            const zw = zl[1] - zl[0];
            const c = Math.min(zw * 0.92 / 10.4, Hp * 0.9 / 12);
            const ox = (zl[0] + zl[1]) / 2, oy = Hp / 2 + c * 0.2;
            const P = (i, j, k) => [ox + (i - j) * c * 0.866 * 1 - 0, oy + (i + j - 6) * c * 0.5 - (k - 3) * c];
            ctx.lineWidth = 0.8; ctx.strokeStyle = pal.line; ctx.globalAlpha = 0.28;
            [[[0, 0, 6], [6, 0, 6], [6, 6, 6], [0, 6, 6]], [[6, 0, 0], [6, 6, 0], [6, 6, 6], [6, 0, 6]], [[0, 6, 0], [6, 6, 0], [6, 6, 6], [0, 6, 6]]].forEach((f) => {
                ctx.beginPath();
                f.forEach((q, n) => { const p = P(q[0], q[1], q[2]); if (n) ctx.lineTo(p[0], p[1]); else ctx.moveTo(p[0], p[1]); });
                ctx.closePath(); ctx.stroke();
            });
            const hot = [];
            ctx.fillStyle = pal.dot; ctx.globalAlpha = 0.34;
            ctx.beginPath();
            const rr = Math.max(0.9, c * 0.11);
            for (let i = 0; i < 7; i++) for (let j = 0; j < 7; j++) for (let k = 0; k < 7; k++) {
                if (i !== 6 && j !== 6 && k !== 6) continue;
                const p = P(i, j, k);
                const v = 0.5 + 0.5 * Math.sin(t * 2.2 - (i * 0.9 + j * 0.7 + (6 - k) * 0.6));
                const h = v * v * v;
                if (h > 0.45) hot.push(p[0], p[1], h);
                ctx.moveTo(p[0] + rr, p[1]); ctx.arc(p[0], p[1], rr, 0, 6.2832);
            }
            ctx.fill();
            ctx.fillStyle = pal.a1;
            for (let n = 0; n < hot.length; n += 3) {
                ctx.globalAlpha = 0.35 + 0.65 * hot[n + 2];
                ctx.beginPath(); ctx.arc(hot[n], hot[n + 1], rr * (1.1 + hot[n + 2] * 0.7), 0, 6.2832); ctx.fill();
            }

            // ---------- MIDDLE: encoder-decoder hourglass
            const mx0 = zm[0], mx1 = zm[1], yc = Hp / 2, hmax = Hp * 0.40, neck = hmax * 0.09;
            const hh = (u) => neck + (hmax - neck) * Math.pow(Math.abs(2 * u - 1), 1.6);
            ctx.globalAlpha = 0.55; ctx.strokeStyle = pal.dot; ctx.lineWidth = 1;
            ctx.beginPath();
            for (let n = 0; n <= 28; n++) { const u = n / 28; const x = mx0 + u * (mx1 - mx0); const y = yc - hh(u); if (n) ctx.lineTo(x, y); else ctx.moveTo(x, y); }
            ctx.stroke();
            ctx.beginPath();
            for (let n = 0; n <= 28; n++) { const u = n / 28; const x = mx0 + u * (mx1 - mx0); const y = yc + hh(u); if (n) ctx.lineTo(x, y); else ctx.moveTo(x, y); }
            ctx.stroke();
            ctx.globalAlpha = 0.3;
            ctx.beginPath(); ctx.moveTo(mx0, yc - hmax); ctx.lineTo(mx0, yc + hmax); ctx.moveTo(mx1, yc - hmax); ctx.lineTo(mx1, yc + hmax); ctx.stroke();
            ctx.beginPath(); ctx.moveTo(zl[1] + 2, yc); ctx.lineTo(mx0 - 2, yc); ctx.moveTo(mx1 + 2, yc); ctx.lineTo(zr[0] - 2, yc); ctx.stroke();
            for (let n = 0; n < 30; n++) {
                const u = ((n / 30) + t * 0.16 + (n % 3) * 0.013) % 1;
                const f = Math.sin(n * 12.9898) * 0.93;
                const x = mx0 + u * (mx1 - mx0), y = yc + f * hh(u);
                ctx.fillStyle = u < 0.5 ? pal.a1 : pal.a2;
                ctx.globalAlpha = 0.25 + 0.7 * Math.sin(Math.PI * u);
                ctx.beginPath(); ctx.arc(x, y, 1.5, 0, 6.2832); ctx.fill();
            }
            ctx.fillStyle = pal.a2; ctx.globalAlpha = 0.5 + 0.3 * Math.sin(t * 3);
            ctx.beginPath(); ctx.arc((mx0 + mx1) / 2, yc, 2.2, 0, 6.2832); ctx.fill();

            // ---------- RIGHT: sagittal dot brain + candidate centers
            let sc = 1, bx = zr[0], by = 0;
            if (dots) {
                const zwR = zr[1] - zr[0];
                sc = Math.min(zwR / bw, Hp * 0.92 / bh);
                bx = zr[0] + (zwR - bw * sc) / 2;
                by = (Hp - bh * sc) / 2 + bh * sc;
                const cyc = 10, tt = t % cyc;
                const act = [];
                centers.forEach((ci, k) => {
                    const life = (tt - k * 1.8) / 2.6;
                    if (life > 0 && life < 1) { const w = Math.sin(Math.PI * life); act.push({ x: bx + dots[ci].a * bw * sc, y: by - dots[ci].v * bh * sc, w: w * w }); }
                });
                const R = bw * sc * 0.1;
                ctx.fillStyle = pal.dot; ctx.globalAlpha = pal.base * 0.7;
                ctx.beginPath();
                const hotDots = [];
                for (let i = 0; i < dots.length; i++) {
                    const x = bx + dots[i].a * bw * sc, y = by - dots[i].v * bh * sc;
                    let h = 0;
                    for (let a = 0; a < act.length; a++) {
                        const dx = x - act[a].x, dy = y - act[a].y;
                        h = Math.max(h, act[a].w * Math.exp(-(dx * dx + dy * dy) / (R * R * 0.7)));
                    }
                    if (h > 0.12) hotDots.push(x, y, h);
                    ctx.moveTo(x + 1.1, y); ctx.arc(x, y, 1.1, 0, 6.2832);
                }
                ctx.fill();
                ctx.fillStyle = pal.a2;
                for (let n = 0; n < hotDots.length; n += 3) {
                    ctx.globalAlpha = 0.3 + 0.7 * hotDots[n + 2];
                    ctx.beginPath(); ctx.arc(hotDots[n], hotDots[n + 1], 1.4 + hotDots[n + 2] * 1.1, 0, 6.2832); ctx.fill();
                }
                act.forEach((a) => {
                    if (pal.add || isCinema()) {
                        const g = ctx.createRadialGradient(a.x, a.y, 0, a.x, a.y, R * 1.4);
                        g.addColorStop(0, pal.a2); g.addColorStop(1, 'rgba(0,0,0,0)');
                        ctx.globalAlpha = 0.35 * a.w; ctx.fillStyle = g;
                        ctx.beginPath(); ctx.arc(a.x, a.y, R * 1.4, 0, 6.2832); ctx.fill();
                    }
                    ctx.globalAlpha = 0.9 * a.w; ctx.strokeStyle = pal.a1; ctx.lineWidth = 1;
                    const rg = 6 + (1 - a.w) * 8;
                    ctx.beginPath(); ctx.arc(a.x, a.y, rg, 0, 6.2832);
                    ctx.moveTo(a.x - rg - 4, a.y); ctx.lineTo(a.x - rg + 3, a.y);
                    ctx.moveTo(a.x + rg - 3, a.y); ctx.lineTo(a.x + rg + 4, a.y);
                    ctx.moveTo(a.x, a.y - rg - 4); ctx.lineTo(a.x, a.y - rg + 3);
                    ctx.moveTo(a.x, a.y + rg - 3); ctx.lineTo(a.x, a.y + rg + 4);
                    ctx.stroke();
                });
            }

            // ---------- labels
            if (labels) {
                ctx.globalCompositeOperation = 'source-over';
                ctx.font = '11px Inter, system-ui, sans-serif';
                ctx.textAlign = 'center'; ctx.fillStyle = pal.dot; ctx.globalAlpha = 0.7;
                ctx.fillText('EEG 7×7×7', (zl[0] + zl[1]) / 2, H - 4);
                ctx.fillText('3-D encoder–decoder', (zm[0] + zm[1]) / 2, H - 4);
                ctx.fillText('source volume + centers', (zr[0] + zr[1]) / 2, H - 4);
            }
            ctx.globalAlpha = 1;
            ctx.globalCompositeOperation = 'source-over';
        }

        function loop(now) {
            raf = 0;
            if (!visible || document.hidden || reduced()) return;
            draw(now);
            raf = requestAnimationFrame(loop);
        }
        function sync() {
            if (visible && !document.hidden && !reduced()) { if (!raf) raf = requestAnimationFrame(loop); }
            else if (raf) { cancelAnimationFrame(raf); raf = 0; }
        }

        size();
        if ('ResizeObserver' in window) new ResizeObserver(size).observe(parent);
        else window.addEventListener('resize', size, { passive: true });
        document.addEventListener('visibilitychange', sync);
        document.addEventListener('stylechange', () => { if (!raf) draw(performance.now()); });
        new MutationObserver(() => { if (!raf) draw(performance.now()); }).observe(root, { attributes: true, attributeFilter: ['data-theme'] });
        if (reduceMQ.addEventListener) reduceMQ.addEventListener('change', () => { sync(); draw(performance.now()); });

        if ('IntersectionObserver' in window) {
            new IntersectionObserver((entries) => {
                entries.forEach((en) => {
                    visible = en.isIntersecting;
                    if (visible && !pulsed) {
                        pulsed = true;
                        const b = brain();
                        if (b && b.pulseDVSI) b.pulseDVSI();
                    }
                    sync();
                });
            }, { threshold: 0.15 }).observe(cv);
        } else { visible = true; sync(); }
    }

    /* =================================================================== init */
    function init() {
        initReveal();
        initScramble();
        initDvsi();
    }
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
    else init();
})();
