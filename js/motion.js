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
    // smootherstep: gentle start and long, soft settle
    const easeSettle = (x) => x * x * x * (x * (x * 6 - 15) + 10);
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
        await sleep(300);

        if (document.startViewTransition) {
            const vt = document.startViewTransition(() => apply(next));
            if (b && b.reassemble) vt.updateCallbackDone.then(() => b.reassemble()).catch(() => {});
            if (next === 'cinema') vt.ready.then(() => sleep(420)).then(runEegIntro).catch(() => {});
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
            d: (tg[0] / W) * 0.46 + Math.random() * 0.14,
            dur: 0.8 + Math.random() * 0.35,
            bin: Math.min(BINS - 1, Math.floor(tg[0] / W * BINS))
        }));

        root.classList.add('eeg-intro');
        // safety net: never leave the name hidden if frames stall (background tab, slow GPU)
        setTimeout(() => { if (token === eegToken) root.classList.remove('eeg-intro'); }, 3600);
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
            const glow = clamp01((t - 1.5) / 0.6) * (1 - clamp01((t - 2.4) / 0.6));
            if (glow > 0.01) ctx.globalCompositeOperation = isDark() ? 'lighter' : 'source-over';
            for (let b = 0; b < BINS; b++) {
                ctx.fillStyle = colors[b];
                ctx.globalAlpha = 0.9;
                for (let i = 0; i < parts.length; i++) {
                    const p = parts[i];
                    if (p.bin !== b) continue;
                    const ty0 = traceY(p.c, p.sx, t, H);
                    let x = p.sx, y = ty0;
                    if (t > 0.8) {
                        const k = easeSettle(clamp01((t - 0.8 - p.d) / p.dur));
                        x = p.sx + (p.tx - p.sx) * k;
                        y = ty0 + (p.ty - ty0) * k;
                    }
                    ctx.fillRect(x, y, size, size);
                }
                // faint afterglow once the name has formed
                if (glow > 0.01) {
                    ctx.globalAlpha = 0.12 * glow;
                    for (let i = 0; i < parts.length; i++) {
                        const p = parts[i];
                        if (p.bin === b) ctx.fillRect(p.tx - 1.2, p.ty - 1.2, 4, 4);
                    }
                }
            }
            ctx.globalAlpha = 1;
            ctx.globalCompositeOperation = 'source-over';
            if (t >= 2.25 && !textBack) { textBack = true; root.classList.remove('eeg-intro'); }
            if (t >= 2.25) cv.style.opacity = String(clamp01(1 - easeSettle((t - 2.25) / 0.75)));
            if (t < 3.0) requestAnimationFrame(frame);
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
        // stagger per grid row (then per column), so a card grid sweeps in reading order
        const groups = new Map();
        els.forEach((el) => {
            const k = el.parentElement;
            if (!groups.has(k)) groups.set(k, []);
            groups.get(k).push(el);
        });
        groups.forEach((list) => {
            const rows = [];
            list.forEach((el) => {
                const top = Math.round(el.getBoundingClientRect().top + window.scrollY);
                let row = rows.find((r) => Math.abs(r.top - top) < 24);
                if (!row) { row = { top, items: [] }; rows.push(row); }
                row.items.push(el);
            });
            rows.sort((a, b) => a.top - b.top);
            rows.forEach((row, ri) => row.items.forEach((el, ci) => {
                el.style.setProperty('--reveal-delay', Math.min(ri * 70 + ci * 55, 330) + 'ms');
            }));
        });
        els.forEach((el) => {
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
                const dur = Math.min(950, 480 + n * 16);
                let last = 0, cache = '';
                const tick = (now) => {
                    const k = easeSettle(clamp01((now - start) / dur));
                    if (k >= 1) { node.nodeValue = final; return; }
                    if (now - last > 42) {   // reshuffle at ~24 Hz so glyphs read as decoding, not noise
                        last = now;
                        let s = '';
                        for (let i = 0; i < n; i++) {
                            const ch = final[i];
                            if (ch === ' ' || ch === '\n' || k > (i / n) * 0.8 + 0.2) s += ch;
                            else s += GLYPHS[Math.floor(Math.random() * GLYPHS.length)];
                        }
                        cache = s;
                        node.nodeValue = s;
                    }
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
    // spring state per magnetic element (slightly underdamped for a soft settle)
    const magState = new Map();
    let magRaf = 0, magLast = 0;

    function magFor(el) {
        let st = magState.get(el);
        if (!st) { st = { x: 0, y: 0, vx: 0, vy: 0, tx: 0, ty: 0 }; magState.set(el, st); el.style.transition = 'none'; }
        return st;
    }
    function magTick(now) {
        magRaf = 0;
        const dt = Math.min(0.033, magLast ? (now - magLast) / 1000 : 0.016);
        magLast = now;
        const K = 190, C = 15;
        magState.forEach((st, el) => {
            st.vx += ((st.tx - st.x) * K - st.vx * C) * dt;
            st.vy += ((st.ty - st.y) * K - st.vy * C) * dt;
            st.x += st.vx * dt; st.y += st.vy * dt;
            const rest = st.tx === 0 && st.ty === 0 && Math.abs(st.x) < 0.05 && Math.abs(st.y) < 0.05 && Math.abs(st.vx) < 0.3 && Math.abs(st.vy) < 0.3;
            if (rest) { el.style.transform = ''; el.style.transition = ''; magState.delete(el); }
            else el.style.transform = 'translate3d(' + st.x.toFixed(2) + 'px,' + st.y.toFixed(2) + 'px,0)';
        });
        if (magState.size) magRaf = requestAnimationFrame(magTick);
        else magLast = 0;
    }
    function magKick() { if (!magRaf) magRaf = requestAnimationFrame(magTick); }
    function resetMag() {
        if (magEl) { const st = magState.get(magEl); if (st) { st.tx = 0; st.ty = 0; magKick(); } magEl = null; }
    }
    function flushMag() {
        magState.forEach((st, el) => { el.style.transform = ''; el.style.transition = ''; });
        magState.clear(); magEl = null;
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
            const st = magFor(mag);
            // r includes the current offset, so measure from the un-offset centre
            st.tx = clamp((e.clientX - (r.left - st.x + r.width / 2)) * 0.25, -9, 9);
            st.ty = clamp((e.clientY - (r.top - st.y + r.height / 2)) * 0.25, -9, 9);
            magKick();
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
    document.addEventListener('stylechange', flushMag);

    /* ====================================== 5b. CURSOR GLOW (cinema, fine pointer) */
    let glowEl = null, glowRaf = 0, gx = 0, gy = 0, gtx = 0, gty = 0, glowOn = false, glowShown = false;
    function glowAllowed() { return isCinema() && fineMQ.matches && !reduced(); }
    function glowTick() {
        glowRaf = 0;
        if (!glowEl) return;
        gx += (gtx - gx) * 0.14; gy += (gty - gy) * 0.14;
        glowEl.style.transform = 'translate3d(' + gx.toFixed(1) + 'px,' + gy.toFixed(1) + 'px,0) translate(-50%,-50%)';
        if (Math.abs(gtx - gx) + Math.abs(gty - gy) > 0.3) glowRaf = requestAnimationFrame(glowTick);
    }
    function glowShow(on) {
        if (!glowEl || on === glowShown) return;
        glowShown = on;
        glowEl.style.opacity = on ? '1' : '0';
    }
    document.addEventListener('pointermove', (e) => {
        if (e.pointerType && e.pointerType !== 'mouse' && e.pointerType !== 'pen') return;
        if (!glowAllowed()) { glowShow(false); return; }
        if (!glowEl) {
            glowEl = document.createElement('div');
            glowEl.className = 'cursor-glow';
            glowEl.setAttribute('aria-hidden', 'true');
            document.body.appendChild(glowEl);
            gx = e.clientX; gy = e.clientY;
        }
        gtx = e.clientX; gty = e.clientY;
        glowShow(true);
        if (!glowRaf) glowRaf = requestAnimationFrame(glowTick);
    }, { passive: true });
    document.documentElement.addEventListener('pointerleave', () => glowShow(false));
    document.addEventListener('stylechange', () => { if (!glowAllowed()) glowShow(false); });

    /* ====================================== 5c. SECTION HEADER PARALLAX (cinema) */
    function initParallax() {
        const heads = Array.prototype.slice.call(document.querySelectorAll('.section-header'));
        if (!heads.length || !('IntersectionObserver' in window)) return;
        const st = new Map();
        heads.forEach((h) => st.set(h, { cur: 0, vis: false }));
        let raf = 0;
        const io = new IntersectionObserver((entries) => {
            entries.forEach((en) => { st.get(en.target).vis = en.isIntersecting; });
            kick();
        }, { rootMargin: '20% 0px 20% 0px' });
        heads.forEach((h) => io.observe(h));

        function tick() {
            raf = 0;
            const on = isCinema() && !reduced();
            const vh = window.innerHeight;
            let moving = false;
            st.forEach((s, h) => {
                let target = 0;
                if (on && s.vis) {
                    const r = h.getBoundingClientRect();
                    target = clamp(((r.top + r.height / 2) - vh / 2) / vh, -1, 1) * -16;   // px, small
                } else if (!on && s.cur === 0) return;
                const next = on ? s.cur + (target - s.cur) * 0.12 : 0;
                if (Math.abs(next - s.cur) > 0.01 || (!on && s.cur !== 0)) {
                    s.cur = Math.abs(next) < 0.02 && !on ? 0 : next;
                    h.style.setProperty('--par', s.cur.toFixed(2) + 'px');
                    moving = true;
                }
            });
            if (moving) raf = requestAnimationFrame(tick);
        }
        function kick() { if (!raf) raf = requestAnimationFrame(tick); }
        window.addEventListener('scroll', kick, { passive: true });
        window.addEventListener('resize', kick, { passive: true });
        document.addEventListener('stylechange', kick);
        kick();
    }

    /* ======================================= 7. DVSI: trigger the brain pulse once */
    function initDvsi() {
        const el = document.getElementById('dvsi');
        if (!el || !('IntersectionObserver' in window)) return;
        const io = new IntersectionObserver((entries) => {
            if (!entries.some((en) => en.isIntersecting)) return;
            io.disconnect();
            const b = brain();
            if (b && b.pulseDVSI) b.pulseDVSI();
        }, { threshold: 0.15 });
        io.observe(el);
    }

    /* =================================================================== init */
    function init() {
        initReveal();
        initScramble();
        initParallax();
        initDvsi();
    }
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
    else init();
})();
