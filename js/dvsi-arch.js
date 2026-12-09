/**
 * DVSI symbol in 3-D (Canvas2D, dependency-free)
 * Mohammadali Javadinasab | Portfolio
 *
 * A symbolic volumetric encoder–decoder: a scalp-EEG lattice is compressed to
 * a single code and expanded back into a whole-brain source volume with a few
 * glowing candidate centers. Deliberately generic: it does not show the real
 * layer layout of the (unpublished) model, and no results.
 */
(function () {
    'use strict';

    const canvas = document.getElementById('dvsi-canvas');
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)');
    const finePointer = window.matchMedia('(pointer: fine)').matches;

    // ------------------------------------------------------------ palettes
    const PAL = {
        'paper-light':  { dot: '#44403c', deep: '#0f766e', lineA: '87,83,78', lineB: '194,65,12', skip: '#b45309', label: '#57534e', sub: '#78716c', glow: false },
        'paper-dark':   { dot: '#d6d3d1', deep: '#2dd4bf', lineA: '168,162,158', lineB: '251,146,60', skip: '#f59e0b', label: '#d6d3d1', sub: '#a8a29e', glow: false },
        'cinema-light': { dot: '#1e3a8a', deep: '#0891b2', lineA: '2,132,199', lineB: '234,88,12', skip: '#d97706', label: '#1e293b', sub: '#475569', glow: false },
        'cinema-dark':  { dot: '#e2e8f0', deep: '#a5f3fc', lineA: '34,211,238', lineB: '251,146,60', skip: '#fbbf24', label: '#e2e8f0', sub: '#94a3b8', glow: true }
    };
    let pal = PAL['paper-light'];
    function readPalette() {
        const d = document.documentElement;
        const style = d.getAttribute('data-style') === 'cinema' ? 'cinema' : 'paper';
        const theme = d.getAttribute('data-theme') === 'dark' ? 'dark' : 'light';
        pal = PAL[style + '-' + theme];
    }

    // --------------------------------------------------------------- scene
    // Each stage: lattice dims, spacing, dot radius (world units), x position.
    const pts = [];      // {x,y,z,r,stage,kind,v}
    const stages = [];   // {key,x,y,label,sub,idx:[...], group}
    function lattice(key, nx, ny, nz, sp, r, x, opts) {
        const o = opts || {};
        const st = { key, x, y: o.y || 0, label: o.label || '', sub: o.sub || '', short: o.short || '', idx: [], deep: !!o.deep, k: stages.length };
        for (let i = 0; i < nx; i++) for (let j = 0; j < ny; j++) for (let l = 0; l < nz; l++) {
            const p = {
                x: x + (i - (nx - 1) / 2) * sp,
                y: st.y + (j - (ny - 1) / 2) * sp,
                z: (l - (nz - 1) / 2) * sp,
                r, stage: st.k, kind: o.kind || 'hidden', v: 0
            };
            if (o.kind === 'input') {
                // a dipolar scalp topography: positive over the back, negative in front
                const u = (i - 3) / 3, w = (j - 3) / 3, q = (l - 3) / 3;
                const inside = u * u + w * w + q * q <= 1.25;
                p.v = inside ? Math.exp(-((u + 0.6) ** 2 + (w - 0.2) ** 2 + q * q) * 2) - 0.8 * Math.exp(-((u - 0.7) ** 2 + (w - 0.1) ** 2 + q * q) * 2.4) : 0;
                p.r = inside ? (Math.abs(p.v) > 0.25 ? r * 1.5 : r) : r * 0.45;
            }
            st.idx.push(pts.length);
            pts.push(p);
        }
        stages.push(st);
        return st;
    }

    const S = {};
    // Symbolic only: a generic volumetric encoder–decoder, not the real layer layout.
    S.input = lattice('input', 7, 7, 7, 0.3, 0.085, 0, { kind: 'input', short: 'scalp EEG' });
    S.e1 = lattice('e1', 5, 5, 5, 0.36, 0.1, 3.4, { short: 'encoder' });
    S.e2 = lattice('e2', 3, 3, 3, 0.46, 0.14, 6.2, {});
    S.core = lattice('core', 1, 1, 1, 0, 0.3, 8.6, { deep: true });
    S.d1 = lattice('d1', 3, 3, 3, 0.46, 0.14, 11.0, {});
    S.d2 = lattice('d2', 5, 5, 5, 0.36, 0.1, 13.8, { short: 'decoder' });
    S.d3 = lattice('d3', 7, 7, 7, 0.32, 0.06, 17.0, {});
    const headsX = 21.4;
    const heads = [{ key: 'out', y: 0, label: '', from: S.d3 }];
    const headStage = stages.length; // the output volume is the last "stage" for the pulse
    let headPts = [];   // filled after the source grid loads
    const centers = [[-0.55, 0.15, -0.7], [0.45, -0.1, 0.15], [0.1, 0.6, 0.5]]; // illustrative peaks

    // connections between consecutive stages
    const links = [];
    function rnd(n) { return Math.floor(Math.random() * n); }
    function connect(a, b, n) {
        for (let i = 0; i < n; i++) links.push({ a: a.idx[rnd(a.idx.length)], b: b.idx[rnd(b.idx.length)], k: a.k, hue: Math.random() < 0.5 ? 0 : 1 });
    }
    const chain = [S.input, S.e1, S.e2, S.core, S.d1, S.d2, S.d3];
    for (let i = 0; i < chain.length - 1; i++) connect(chain[i], chain[i + 1], chain[i].idx.length > 20 && chain[i + 1].idx.length > 20 ? 24 : 12);
    const skips = [{ from: S.e1, to: S.d2, lift: 2.6 }, { from: S.e2, to: S.d1, lift: 1.7 }];

    // centre the scene
    const xMin = -1.2, xMax = headsX + 2.0, xMid = (xMin + xMax) / 2;
    pts.forEach((p) => { p.x -= xMid; });
    stages.forEach((s) => { s.x -= xMid; });
    const HX = headsX - xMid;

    async function loadHeads() {
        try {
            const raw = await (await fetch('/graymatter_coords.json')).json();
            let mn = [1e9, 1e9, 1e9], mx = [-1e9, -1e9, -1e9];
            raw.forEach((p) => { for (let k = 0; k < 3; k++) { mn[k] = Math.min(mn[k], p[k]); mx[k] = Math.max(mx[k], p[k]); } });
            const c = mn.map((v, k) => (v + mx[k]) / 2), sc = 1 / Math.max(mx[0] - mn[0], mx[1] - mn[1], mx[2] - mn[2]);
            const step = window.innerWidth < 700 ? 14 : 9;
            heads.forEach((h, hi) => {
                for (let i = (hi * 7) % step; i < raw.length; i += step) {
                    const p = raw[i];
                    // normalised: X lateral, Y superior, Z anterior, in [-0.5, 0.5]
                    const nx = (p[0] - c[0]) * sc, ny = (p[2] - c[2]) * sc, nz = (p[1] - c[1]) * sc;
                    headPts.push({ x: HX + nz * 3.6, y: h.y + ny * 3.6, z: nx * 3.6, nx, ny, nz, r: 0.04, head: hi, v: 0 });
                }
            });
        } catch (e) { /* heads stay hidden */ }
    }

    // --------------------------------------------------------------- camera
    let W = 0, H = 0, dpr = 1, unit = 1;
    let yaw = -0.3, pitch = 0.3, tYaw = -0.3, tPitch = 0.3, t0 = performance.now();
    function project(x, y, z) {
        const cy = Math.cos(yaw), sy = Math.sin(yaw), cp = Math.cos(pitch), sp = Math.sin(pitch);
        // rotate each point around the scene centre
        const x1 = x * cy + z * sy, z1 = -x * sy + z * cy;
        const y2 = y * cp - z1 * sp, z2 = y * sp + z1 * cp;
        const f = 60 / (60 - z2); // gentle perspective
        return [W / 2 + x1 * unit * f, H * 0.5 - y2 * unit * f, z2, f];
    }

    function resize() {
        const r = canvas.getBoundingClientRect();
        if (!r.width) return;
        dpr = Math.min(window.devicePixelRatio || 1, 2);
        W = r.width; H = r.height;
        canvas.width = Math.round(W * dpr);
        canvas.height = Math.round(H * dpr);
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        unit = Math.min(W / ((xMax - xMin) * 1.1), H / 6.4);
        draw(performance.now());
    }

    // ----------------------------------------------------------------- draw
    const CYCLE = 6.5; // seconds for one forward pass
    function stagePos(k) { // pulse position along the chain, in stage index units
        return k;
    }
    function hot(v) { // compact 'hot' colormap
        const t = Math.max(0, Math.min(1, v));
        const r = Math.min(1, t * 2.2), g = Math.max(0, Math.min(1, t * 2.2 - 0.9)), b = Math.max(0, t * 3 - 2.4);
        return `rgb(${(r * 255) | 0},${(g * 235) | 0},${(b * 200) | 0})`;
    }

    function draw(now) {
        if (!W) return;
        const t = (now - t0) / 1000;
        const still = reduce.matches;
        if (!still) {
            tYaw += (Math.sin(t * 0.18) * 0.16 - 0.26 - tYaw) * 0.02;
            yaw += (tYaw + ptr.x * 0.22 - yaw) * 0.06;
            pitch += (tPitch + ptr.y * 0.18 - pitch) * 0.06;
        }
        const progress = still ? headStage + 0.5 : ((t % CYCLE) / CYCLE) * (headStage + 2.2) - 0.6;
        ctx.clearRect(0, 0, W, H);

        // ---- connections
        ctx.lineWidth = 0.7;
        for (const L of links) {
            const a = pts[L.a], b = pts[L.b];
            const pa = project(a.x, a.y, a.z), pb = project(b.x, b.y, b.z);
            const near = 1 - Math.min(1, Math.abs(progress - (L.k + 0.5)) / 1.2);
            ctx.strokeStyle = `rgba(${L.hue ? pal.lineB : pal.lineA},${0.10 + near * 0.45})`;
            ctx.beginPath(); ctx.moveTo(pa[0], pa[1]); ctx.lineTo(pb[0], pb[1]); ctx.stroke();
        }
        // ---- connections into the heads
        if (headPts.length) {
            heads.forEach((h, hi) => {
                const src = h.from, near = 1 - Math.min(1, Math.abs(progress - headStage) / 1.4);
                for (let i = 0; i < 7; i++) {
                    const a = pts[src.idx[(i * 37 + hi * 11) % src.idx.length]];
                    const b = headPts[(hi * 97 + i * 53) % headPts.length];
                    const pa = project(a.x, a.y, a.z), pb = project(b.x, b.y, b.z);
                    ctx.strokeStyle = `rgba(${i % 2 ? pal.lineB : pal.lineA},${0.08 + near * 0.35})`;
                    ctx.beginPath(); ctx.moveTo(pa[0], pa[1]); ctx.lineTo(pb[0], pb[1]); ctx.stroke();
                }
            });
        }

        // ---- skip connections (attention gates)
        ctx.lineWidth = 1.6;
        skips.forEach((s, i) => {
            const top = (st) => {
                let best = null;
                st.idx.forEach((id) => { const p = pts[id]; if (!best || p.y > best.y) best = p; });
                return best;
            };
            const a = top(s.from), b = top(s.to);
            const lift = s.lift;
            const p0 = project(a.x, a.y + 0.25, 0), p1 = project((a.x + b.x) / 2, Math.max(a.y, b.y) + lift, 0), p2 = project(b.x, b.y + 0.25, 0);
            ctx.strokeStyle = pal.skip;
            ctx.globalAlpha = 0.85;
            ctx.beginPath(); ctx.moveTo(p0[0], p0[1]); ctx.quadraticCurveTo(p1[0], p1[1], p2[0], p2[1]); ctx.stroke();
            // travelling packet on the skip, timed with the pulse
            const u = Math.max(0, Math.min(1, (progress - s.from.k) / Math.max(1, s.to.k - s.from.k)));
            if (u > 0 && u < 1) {
                const x = (1 - u) * (1 - u) * p0[0] + 2 * (1 - u) * u * p1[0] + u * u * p2[0];
                const y = (1 - u) * (1 - u) * p0[1] + 2 * (1 - u) * u * p1[1] + u * u * p2[1];
                ctx.fillStyle = pal.skip;
                ctx.beginPath(); ctx.arc(x, y, 3.2, 0, Math.PI * 2); ctx.fill();
            }
            ctx.globalAlpha = 1;
            if (false) {
                ctx.fillStyle = pal.skip;
                ctx.font = '600 11px Inter, system-ui, sans-serif';
                ctx.textAlign = 'center';
                ctx.fillText(s.label, p1[0], (p0[1] + 2 * p1[1] + p2[1]) / 4 - 6);
            }
        });

        // ---- dots, depth sorted
        const list = [];
        for (const p of pts) {
            const q = project(p.x, p.y, p.z);
            list.push([q[2], q[0], q[1], q[3], p, 0]);
        }
        const peakPhase = progress - headStage;
        for (const p of headPts) {
            const q = project(p.x, p.y, p.z);
            // illustrative outputs: activation extent, heatmap peaks, offset peaks
            let v = 0;
            centers.forEach((c) => {
                const d2 = (p.nx - c[0] * 0.5) ** 2 + (p.ny - c[1] * 0.5) ** 2 + (p.nz - c[2] * 0.5) ** 2;
                v = Math.max(v, Math.exp(-d2 / (p.head === 0 ? 0.012 : 0.004)));
            });
            const on = still ? 1 : Math.max(0, Math.min(1, peakPhase * 1.4)) * (peakPhase < 2.2 ? 1 : 0);
            list.push([q[2], q[0], q[1], q[3], p, v * on]);
        }
        list.sort((a, b) => a[0] - b[0]);
        const glow = pal.glow;
        if (glow) ctx.globalCompositeOperation = 'lighter';
        for (const [z, x, y, f, p, hv] of list) {
            const isHead = p.head !== undefined;
            const k = isHead ? headStage : p.stage;
            const near = 1 - Math.min(1, Math.abs(progress - k) / 1.1);
            const depth = Math.max(0.35, Math.min(1, 0.65 + z * 0.12));
            let r = Math.max(0.6, p.r * unit * f * (1 + near * 0.35));
            let color;
            if (p.kind === 'input') {
                color = p.v > 0.12 ? `rgba(239,68,68,${0.35 + p.v * 0.6})` : p.v < -0.12 ? `rgba(59,130,246,${0.35 - p.v * 0.6})` : null;
            }
            if (isHead && hv > 0.05) {
                ctx.globalAlpha = Math.min(1, 0.4 + hv);
                ctx.fillStyle = hot(0.35 + hv * 0.65);
                r *= 1 + hv * 1.6;
            } else {
                ctx.globalAlpha = (isHead ? 0.5 : 0.55 + near * 0.45) * depth;
                ctx.fillStyle = color || (stages[k] && stages[k].deep ? pal.deep : pal.dot);
            }
            ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
        }
        ctx.globalCompositeOperation = 'source-over';
        ctx.globalAlpha = 1;

        // ---- heatmap peak markers + offsets
        if (headPts.length && (still || (peakPhase > 0.3 && peakPhase < 2.2))) {
            centers.forEach((c) => {
                [0].forEach((hi) => {
                    const h = heads[hi];
                    const q = project(HX + c[2] * 0.5 * 3.6, h.y + c[1] * 0.5 * 3.6, c[0] * 0.5 * 3.6);
                    ctx.strokeStyle = pal.skip;
                    ctx.lineWidth = 1.2;
                    ctx.beginPath(); ctx.arc(q[0], q[1], 7, 0, Math.PI * 2); ctx.stroke();
                    if (true) {
                        ctx.beginPath();
                        ctx.moveTo(q[0] - 11, q[1]); ctx.lineTo(q[0] - 4, q[1]);
                        ctx.moveTo(q[0] + 4, q[1]); ctx.lineTo(q[0] + 11, q[1]);
                        ctx.moveTo(q[0], q[1] - 11); ctx.lineTo(q[0], q[1] - 4);
                        ctx.moveTo(q[0], q[1] + 4); ctx.lineTo(q[0], q[1] + 11);
                        ctx.stroke();
                    } else { // offset arrow: under half a voxel, magnified
                        ctx.beginPath(); ctx.moveTo(q[0], q[1]); ctx.lineTo(q[0] + 6, q[1] - 4); ctx.stroke();
                    }
                });
            });
        }

        // ---- labels
        drawLabels(progress);

        if (!still && visible && !document.hidden) raf = requestAnimationFrame(draw);
        else raf = 0;
    }

    function drawLabels(progress) {
        const compact = W < 640;
        ctx.textAlign = 'center';
        const yBase = Math.min(H - (compact ? 10 : 24), H * 0.5 + 2.3 * unit + 14);
        const placed = [];
        const items = [];
        stages.forEach((s) => {
            const text = s.short;
            if (!text) return;
            const q = project(s.x, s.y, 0);
            items.push({ x: q[0], text, sub: '', k: s.k });
        });
        if (headPts.length) {
            heads.forEach((h) => {
                const q = project(HX, h.y, 0);
                
            });
            items.push({ x: project(HX, 0, 0)[0], text: 'source volume', sub: '', k: headStage });
        }
        items.forEach((it) => {
            const near = 1 - Math.min(1, Math.abs(progress - it.k) / 1.2);
            if (it.head) {
                ctx.font = '600 10.5px Inter, system-ui, sans-serif';
                ctx.fillStyle = pal.label;
                ctx.globalAlpha = 0.75 + near * 0.25;
                ctx.fillText(it.text, it.x, it.y);
                ctx.globalAlpha = 1;
                return;
            }
            ctx.font = `600 ${compact ? 10 : 11}px Inter, system-ui, sans-serif`;
            ctx.save(); ctx.font = '500 10px Inter, system-ui, sans-serif';
            const wSub = it.sub ? ctx.measureText(it.sub).width : 0; ctx.restore();
            const half = Math.max(ctx.measureText(it.text).width, wSub) / 2 + 6;
            // avoid overlapping labels
            if (placed.some(([a, b]) => it.x + half > a && it.x - half < b)) return;
            placed.push([it.x - half, it.x + half]);
            ctx.globalAlpha = 0.7 + near * 0.3;
            ctx.fillStyle = pal.label;
            ctx.fillText(it.text, it.x, yBase);
            if (it.sub) {
                ctx.font = '500 10px Inter, system-ui, sans-serif';
                ctx.fillStyle = pal.sub;
                ctx.fillText(it.sub, it.x, yBase + 13);
            }
            ctx.globalAlpha = 1;
        });
    }

    // --------------------------------------------------------------- events
    const ptr = { x: 0, y: 0 };
    if (finePointer) {
        canvas.addEventListener('pointermove', (e) => {
            const r = canvas.getBoundingClientRect();
            ptr.x = ((e.clientX - r.left) / r.width - 0.5) * 2;
            ptr.y = ((e.clientY - r.top) / r.height - 0.5) * 2;
        }, { passive: true });
        canvas.addEventListener('pointerleave', () => { ptr.x = 0; ptr.y = 0; }, { passive: true });
    }

    let raf = 0, visible = false;
    function start() { if (!raf && visible && !document.hidden) raf = requestAnimationFrame(draw); }
    new IntersectionObserver((en) => {
        visible = en[0].isIntersecting;
        if (visible) { resize(); start(); }
    }, { rootMargin: '100px' }).observe(canvas);
    document.addEventListener('visibilitychange', start);
    window.addEventListener('resize', () => { resize(); }, { passive: true });
    new MutationObserver(() => { readPalette(); if (!raf) draw(performance.now()); })
        .observe(document.documentElement, { attributes: true, attributeFilter: ['data-style', 'data-theme'] });
    reduce.addEventListener && reduce.addEventListener('change', () => { resize(); start(); });

    readPalette();
    loadHeads().then(() => { if (!raf) draw(performance.now()); });
    if (document.readyState === 'complete') resize();
    else window.addEventListener('load', resize, { once: true });
})();
