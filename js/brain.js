/**
 * Neural Brain Renderer (dependency-free WebGL)
 * Mohammadali Javadinasab | Portfolio
 *
 * Replaces the former Three.js scene (≈150 KB from a CDN) with ≈20 KB of
 * hand-written WebGL. Everything that moves runs in the vertex shader, so the
 * CPU only updates a handful of uniforms per frame.
 *
 * Visual language (motifs from my research, illustrative only):
 *  - 7,250 gray-matter source points (a 5 mm source grid)
 *  - the brain assembles from a 7 x 7 x 7 lattice, the shape of a volumetric
 *    EEG input tensor
 *  - "candidate source centers": up to five peaks that light up the cortex,
 *    marked with crosshair rings
 *  - white-matter style arcs carrying travelling pulses
 *
 * Two looks, driven by <html data-style>:
 *  - paper  : graphite dots, thin ink arcs, muted heat, editorial placement
 *  - cinema : additive glow, cyan → gold activity, full-bleed hero placement
 *
 * Public API: window.Brain = { setSection, snap, replayIntro, pulseDVSI }
 */
(function () {
    'use strict';

    const container = document.getElementById('brain-container');
    if (!container) return;

    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
    const coarse = window.matchMedia('(pointer: coarse)').matches;
    const lowEnd = (navigator.hardwareConcurrency || 8) <= 4 || (navigator.deviceMemory || 8) <= 4;

    let started = false;

    // ------------------------------------------------------------------ math
    function perspective(out, fovy, aspect, near, far) {
        const f = 1 / Math.tan(fovy / 2), nf = 1 / (near - far);
        out.fill(0);
        out[0] = f / aspect; out[5] = f;
        out[10] = (far + near) * nf; out[11] = -1;
        out[14] = 2 * far * near * nf;
        return out;
    }
    function lookAt(out, ex, ey, ez) {
        // target is the origin, up is +Y
        let zx = ex, zy = ey, zz = ez;
        let l = Math.hypot(zx, zy, zz); zx /= l; zy /= l; zz /= l;
        let xx = zz, xy = 0, xz = -zx; // up(0,1,0) x z
        l = Math.hypot(xx, xy, xz) || 1; xx /= l; xy /= l; xz /= l;
        const yx = zy * xz - zz * xy, yy = zz * xx - zx * xz, yz = zx * xy - zy * xx;
        out[0] = xx; out[1] = yx; out[2] = zx; out[3] = 0;
        out[4] = xy; out[5] = yy; out[6] = zy; out[7] = 0;
        out[8] = xz; out[9] = yz; out[10] = zz; out[11] = 0;
        out[12] = -(xx * ex + xy * ey + xz * ez);
        out[13] = -(yx * ex + yy * ey + yz * ez);
        out[14] = -(zx * ex + zy * ey + zz * ez);
        out[15] = 1;
        return out;
    }
    function mul(out, a, b) {
        for (let i = 0; i < 4; i++) {
            const b0 = b[i * 4], b1 = b[i * 4 + 1], b2 = b[i * 4 + 2], b3 = b[i * 4 + 3];
            out[i * 4] = a[0] * b0 + a[4] * b1 + a[8] * b2 + a[12] * b3;
            out[i * 4 + 1] = a[1] * b0 + a[5] * b1 + a[9] * b2 + a[13] * b3;
            out[i * 4 + 2] = a[2] * b0 + a[6] * b1 + a[10] * b2 + a[14] * b3;
            out[i * 4 + 3] = a[3] * b0 + a[7] * b1 + a[11] * b2 + a[15] * b3;
        }
        return out;
    }
    const clamp01 = (v) => v < 0 ? 0 : v > 1 ? 1 : v;
    const easeInOut = (t) => t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
    const easeOut = (t) => 1 - Math.pow(1 - t, 3);
    const easeIn = (t) => t * t * t;
    function hexToRgb(hex) {
        const n = parseInt(hex.slice(1), 16);
        return [(n >> 16 & 255) / 255, (n >> 8 & 255) / 255, (n & 255) / 255];
    }
    // deterministic PRNG so the arcs look identical on every visit
    function mulberry32(a) {
        return function () {
            a |= 0; a = a + 0x6D2B79F5 | 0;
            let t = Math.imul(a ^ a >>> 15, 1 | a);
            t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
            return ((t ^ t >>> 14) >>> 0) / 4294967296;
        };
    }

    // --------------------------------------------------------------- shaders
    const POINT_VS = `
precision highp float;
attribute vec3 aPos;
attribute vec3 aCube;
attribute vec2 aSeed;
uniform mat4 uMVP;
uniform mat4 uMV;
uniform vec2 uShift;
uniform float uTime, uMorph, uScatter, uSize, uProj, uWave, uAlpha, uAdditive, uPunch, uFocus, uDof, uHalf;
uniform vec4 uRegion[4];
uniform float uRegionAmt[4];
uniform vec4 uSrc[5];
uniform float uSrcR[5];
uniform vec3 uBase0, uBase1, uReg, uHot0, uHot1, uHot2;
uniform vec4 uClear;
uniform float uClearAmt;
varying vec3 vColor;
varying float vAlpha;
varying float vHot;

vec3 swirl(vec3 p, float s) {
    return vec3(sin(p.y * 0.9 + s * 6.28), sin(p.z * 0.8 + s * 4.0), cos(p.x * 0.7 + s * 5.0));
}

void main() {
    float seed = aSeed.x;
    // staggered morph: each point leaves the lattice at its own moment
    float m = clamp(uMorph * 1.55 - seed * 0.55, 0.0, 1.0);
    m = m * m * (3.0 - 2.0 * m);
    vec3 p = mix(aCube, aPos, m);
    p += swirl(aPos, seed) * sin(3.14159 * m) * 1.6;

    // Thanos dust: blow away to the upper right with turbulence
    float sc = clamp(uScatter * 1.4 - seed * 0.4, 0.0, 1.0);
    sc = sc * sc;
    vec3 drift = vec3(7.0 + 7.0 * seed, 3.5 + 4.0 * aSeed.y, -2.0 + 4.0 * fract(seed * 7.13));
    p += (drift + swirl(aPos * 1.7, seed) * 2.5) * sc;

    // Thanos half-snap: exactly the points with aSeed.y < 0.5 turn to dust, staggered by seed
    float hs = step(aSeed.y, 0.4999);
    float h2 = hs * clamp(uHalf * 1.55 - seed * 0.55, 0.0, 1.0);
    h2 = h2 * h2;
    p += (vec3(8.0 + 6.0 * seed, 4.0 + 3.0 * aSeed.y, -2.0 + 4.0 * fract(seed * 7.13)) + swirl(aPos * 1.3, seed) * 2.8) * h2;

    // breathing
    p *= 1.0 + 0.012 * sin(uTime * 1.1 + seed * 0.6) + uPunch;

    // activity: region lights + candidate centers + idle travelling wave
    float act = 0.0;
    for (int i = 0; i < 4; i++) {
        vec3 d = aPos - uRegion[i].xyz;
        float r = uRegion[i].w;
        act = max(act, uRegionAmt[i] * exp(-dot(d, d) / (r * r)));
    }
    float hot = 0.0;
    for (int i = 0; i < 5; i++) {
        vec3 d = aPos - uSrc[i].xyz;
        float r = uSrcR[i];
        hot = max(hot, uSrc[i].w * exp(-dot(d, d) / (r * r)));
    }
    float wave = uWave * (0.5 + 0.5 * sin(uTime * 1.7 - aPos.z * 0.55 - aPos.y * 0.35));
    wave = wave * wave * 0.55;
    float a = clamp(max(max(act * 0.85, wave), hot), 0.0, 1.0);

    float h = clamp(aPos.y * 0.11 + 0.5 + aSeed.y * 0.15, 0.0, 1.0);
    vec3 base = mix(uBase0, uBase1, h);
    // region light (section focus) in the accent colour
    vec3 col = mix(base, uReg, clamp(max(act * 0.85, wave) * 1.2, 0.0, 1.0));
    // source activity in a thresholded 'hot' colormap, as in source-imaging viewers
    float hv = smoothstep(0.12, 1.0, hot);
    vec3 heat = hv < 0.5 ? mix(uHot0, uHot1, hv * 2.0) : mix(uHot1, uHot2, hv * 2.0 - 1.0);
    vColor = mix(col, heat, smoothstep(0.08, 0.35, hot));
    vHot = a;

    vec4 mv = uMV * vec4(p, 1.0);
    gl_Position = uMVP * vec4(p, 1.0);
    gl_Position.xy += uShift * gl_Position.w;
    // depth of field feel: points away from the focal plane swell and soften
    float blur = smoothstep(1.5, 8.0, abs(-mv.z - uFocus)) * uDof;
    float size = uSize * (1.0 + a * 0.9 + (1.0 - m) * 0.35 + blur * 0.4) * (0.75 + 0.5 * aSeed.y) * (1.0 - h2 * 0.6);
    gl_PointSize = clamp(size * uProj / -mv.z, 1.0, 48.0);

    float depthFade = smoothstep(-34.0, -20.0, mv.z);
    float baseA = mix(0.34, 0.22, uAdditive) + 0.35 * depthFade;
    // resting-state shimmer: every source point flickers slightly at its own rate
    float shimmer = 0.88 + 0.12 * sin(uTime * (2.0 + seed * 5.0) + seed * 40.0);
    // keep text readable: fade dots that fall behind the hero copy
    vec2 ndc = gl_Position.xy / gl_Position.w;
    float inside = smoothstep(uClear.x - 0.06, uClear.x + 0.04, ndc.x) * smoothstep(uClear.z + 0.06, uClear.z - 0.04, ndc.x)
                 * smoothstep(uClear.y - 0.06, uClear.y + 0.04, ndc.y) * smoothstep(uClear.w + 0.06, uClear.w - 0.04, ndc.y);
    float clearF = 1.0 - uClearAmt * inside * (1.0 - hot * 0.5);
    vAlpha = uAlpha * (baseA + a * 0.6) * shimmer * clearF * (1.0 - sc * 0.9) * (1.0 - blur * 0.38) * (1.0 - smoothstep(0.0, 0.85, h2));
}`;

    const POINT_FS = `
precision mediump float;
varying vec3 vColor;
varying float vAlpha;
varying float vHot;
uniform float uSoft;
void main() {
    vec2 c = gl_PointCoord - 0.5;
    float d = length(c);
    if (d > 0.5) discard;
    // soft glow (cinema) or crisp ink dot (paper)
    float glow = smoothstep(0.5, 0.0, d);
    float disc = smoothstep(0.5, 0.36, d);
    float a = mix(disc, glow * (0.65 + 0.35 * glow), uSoft);
    gl_FragColor = vec4(vColor * (1.0 + vHot * 0.35 * uSoft), a * vAlpha);
}`;

    const LINE_VS = `
precision highp float;
attribute vec3 aA;
attribute vec3 aB;
attribute vec2 aT; // x: position along the arc, y: phase
uniform mat4 uMVP;
uniform vec2 uShift;
uniform float uTime, uVis, uScatter, uAlpha, uHalf;
uniform vec4 uSrc[5];
uniform float uSrcAge[5];
varying float vA;
void main() {
    float t = aT.x;
    vec3 mid = (aA + aB) * 0.5;
    vec3 ctrl = mid * 0.35 + vec3(0.0, 1.2, 0.0) * length(aA - aB) * 0.08;
    vec3 p = mix(mix(aA, ctrl, t), mix(ctrl, aB, t), t);
    p += vec3(7.0, 4.0, 0.0) * uScatter * uScatter * (0.5 + aT.y);
    gl_Position = uMVP * vec4(p, 1.0);
    gl_Position.xy += uShift * gl_Position.w;
    float head = fract(uTime * 0.22 + aT.y);
    float pulse = exp(-pow((t - head) * 9.0, 2.0)) * 0.55;
    // pulses launched from active evoked sources travel along the arcs that start or end near them
    float sync = 0.0;
    for (int i = 0; i < 5; i++) {
        float w = uSrc[i].w;
        if (w > 0.02) {
            float age = uSrcAge[i];
            float dA = length(aA - uSrc[i].xyz);
            float dB = length(aB - uSrc[i].xyz);
            float hA = age * 1.3;
            float hB = 1.0 - age * 1.3;
            sync += step(dA, 2.8) * exp(-pow((t - hA) * 8.0, 2.0)) * w * (1.0 - dA / 2.8);
            sync += step(dB, 2.8) * exp(-pow((t - hB) * 8.0, 2.0)) * w * (1.0 - dB / 2.8);
        }
    }
    float ends = smoothstep(0.0, 0.12, t) * smoothstep(1.0, 0.88, t);
    vA = uAlpha * uVis * ends * (0.10 + 0.9 * pulse + 1.6 * min(sync, 1.0)) * (1.0 - uScatter) * (1.0 - uHalf * 0.55);
}`;

    const LINE_FS = `
precision mediump float;
varying float vA;
uniform vec3 uLine;
void main() { gl_FragColor = vec4(uLine, vA); }`;

    const MARK_VS = `
precision highp float;
attribute vec4 aSrc;
uniform mat4 uMVP;
uniform mat4 uMV;
uniform vec2 uShift;
uniform float uProj, uAlpha;
varying float vI;
void main() {
    vec4 mv = uMV * vec4(aSrc.xyz, 1.0);
    gl_Position = uMVP * vec4(aSrc.xyz, 1.0);
    gl_Position.xy += uShift * gl_Position.w;
    vI = aSrc.w * uAlpha;
    gl_PointSize = clamp((1.6 + 0.6 * aSrc.w) * uProj / -mv.z, 8.0, 90.0);
}`;

    const MARK_FS = `
precision mediump float;
varying float vI;
uniform vec3 uMark;
void main() {
    vec2 c = gl_PointCoord - 0.5;
    float d = length(c);
    float ring = smoothstep(0.035, 0.0, abs(d - 0.40));
    float inner = smoothstep(0.03, 0.0, abs(d - 0.18)) * 0.6;
    float ticks = (step(abs(c.x), 0.012) + step(abs(c.y), 0.012)) * step(0.27, d) * step(d, 0.49);
    float a = max(max(ring, inner), ticks) * vI;
    if (a < 0.01) discard;
    gl_FragColor = vec4(uMark, a);
}`;

    // ------------------------------------------------------------- palettes
    const PALETTES = {
        'paper-light':  { base0: '#a8a29e', base1: '#292524', reg: '#0f766e', hot0: '#991b1b', hot1: '#dc2626', hot2: '#f59e0b', line: '#44403c', mark: '#b91c1c', additive: 0, soft: 0, size: 0.085 },
        'paper-dark':   { base0: '#44403c', base1: '#d6d3d1', reg: '#2dd4bf', hot0: '#b91c1c', hot1: '#f97316', hot2: '#fde047', line: '#a8a29e', mark: '#fb923c', additive: 1, soft: 0.35, size: 0.09 },
        'cinema-light': { base0: '#93c5fd', base1: '#1e40af', reg: '#0891b2', hot0: '#b91c1c', hot1: '#ea580c', hot2: '#f59e0b', line: '#1d4ed8', mark: '#c2410c', additive: 0, soft: 0.6, size: 0.10 },
        'cinema-dark':  { base0: '#1e3a8a', base1: '#38bdf8', reg: '#22d3ee', hot0: '#dc2626', hot1: '#f97316', hot2: '#fef08a', line: '#38bdf8', mark: '#fbbf24', additive: 1, soft: 1, size: 0.12 }
    };

    // ------------------------------------------------- per-section camera
    const SECTIONS = {
        hero:       { rx: 0.30, ry: 0.65 },
        profile:    { rx: 0.22, ry: 0.38, regions: [[-1.0, 1.6, 3.0, 3.0]] },
        research:   { rx: 0.05, ry: -0.25, regions: [[0.0, 0.5, -3.8, 3.2]] },
        dvsi:       { rx: 0.18, ry: 0.95 },
        education:  { rx: 0.10, ry: 1.40, regions: [[3.4, -0.4, -0.2, 2.8], [-3.4, -0.4, -0.2, 2.8]] },
        experience: { rx: 1.05, ry: 0.10, regions: [[2.0, 3.2, 0.3, 2.4], [-2.0, 3.2, 0.3, 2.4]] },
        projects:   { rx: 0.38, ry: -0.78, regions: [[-2.5, 1.0, 2.4, 3.0]] },
        honors:     { rx: 0.52, ry: 0.52, regions: [[0.0, 1.8, 3.6, 3.0]] },
        skills:     { rx: -0.45, ry: 0.20, regions: [[0.0, -2.6, -2.5, 3.0]] },
        certifications: { rx: 0.20, ry: -1.30, regions: [[-3.2, 0.5, -1.0, 3.0]] },
        references: { rx: 0.17, ry: 0.00, regions: [[0.0, 1.5, 0.5, 3.0]] },
        contact:    { rx: 0.30, ry: 0.65 }
    };

    // ------------------------------------------------------------- state
    const S = {
        style: 'paper', theme: 'light', palette: null,
        rotX: SECTIONS.hero.rx, rotY: SECTIONS.hero.ry, tRotX: SECTIONS.hero.rx, tRotY: SECTIONS.hero.ry,
        parX: 0, parY: 0, tParX: 0, tParY: 0, dragX: 0, dragY: 0, drag: false,
        autoYaw: 0,
        morph: 0, scatter: 0, wave: 1, punch: 0, half: 0,
        v: {}, dvx: 0, dvy: 0,
        shiftX: 0, shiftY: 0, scale: 1, alpha: 0, lineVis: 0,
        regions: [], // {c:[x,y,z,r], amt, target}
        sources: Array.from({ length: 5 }, () => ({ x: 0, y: 0, z: 0, age: 0, amp: 1, life: 0, on: false })),
        nextSource: 0.8,
        pending: [],
        section: 'hero',
        tweens: [],
        heroP: 0,
        dvsiCooldown: 0
    };

    function readStyle() {
        S.style = document.documentElement.getAttribute('data-style') === 'cinema' ? 'cinema' : 'paper';
        const t = document.documentElement.getAttribute('data-theme') || (document.body && document.body.getAttribute('data-theme'));
        S.theme = t === 'dark' ? 'dark' : 'light';
        const p = PALETTES[S.style + '-' + S.theme];
        S.palette = {
            base0: hexToRgb(p.base0), base1: hexToRgb(p.base1), reg: hexToRgb(p.reg), hot0: hexToRgb(p.hot0), hot1: hexToRgb(p.hot1), hot2: hexToRgb(p.hot2),
            line: hexToRgb(p.line), mark: hexToRgb(p.mark), additive: p.additive, soft: p.soft, size: p.size
        };
    }

    function tween(key, to, dur, ease, delay) {
        S.tweens = S.tweens.filter((t) => t.key !== key);
        return new Promise((resolve) => {
            S.tweens.push({ key, from: S[key], to, dur, ease: ease || easeInOut, start: performance.now() + (delay || 0), resolve });
            kick();
        });
    }

    // ----------------------------------------------------------- WebGL setup
    let gl, canvas, progPts, progLines, progMark, ptsCount = 0, lineCount = 0;
    let bufPos, bufCube, bufSeed, bufLA, bufLB, bufLT, bufMark;
    let positions;
    const markData = new Float32Array(5 * 4);
    const REG = new Float32Array(16), AMT = new Float32Array(4);
    const SRC_R = new Float32Array(5).fill(1);
    const SRC_AGE = new Float32Array(5);
    const CLEAR = new Float32Array([2, 2, 2, 2]);
    const P = new Float32Array(16), V = new Float32Array(16), MVP = new Float32Array(16);
    let projScale = 1, width = 0, height = 0, dpr = 1;

    function compile(vs, fs) {
        const p = gl.createProgram();
        [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]].forEach(([type, src]) => {
            const s = gl.createShader(type);
            gl.shaderSource(s, src);
            gl.compileShader(s);
            if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
            gl.attachShader(p, s);
        });
        gl.linkProgram(p);
        if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
        p.u = {};
        const n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
        for (let i = 0; i < n; i++) {
            const info = gl.getActiveUniform(p, i);
            const name = info.name.replace(/\[0\]$/, '');
            p.u[name] = gl.getUniformLocation(p, name);
        }
        p.a = {};
        const na = gl.getProgramParameter(p, gl.ACTIVE_ATTRIBUTES);
        for (let i = 0; i < na; i++) {
            const info = gl.getActiveAttrib(p, i);
            p.a[info.name] = gl.getAttribLocation(p, info.name);
        }
        return p;
    }

    function makeBuffer(data, usage) {
        const b = gl.createBuffer();
        gl.bindBuffer(gl.ARRAY_BUFFER, b);
        gl.bufferData(gl.ARRAY_BUFFER, data, usage || gl.STATIC_DRAW);
        return b;
    }

    function bindAttr(prog, name, buf, size) {
        const loc = prog.a[name];
        if (loc === undefined || loc < 0) return;
        gl.bindBuffer(gl.ARRAY_BUFFER, buf);
        gl.enableVertexAttribArray(loc);
        gl.vertexAttribPointer(loc, size, gl.FLOAT, false, 0, 0);
    }

    function resize() {
        const isMobile = window.innerWidth <= 768;
        dpr = Math.min(window.devicePixelRatio || 1, isMobile || lowEnd ? 1.5 : 2);
        width = window.innerWidth;
        height = window.innerHeight;
        canvas.width = Math.round(width * dpr);
        canvas.height = Math.round(height * dpr);
        gl.viewport(0, 0, canvas.width, canvas.height);
        const fov = 40 * Math.PI / 180;
        perspective(P, fov, width / height, 0.1, 200);
        projScale = (canvas.height / 2) / Math.tan(fov / 2);
        if (typeof updateClearRect === 'function') updateClearRect();
        kick();
    }

    // ------------------------------------------------------------ geometry
    function buildGeometry(raw) {
        const rnd = mulberry32(7250);
        const step = lowEnd && coarse ? 2 : 1;
        const pts = [];
        for (let i = 0; i < raw.length; i += step) pts.push(raw[i]);
        ptsCount = pts.length;

        let min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
        pts.forEach((p) => { for (let k = 0; k < 3; k++) { min[k] = Math.min(min[k], p[k]); max[k] = Math.max(max[k], p[k]); } });
        const center = min.map((v, k) => (v + max[k]) / 2);
        const scale = 11 / Math.max(max[0] - min[0], max[1] - min[1], max[2] - min[2]);
        const jitter = 0.5 * scale * 0.45; // break the 5 mm lattice a little

        positions = new Float32Array(ptsCount * 3);
        const cube = new Float32Array(ptsCount * 3);
        const seed = new Float32Array(ptsCount * 2);
        // brain-space bounds after remap, for the lattice assignment
        const bmin = [Infinity, Infinity, Infinity], bmax = [-Infinity, -Infinity, -Infinity];
        for (let i = 0; i < ptsCount; i++) {
            const p = pts[i];
            // anatomical remap: X lateral, Y superior, Z anterior
            const x = (p[0] - center[0]) * scale + (rnd() - 0.5) * jitter;
            const y = (p[2] - center[2]) * scale + (rnd() - 0.5) * jitter;
            const z = (p[1] - center[1]) * scale + (rnd() - 0.5) * jitter;
            positions[i * 3] = x; positions[i * 3 + 1] = y; positions[i * 3 + 2] = z;
            bmin[0] = Math.min(bmin[0], x); bmax[0] = Math.max(bmax[0], x);
            bmin[1] = Math.min(bmin[1], y); bmax[1] = Math.max(bmax[1], y);
            bmin[2] = Math.min(bmin[2], z); bmax[2] = Math.max(bmax[2], z);
            seed[i * 2] = rnd();
            seed[i * 2 + 1] = rnd();
        }
        // 7 x 7 x 7 lattice: each source point starts at the lattice node of its own region
        const N = 7, L = 6.6, spacing = L / (N - 1);
        for (let i = 0; i < ptsCount; i++) {
            for (let k = 0; k < 3; k++) {
                const t = (positions[i * 3 + k] - bmin[k]) / (bmax[k] - bmin[k] || 1);
                const idx = Math.min(N - 1, Math.max(0, Math.floor(t * N)));
                cube[i * 3 + k] = (idx - (N - 1) / 2) * spacing + (rnd() - 0.5) * 0.12;
            }
        }

        bufPos = makeBuffer(positions);
        bufCube = makeBuffer(cube);
        bufSeed = makeBuffer(seed);

        // white-matter style arcs between distant cortical points
        const arcs = coarse ? 70 : 130, SEG = 18;
        const A = [], B = [], T = [];
        let made = 0, guard = 0;
        while (made < arcs && guard++ < 5000) {
            const i = Math.floor(rnd() * ptsCount), j = Math.floor(rnd() * ptsCount);
            const dx = positions[i * 3] - positions[j * 3], dy = positions[i * 3 + 1] - positions[j * 3 + 1], dz = positions[i * 3 + 2] - positions[j * 3 + 2];
            const d = Math.hypot(dx, dy, dz);
            if (d < 3.2 || d > 8.5) continue;
            const phase = rnd();
            for (let s = 0; s < SEG; s++) {
                for (const t of [s / SEG, (s + 1) / SEG]) {
                    A.push(positions[i * 3], positions[i * 3 + 1], positions[i * 3 + 2]);
                    B.push(positions[j * 3], positions[j * 3 + 1], positions[j * 3 + 2]);
                    T.push(t, phase);
                }
            }
            made++;
        }
        lineCount = T.length / 2;
        bufLA = makeBuffer(new Float32Array(A));
        bufLB = makeBuffer(new Float32Array(B));
        bufLT = makeBuffer(new Float32Array(T));
        bufMark = makeBuffer(markData, gl.DYNAMIC_DRAW);
    }

    // ---------------------------------------------------------- behaviour
    function setSection(key) {
        if (!SECTIONS[key]) return;
        if (key === S.section) return;
        S.section = key;
        const sec = SECTIONS[key];
        S.tRotX = sec.rx;
        S.tRotY = sec.ry;
        // fade old region lights out, new ones in
        S.regions.forEach((r) => { r.target = 0; });
        (sec.regions || []).forEach((c) => S.regions.push({ c, amt: 0, target: 1 }));
        S.wave = key === 'hero' || key === 'contact' ? 1 : 0.25;
        spawnSource(2);
        if (key === 'dvsi') pulseDVSI();
        kick();
    }

    // nearest cortical source point to an anatomical target (so activity sits on gray matter)
    function nearestPoint(x, y, z) {
        let best = 0, bd = Infinity;
        for (let i = 0; i < ptsCount; i++) {
            const dx = positions[i * 3] - x, dy = positions[i * 3 + 1] - y, dz = positions[i * 3 + 2] - z;
            const d = dx * dx + dy * dy + dz * dz;
            if (d < bd) { bd = d; best = i; }
        }
        return [positions[best * 3], positions[best * 3 + 1], positions[best * 3 + 2]];
    }

    // Illustrative evoked-response sequences (X lateral, Y superior, Z anterior).
    // Each step: [delay s, x, y, z, peak amplitude]
    const SCENARIOS = [
        // visual: bilateral occipital → parietal (P300-like) → fronto-central
        [[0, -1.3, 0.2, -4.8, 1], [0.04, 1.3, 0.2, -4.8, 0.9], [0.32, 0, 3.4, -2.6, 0.85], [0.6, 0, 3.0, 1.2, 0.55]],
        // auditory: bilateral superior temporal → frontal
        [[0, -4.2, -0.4, 0.2, 0.95], [0.02, 4.2, -0.4, 0.2, 0.95], [0.3, 0, 2.4, 2.8, 0.6]],
        // motor: left precentral hand area with supplementary motor area
        [[0, 0, 4.0, 0.6, 0.6], [0.12, -2.4, 3.6, 0.2, 1]],
        // single focal source anywhere (a localisation test case)
        null
    ];

    function emit(x, y, z, amp, delay) {
        S.pending.push({ t: delay, x, y, z, amp });
    }

    function spawnSource(count) {
        if (!positions) return;
        for (let n = 0; n < (count || 1); n++) {
            const i = Math.floor(Math.random() * ptsCount) * 3;
            emit(positions[i], positions[i + 1], positions[i + 2], 0.8 + Math.random() * 0.2, n * 0.15);
        }
    }

    function spawnScenario() {
        if (!positions) return;
        const sc = SCENARIOS[Math.floor(Math.random() * SCENARIOS.length)];
        if (!sc) { spawnSource(1); return; }
        sc.forEach(([d, x, y, z, a]) => {
            const p = nearestPoint(x + (Math.random() - 0.5) * 0.8, y + (Math.random() - 0.5) * 0.6, z + (Math.random() - 0.5) * 0.8);
            emit(p[0], p[1], p[2], a, d);
        });
    }

    function startPending(dt) {
        S.pending.forEach((p) => { p.t -= dt; });
        S.pending = S.pending.filter((p) => {
            if (p.t > 0) return true;
            const s = S.sources.find((x) => !x.on) || S.sources.reduce((a, b) => (a.life > b.life ? a : b));
            s.x = p.x; s.y = p.y; s.z = p.z; s.amp = p.amp;
            s.age = 0; s.on = true;
            return false;
        });
    }

    // evoked-response envelope: fast rise (~80 ms), slower decay (~0.55 s), small 10 Hz ripple
    const RISE = 0.08, DECAY = 0.55, LIFE = 2.0;
    const ENV_PEAK = (() => { let m = 0; for (let t = 0; t < 1; t += 0.001) m = Math.max(m, (1 - Math.exp(-t / RISE)) * Math.exp(-t / DECAY)); return m; })();

    // The DVSI motif: volume collapses to the 7x7x7 input lattice and re-expands,
    // then up to five candidate centers light up.
    function pulseDVSI() {
        const now = performance.now();
        if (now < S.dvsiCooldown || reduceMotion.matches) { spawnSource(3); return; }
        S.dvsiCooldown = now + 9000;
        tween('morph', 0.18, 1100, easeInOut).then(() => tween('morph', 1, 1900, easeInOut)).then(() => spawnSource(5));
        // also re-measure the hero copy after fonts settle
        updateClearRect();
    }

    function snap() {
        if (reduceMotion.matches) return Promise.resolve();
        return tween('scatter', 1, 380, (t) => t * t);
    }
    function snapHalf() {
        if (reduceMotion.matches) { S.half = 1; kick(); return Promise.resolve(); }
        return tween('half', 1, 1200, (t) => t * t * t);
    }
    function restoreHalf() {
        if (reduceMotion.matches) { S.half = 0; kick(); return Promise.resolve(); }
        return tween('half', 0, 1200, (t) => 1 - Math.pow(1 - t, 3));
    }
    function reassemble() {
        if (reduceMotion.matches) { S.scatter = 0; kick(); return Promise.resolve(); }
        return tween('scatter', 0, 1000, (t) => 1 - Math.pow(1 - t, 4));
    }

    function replayIntro() {
        if (reduceMotion.matches) { S.morph = 1; S.alpha = 1; kick(); return; }
        S.morph = 0;
        const cinema = S.style === 'cinema';
        S.alpha = 0;
        // lattice fades in, contracts slightly (anticipation), blooms into the brain, then settles
        S.punch = 0;
        tween('alpha', 1, cinema ? 700 : 500, easeOut);
        tween('punch', -0.07, 460, easeOut, cinema ? 260 : 100).then(() => tween('punch', 0, 700, (t) => 1 - Math.pow(1 - t, 3)));
        const dur = cinema ? 2600 : 1900;
        tween('morph', 1, dur, (t) => easeInOut(t), cinema ? 700 : 520).then(() => {
            tween('punch', 0.02, 220, easeOut).then(() => tween('punch', 0, 900, (t) => 1 - Math.pow(1 - t, 3)));
        });
    }

    // layout: where the brain sits for each style, hero vs. body
    function layoutTarget() {
        const w = width, mobile = w < 900;
        const hp = S.heroP; // 0 at top, 1 after the hero
        let hx, hy, hs, ha, bx, by, bs, ba;
        if (S.style === 'paper') {
            if (mobile) { hx = 0; hy = 0.60; hs = 0.62; ha = 0.75; }
            else { hx = 0.50; hy = 0.0; hs = 0.92; ha = 1; }
            // body: a quiet figure in the right margin, never behind running text
            bx = mobile ? 0 : 0.78; by = 0; bs = mobile ? 1.0 : 0.8; ba = mobile ? 0.08 : (S.theme === 'dark' ? 0.16 : 0.13);
        } else {
            hx = 0; hy = mobile ? 0.12 : 0.04; hs = mobile ? 0.95 : 1.12; ha = S.theme === 'dark' ? 1 : 0.5;
            bx = 0; by = 0; bs = 1.05; ba = 0.38;
        }
        const e = easeInOut(hp);
        return { x: hx + (bx - hx) * e, y: hy + (by - hy) * e, s: hs + (bs - hs) * e, a: ha + (ba - ha) * e };
    }

    // --------------------------------------------------------------- loop
    let raf = 0, last = 0, timeAcc = 0;
    function kick() { if (!raf && started && !document.hidden) raf = requestAnimationFrame(frame); }

    function frame(now) {
        raf = 0;
        const dt = Math.min(0.05, last ? (now - last) / 1000 : 0.016);
        last = now;
        const still = reduceMotion.matches;
        if (!still) timeAcc += dt;

        // tweens
        let tweening = false;
        S.tweens = S.tweens.filter((t) => {
            if (now < t.start) { tweening = true; return true; }
            const k = clamp01((now - t.start) / t.dur);
            S[t.key] = t.from + (t.to - t.from) * t.ease(k);
            if (k >= 1) { t.resolve(); return false; }
            tweening = true;
            return true;
        });

        // critically damped springs: smooth, no overshoot, frame-rate independent
        const spr = (key, target, omega) => {
            if (still) { S[key] = target; S.v[key] = 0; return; }
            const v = S.v[key] || 0, x = S[key] - target;
            const e = Math.exp(-omega * dt), tmp = (v + omega * x) * dt;
            S[key] = target + (x + tmp) * e;
            S.v[key] = (v - omega * tmp) * e;
        };
        const f = still ? 1 : 1 - Math.pow(0.0009, dt);
        spr('rotX', S.tRotX, 3.0);
        spr('rotY', S.tRotY, 3.0);
        spr('parX', S.tParX, 2.6);
        spr('parY', S.tParY, 2.6);
        if (!S.drag) {
            // release: glide with the throw velocity, then ease back to rest slowly
            if (S.dragSet) { S.v.dragX = S.dvx; S.v.dragY = S.dvy; S.dragSet = false; }
            spr('dragX', 0, 1.5);
            spr('dragY', 0, 1.5);
        } else { S.v.dragX = 0; S.v.dragY = 0; }
        if (!still) S.autoYaw += dt * (S.style === 'cinema' ? 0.06 : 0.035);

        const L = layoutTarget();
        spr('shiftX', L.x, 3.6);
        spr('shiftY', L.y, 3.6);
        spr('scale', L.s, 3.6);
        const layoutAlpha = L.a;
        S.lineVis += ((S.morph > 0.92 ? 1 : 0) - S.lineVis) * f * 0.5;

        // regions
        S.regions.forEach((r) => { r.amt += (r.target - r.amt) * f * 0.3; });
        S.regions = S.regions.filter((r) => r.target > 0 || r.amt > 0.01).slice(-4);

        // sources (candidate centers)
        if (!still) {
            S.nextSource -= dt;
            if (S.nextSource <= 0 && S.morph > 0.95) {
                spawnScenario();
                S.nextSource = (S.style === 'cinema' ? 2.2 : 3.4) + Math.random() * 1.6;
            }
            startPending(dt);
        }
        let anySource = false;
        S.sources.forEach((s, i) => {
            let w = 0;
            if (s.on) {
                s.age += still ? 0 : dt;
                if (s.age >= LIFE) { s.on = false; }
                else {
                    const t = s.age;
                    const env = (1 - Math.exp(-t / RISE)) * Math.exp(-t / DECAY) / ENV_PEAK;
                    w = s.amp * env * (0.9 + 0.1 * Math.sin(t * 62.8));
                    anySource = w > 0.05 || anySource;
                }
            }
            // activity spreads a little across the cortex as it evolves
            SRC_R[i] = s.on ? 1.05 + Math.min(1, s.age / 0.6) * 0.7 : 1;
            SRC_AGE[i] = s.on ? s.age : 0;
            markData[i * 4] = s.x; markData[i * 4 + 1] = s.y; markData[i * 4 + 2] = s.z; markData[i * 4 + 3] = w;
        });

        // camera
        const pitch = S.rotX + S.parY + S.dragX;
        const yaw = S.rotY + S.parX + S.dragY + Math.sin(S.autoYaw) * 0.18;
        const aspect = width / height;
        let R = 26.5 / S.scale;
        if (aspect < 1) R *= Math.min(2.0, 1.1 / aspect);
        const ex = R * Math.cos(pitch) * Math.sin(yaw), ey = R * Math.sin(pitch), ez = R * Math.cos(pitch) * Math.cos(yaw);
        lookAt(V, ex, ey, ez);
        mul(MVP, P, V);

        const pal = S.palette;
        const alpha = S.alpha * layoutAlpha;

        gl.clearColor(0, 0, 0, 0);
        gl.clear(gl.COLOR_BUFFER_BIT);
        gl.enable(gl.BLEND);
        if (pal.additive) gl.blendFunc(gl.SRC_ALPHA, gl.ONE);
        else gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);

        // arcs
        if (S.lineVis > 0.01 && lineCount) {
            gl.useProgram(progLines);
            const u = progLines.u;
            gl.uniformMatrix4fv(u.uMVP, false, MVP);
            gl.uniform2f(u.uShift, S.shiftX, S.shiftY);
            gl.uniform1f(u.uTime, timeAcc);
            gl.uniform1f(u.uVis, S.lineVis * (S.style === 'paper' ? 0.55 : 0.75));
            gl.uniform1f(u.uScatter, S.scatter);
            gl.uniform1f(u.uHalf, S.half);
            gl.uniform1f(u.uAlpha, alpha);
            gl.uniform3fv(u.uLine, pal.line);
            gl.uniform4fv(u.uSrc, markData);
            gl.uniform1fv(u.uSrcAge, SRC_AGE);
            bindAttr(progLines, 'aA', bufLA, 3);
            bindAttr(progLines, 'aB', bufLB, 3);
            bindAttr(progLines, 'aT', bufLT, 2);
            gl.drawArrays(gl.LINES, 0, lineCount);
            ['aA', 'aB', 'aT'].forEach((n) => gl.disableVertexAttribArray(progLines.a[n]));
        }

        // points
        gl.useProgram(progPts);
        const u = progPts.u;
        gl.uniformMatrix4fv(u.uMVP, false, MVP);
        gl.uniformMatrix4fv(u.uMV, false, V);
        gl.uniform2f(u.uShift, S.shiftX, S.shiftY);
        gl.uniform1f(u.uTime, timeAcc);
        gl.uniform1f(u.uMorph, S.morph);
        gl.uniform1f(u.uScatter, S.scatter);
        gl.uniform1f(u.uSize, pal.size * (coarse ? 1.1 : 1));
        gl.uniform1f(u.uProj, projScale);
        gl.uniform1f(u.uWave, S.wave * (S.style === 'cinema' ? 1 : 0.6));
        gl.uniform1f(u.uAlpha, alpha);
        gl.uniform1f(u.uAdditive, pal.additive);
        gl.uniform1f(u.uPunch, S.punch);
        gl.uniform1f(u.uHalf, S.half);
        gl.uniform1f(u.uFocus, R);
        gl.uniform1f(u.uDof, 0.45 + 0.55 * pal.soft);
        gl.uniform1f(u.uSoft, pal.soft);
        gl.uniform3fv(u.uBase0, pal.base0);
        gl.uniform3fv(u.uBase1, pal.base1);
        gl.uniform3fv(u.uReg, pal.reg);
        gl.uniform3fv(u.uHot0, pal.hot0);
        gl.uniform3fv(u.uHot1, pal.hot1);
        gl.uniform3fv(u.uHot2, pal.hot2);
        gl.uniform1fv(u.uSrcR, SRC_R);
        gl.uniform4f(u.uClear, CLEAR[0], CLEAR[1], CLEAR[2], CLEAR[3]);
        gl.uniform1f(u.uClearAmt, S.heroP < 1 ? (S.style === 'cinema' ? (S.theme === 'dark' ? 0.4 : 0.55) : 0.6) * (1 - S.heroP) : 0);
        REG.fill(0); AMT.fill(0);
        const reg = REG, amt = AMT;
        S.regions.forEach((r, i) => { reg.set(r.c, i * 4); amt[i] = r.amt; });
        for (let i = S.regions.length; i < 4; i++) reg[i * 4 + 3] = 1;
        gl.uniform4fv(u.uRegion, reg);
        gl.uniform1fv(u.uRegionAmt, amt);
        gl.uniform4fv(u.uSrc, markData);
        bindAttr(progPts, 'aPos', bufPos, 3);
        bindAttr(progPts, 'aCube', bufCube, 3);
        bindAttr(progPts, 'aSeed', bufSeed, 2);
        gl.drawArrays(gl.POINTS, 0, ptsCount);
        ['aPos', 'aCube', 'aSeed'].forEach((n) => gl.disableVertexAttribArray(progPts.a[n]));

        // candidate-center markers
        if (anySource && S.scatter < 0.5) {
            gl.useProgram(progMark);
            const m = progMark.u;
            gl.uniformMatrix4fv(m.uMVP, false, MVP);
            gl.uniformMatrix4fv(m.uMV, false, V);
            gl.uniform2f(m.uShift, S.shiftX, S.shiftY);
            gl.uniform1f(m.uProj, projScale);
            gl.uniform1f(m.uAlpha, alpha * (S.style === 'paper' ? 0.7 : 0.9) * (1 - S.scatter * 2));
            gl.uniform3fv(m.uMark, pal.mark);
            gl.bindBuffer(gl.ARRAY_BUFFER, bufMark);
            gl.bufferSubData(gl.ARRAY_BUFFER, 0, markData);
            bindAttr(progMark, 'aSrc', bufMark, 4);
            gl.drawArrays(gl.POINTS, 0, 5);
            gl.disableVertexAttribArray(progMark.a.aSrc);
        }

        // keep running while anything moves; reduced motion renders on demand only
        const settling = Math.abs(S.tRotX - S.rotX) + Math.abs(S.tRotY - S.rotY) + Math.abs(L.a - layoutAlpha) +
            Math.abs(L.x - S.shiftX) + Math.abs(L.s - S.scale) + Math.abs(S.dragX) + Math.abs(S.dragY) > 0.001;
        if (!still || tweening || settling || S.drag) raf = requestAnimationFrame(frame);
    }

    // -------------------------------------------------------------- events
    function onPointerMove(e) {
        if (coarse) return;
        const nx = (e.clientX / width) * 2 - 1, ny = -(e.clientY / height) * 2 + 1;
        S.tParX = nx * 0.10; S.tParY = ny * 0.07;
        if (S.drag) {
            const ddy = (e.clientX - S.px) * 0.006, ddx = -(e.clientY - S.py) * 0.006;
            S.dragY += ddy; S.dragX += ddx;
            S.dragX = Math.max(-1.2, Math.min(1.2, S.dragX));
            const tn = performance.now(), dtm = Math.max(8, tn - (S.pt || tn - 16)) / 1000;
            S.dvy = S.dvy * 0.5 + (ddy / dtm) * 0.5; S.dvx = S.dvx * 0.5 + (ddx / dtm) * 0.5;
            S.pt = tn;
            S.px = e.clientX; S.py = e.clientY;
        }
        kick();
    }
    function onPointerDown(e) {
        if (e.target.closest('a, button, input, textarea, .glass-card, nav, .hero-copy, .style-switch')) return;
        S.drag = true; S.px = e.clientX; S.py = e.clientY; S.dvx = 0; S.dvy = 0; S.pt = 0;
    }
    const heroCopy = document.querySelector('.hero-copy');
    function updateClearRect() {
        if (!heroCopy || !width) return;
        const r = heroCopy.getBoundingClientRect();
        CLEAR[0] = r.left / width * 2 - 1;
        CLEAR[2] = r.right / width * 2 - 1;
        CLEAR[1] = 1 - r.bottom / height * 2;
        CLEAR[3] = 1 - r.top / height * 2;
    }
    function onScroll() {
        S.heroP = clamp01(window.scrollY / (window.innerHeight * 0.75));
        updateClearRect();
        kick();
    }

    function observeSections() {
        const ids = Object.keys(SECTIONS).filter((k) => k !== 'hero');
        const els = ids.map((id) => document.getElementById(id)).filter(Boolean);
        const visible = new Map();
        const io = new IntersectionObserver((entries) => {
            entries.forEach((en) => visible.set(en.target.id, en.isIntersecting));
            if (window.scrollY < window.innerHeight * 0.4) { setSection('hero'); return; }
            // last visible in document order wins for nested sections (dvsi inside research)
            let pick = null;
            els.forEach((el) => { if (visible.get(el.id)) pick = el.id; });
            if (pick) setSection(pick);
        }, { rootMargin: '-45% 0px -45% 0px' });
        els.forEach((el) => io.observe(el));
    }

    // --------------------------------------------------------------- start
    async function start() {
        if (started) return;
        canvas = document.createElement('canvas');
        canvas.setAttribute('aria-hidden', 'true');
        const opts = { alpha: true, antialias: false, premultipliedAlpha: false, powerPreference: 'high-performance', preserveDrawingBuffer: false };
        gl = canvas.getContext('webgl', opts) || canvas.getContext('experimental-webgl', opts);
        if (!gl) return;

        let raw;
        try {
            const res = await fetch('graymatter_coords.json');
            raw = await res.json();
        } catch (e) { return; }

        try {
            progPts = compile(POINT_VS, POINT_FS);
            progLines = compile(LINE_VS, LINE_FS);
            progMark = compile(MARK_VS, MARK_FS);
        } catch (e) { console.warn('Brain shader error', e); return; }

        buildGeometry(raw);
        container.appendChild(canvas);
        readStyle();
        started = true;
        resize();
        onScroll();
        S.shiftX = layoutTarget().x; S.shiftY = layoutTarget().y; S.scale = layoutTarget().s;
        replayIntro();
        observeSections();

        window.addEventListener('resize', resize, { passive: true });
        window.addEventListener('scroll', onScroll, { passive: true });
        window.addEventListener('pointermove', onPointerMove, { passive: true });
        window.addEventListener('pointerdown', onPointerDown, { passive: true });
        window.addEventListener('pointerup', () => { if (S.drag) { S.drag = false; S.dragSet = true; if (performance.now() - (S.pt || 0) > 90) { S.dvx = 0; S.dvy = 0; } kick(); } }, { passive: true });
        document.addEventListener('visibilitychange', () => { if (!document.hidden) { last = 0; kick(); } });
        reduceMotion.addEventListener && reduceMotion.addEventListener('change', kick);
        new MutationObserver(() => { readStyle(); if (S.style === 'paper' && S.half > 0) restoreHalf(); kick(); })
            .observe(document.documentElement, { attributes: true, attributeFilter: ['data-style', 'data-theme'] });
        canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); cancelAnimationFrame(raf); raf = 0; started = false; });
    }

    window.Brain = {
        setSection,
        snap,
        snapHalf,
        restoreHalf,
        reassemble,
        replayIntro,
        pulseDVSI,
        get ready() { return started; }
    };
    window.focusBrainRegion = setSection; // backwards compatibility

    // Start right after first paint: the page is already visible, then the brain fades in.
    function schedule() {
        const go = () => start();
        if ('requestIdleCallback' in window) requestIdleCallback(go, { timeout: 900 });
        else setTimeout(go, 200);
    }
    if (document.readyState === 'complete') schedule();
    else window.addEventListener('load', schedule, { once: true });
})();
