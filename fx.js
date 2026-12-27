/* Fonds animés de WikiDuel (dessinés en direct, sans image) : plein écran après un 10/10 au quiz,
   puis bannières derrière le profil et les lignes de classement.
   Ajouter un fond : une entrée dans LIST (id de 2 à 12 lettres minuscules) ET dans FX_IDS de functions/index.js.
   Bannières rares : même chose dans RARE et FX_RARE ; elles demandent d'avoir déjà toutes celles de LIST. */
(function () {
  'use strict';
  const TAU = Math.PI * 2;
  const media = q => !!(window.matchMedia && matchMedia(q).matches);
  const isDark = () => media('(prefers-color-scheme: dark)'), isCalm = () => media('(prefers-reduced-motion: reduce)');
  const FONT = '"Bricolage Grotesque", system-ui, sans-serif', MONO = 'ui-monospace, Consolas, Menlo, monospace';

  /* ---------- Outils ---------- */
  function hsl(h, s, l) {
    h = ((h % 360) + 360) % 360;
    const a = s * Math.min(l, 1 - l), f = n => { const k = (n + h / 30) % 12; return 255 * (l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1))); };
    return [f(0), f(8), f(4)];
  }
  // Couleur d'une teinte ; o.red (0 à 1) la fait virer au rouge (compte à rebours de la mort subite).
  function rgb(h, o) {
    const l = o.dark ? .64 : .46, a = hsl(h, .85, l), r = o.red || 0;
    if (!r) return a;
    const b = hsl(350 + (((h % 60) + 60) % 60) * .8, .88, l);
    return a.map((v, i) => v + (b[i] - v) * r);
  }
  const ink = (h, al, o) => { const c = rgb(h, o); return 'rgba(' + (c[0] | 0) + ',' + (c[1] | 0) + ',' + (c[2] | 0) + ',' + al + ')'; };
  const rand = n => { const x = Math.sin(n * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); };
  const tri = x => { x = ((x % 2) + 2) % 2; return x < 1 ? x : 2 - x; };
  const memo = {}, once = (k, f) => memo[k] || (memo[k] = f());
  // Motifs centrés : un seul en plein écran, une frise dans une bannière.
  function spots(w, h, o, k) {
    if (!o.mini) return [[w / 2, h / 2, Math.hypot(w, h) / 2]];
    const step = h * (k || 1.35), n = Math.ceil(w / step), out = [];
    for (let i = 0; i <= n; i++) out.push([w - step * (i + .3), h / 2, h * .72, i]);
    return out;
  }
  const at = (c, x, y, a, s, f) => { c.save(); c.translate(x, y); c.rotate(a); if (s !== 1) c.scale(s, s); f(); c.restore(); };

  /* ---------- Formes calculées une seule fois ---------- */
  function koch(level) {
    return once('koch' + level, () => {
      let p = [0, 1, 2, 3].map(i => [Math.cos(-Math.PI / 2 + i * TAU / 3), Math.sin(-Math.PI / 2 + i * TAU / 3)]);
      for (let l = 0; l < level; l++) {
        const q = [];
        for (let i = 0; i + 1 < p.length; i++) {
          const [x1, y1] = p[i], [x2, y2] = p[i + 1], dx = (x2 - x1) / 3, dy = (y2 - y1) / 3;
          q.push([x1, y1], [x1 + dx, y1 + dy], [x1 + 1.5 * dx + dy * .866, y1 + 1.5 * dy - dx * .866], [x1 + 2 * dx, y1 + 2 * dy]);
        }
        q.push(p[p.length - 1]); p = q;
      }
      const path = new Path2D(); p.forEach(([x, y], i) => (i ? path.lineTo(x, y) : path.moveTo(x, y))); path.closePath();
      return path;
    });
  }
  function sierpinski(depth) {
    return once('sier' + depth, () => {
      const path = new Path2D(), H = Math.tan(Math.PI / 6);
      (function t(x, y, s, d) {
        if (!d) { path.moveTo(x, y); path.lineTo(x + s, y - s * H); path.lineTo(x + s, y + s * H); path.closePath(); return; }
        s /= 2; t(x, y, s, d - 1); t(x + s, y - s * H, s, d - 1); t(x + s, y + s * H, s, d - 1);
      })(0, 0, 1, depth);
      return path;
    });
  }
  function dragon(order) {
    return once('dragon' + order, () => {
      const p = [[0, 0]]; let x = 0, y = 0, d = 0;
      for (let i = 1; i <= 1 << order; i++) {
        x += [1, 0, -1, 0][d]; y += [0, 1, 0, -1][d]; p.push([x, y]);
        d = (d + ((((i & -i) << 1) & i) ? 3 : 1)) % 4;
      }
      const xs = p.map(q => q[0]), ys = p.map(q => q[1]), x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
      const s = 2 / Math.hypot(x1 - x0, y1 - y0);
      return p.map(q => [(q[0] - (x0 + x1) / 2) * s, (q[1] - (y0 + y1) / 2) * s]);
    });
  }
  function fern(n) {
    return once('fern' + n, () => {
      const bands = Array.from({ length: 10 }, () => new Path2D()); let x = 0, y = 0;
      for (let i = 0; i < n; i++) {
        const r = rand(i + .5); let a, b;
        if (r < .01) { a = 0; b = .16 * y; }
        else if (r < .86) { a = .85 * x + .04 * y; b = -.04 * x + .85 * y + 1.6; }
        else if (r < .93) { a = .2 * x - .26 * y; b = .23 * x + .22 * y + 1.6; }
        else { a = -.15 * x + .28 * y; b = .26 * x + .24 * y + .44; }
        x = a; y = b;
        bands[Math.min(9, Math.floor(y))].rect(x / 10, -y / 10, .0055, .0055);
      }
      return bands;
    });
  }
  // Attracteur de Lorenz, centré et ramené à un rayon de 1 environ.
  function lorenz(n) {
    return once('lorenz' + n, () => {
      const p = []; let x = 1, y = 1, z = 20;
      for (let i = -400; i < n; i++) {
        const e = .009, a = 10 * (y - x), b = x * (28 - z) - y, c = x * y - 8 / 3 * z;
        x += a * e; y += b * e; z += c * e; if (i >= 0) p.push([x / 25, y / 25, (25 - z) / 25]);
      }
      return p;
    });
  }
  // Décimales de pi (formule de Machin, en entiers exacts).
  const pi = () => once('pi', () => {
    const N = 2400, one = 10n ** BigInt(N + 10);
    const atan = q => { const n = BigInt(q), n2 = n * n; let t = one / n, s = t, k = 3n, sg = -1n; while (t) { t /= n2; s += sg * (t / k); sg = -sg; k += 2n; } return s; };
    const d = (4n * (4n * atan(5) - atan(239)) / 10n ** 10n).toString();
    return d[0] + ',' + d.slice(1);
  });

  /* ---------- Les fonds ---------- */
  const LIST = [
    { id: 'arbre', name: 'Arbre kaléidoscope', draw(c, w, h, t, o) {
      const D = o.mini ? 5 : 7, open = .62 + .3 * Math.sin(t * .9), grow = Math.min(D, t * 4.5);
      spots(w, h, o, 1.9).forEach(([x, y, R]) => {
        const len = R * (o.mini ? .3 : .25), paths = Array.from({ length: D }, () => new Path2D());
        (function branch(px, py, a, l, k) {
          const part = Math.max(0, Math.min(1, grow - k)); if (!part) return;
          const x2 = px + Math.cos(a) * l * part, y2 = py + Math.sin(a) * l * part;
          paths[k].moveTo(px, py); paths[k].lineTo(x2, y2);
          if (k + 1 < D) { branch(x2, y2, a - open, l * .74, k + 1); branch(x2, y2, a + open, l * .74, k + 1); }
        })(o.mini ? 0 : len * .55, 0, 0, len, 0);
        c.lineCap = 'round';
        const arms = o.mini ? 6 : 8;
        for (let k = 0; k < D; k++) {
          c.lineWidth = o.mini ? Math.max(.8, 2.4 - k * .4) : Math.max(1, 6 - k * .8); c.strokeStyle = ink(262 + k * 26 + t * 40, .85, o);
          for (let i = 0; i < arms; i++) at(c, x, y, i * TAU / arms + t * .22, 1, () => c.stroke(paths[k]));
        }
      });
    } },
    { id: 'flocon', name: 'Flocon de Koch', draw(c, w, h, t, o) {
      const N = o.mini ? 4 : 7, shape = koch(o.mini ? 3 : Math.min(4, Math.floor(t * 3)));
      spots(w, h, o, 1.6).forEach(([x, y, R]) => {
        for (let k = 0; k < N; k++) {
          const z = (k + t * .4) % N, s = R * (o.mini ? .22 : .16) * Math.pow(o.mini ? 1.6 : 1.42, z), al = Math.min(1, z, (N - z) * 1.2);
          c.lineWidth = (o.mini ? 1.6 : 3) / s; c.lineJoin = 'round'; c.strokeStyle = ink(185 + k * 14, .9 * al, o);
          at(c, x, y, (k % 2 ? 1 : -1) * t * .12 + k * .26, s, () => c.stroke(shape));
        }
      });
    } },
    { id: 'triangle', name: 'Triangle de Sierpiński', draw(c, w, h, t, o) {
      const shape = sierpinski(o.mini ? 4 : 6), z = Math.pow(2, (t * .35) % 1);
      spots(w, h, o, 1.5).forEach(([x, y, R]) => {
        for (let i = 0; i < 6; i++) {
          c.fillStyle = ink(25 + (i % 2) * 28 + 14 * Math.sin(t + i), Math.min(.85, t * 1.2), o);
          at(c, x, y, i * TAU / 6 + t * .1, R * (o.mini ? .75 : .85) * z, () => c.fill(shape));
        }
      });
    } },
    { id: 'julia', name: 'Ensemble de Julia', draw(c, w, h, t, o) {
      const W = o.mini ? 120 : 120, H = Math.max(8, Math.round(W * h / w)), st = o.st, IT = o.mini ? 26 : 38;
      if (!st.cv || st.cv.width !== W || st.cv.height !== H) { st.cv = document.createElement('canvas'); st.cv.width = W; st.cv.height = H; st.cx = st.cv.getContext('2d'); st.im = st.cx.createImageData(W, H); }
      const a = 1.9 + t * .16, cr = .7885 * Math.cos(a), ci = .7885 * Math.sin(a), px = st.im.data, tall = h > w;
      const span = o.mini ? 1.5 / H : 3.1 / Math.max(W, H), lut = [];
      for (let i = 0; i <= IT; i++) lut.push(rgb(285 + i * 9 - t * 25, o));
      for (let j = 0, p = 0; j < H; j++) for (let i = 0; i < W; i++, p += 4) {
        let u = (i - W / 2) * span, v = (j - H / 2) * span, n = 0;
        if (tall) { const s = u; u = v; v = s; }
        if (o.mini) u = ((u + 1.5) % 3 + 3) % 3 - 1.5; // le motif se répète dans la largeur
        while (n < IT) { const uu = u * u, vv = v * v; if (uu + vv > 4) break; v = 2 * u * v + ci; u = uu - vv + cr; n++; }
        const q = lut[n]; px[p] = q[0]; px[p + 1] = q[1]; px[p + 2] = q[2]; px[p + 3] = n < 3 ? 0 : Math.min(235, (n - 2) * 26);
      }
      st.cx.putImageData(st.im, 0, 0); c.imageSmoothingEnabled = true; c.globalAlpha *= Math.min(1, t * 1.5); c.drawImage(st.cv, 0, 0, w, h); c.globalAlpha = 1;
    } },
    { id: 'dragon', name: 'Courbe du dragon', draw(c, w, h, t, o) {
      const p = dragon(o.mini ? 9 : 12), n = o.mini ? p.length : Math.min(p.length, Math.floor(p.length * Math.pow(Math.min(1, t / 4), 1.6)) + 2), B = 12, arms = o.mini ? 1 : 2;
      spots(w, h, o, 1.5).forEach(([x, y, R]) => {
        const s = R * (o.mini ? 1 : 1.15); c.lineJoin = 'round';
        for (let b = 0; b < B; b++) {
          const from = Math.floor(b * p.length / B), to = Math.min(n - 1, Math.floor((b + 1) * p.length / B)); if (to <= from) break;
          const path = new Path2D(); path.moveTo(p[from][0], p[from][1]); for (let i = from + 1; i <= to; i++) path.lineTo(p[i][0], p[i][1]);
          c.lineWidth = (o.mini ? 1.6 : 3) / s; c.strokeStyle = ink(100 + b * 9 + 50 * Math.sin(t * .8 - b * .5), .9, o);
          for (let k = 0; k < arms; k++) at(c, x, y, t * .12 + k * Math.PI / 2, s, () => c.stroke(path));
        }
      });
    } },
    { id: 'fougere', name: 'Fougère de Barnsley', draw(c, w, h, t, o) {
      const bands = fern(o.mini ? 2600 : 9000), grow = o.mini ? 10 : t * 4;
      const put = (x, y, a, s, k) => at(c, x, y, a + .07 * Math.sin(t * 1.1 + k), s, () => bands.forEach((b, i) => {
        const al = Math.max(0, Math.min(1, grow - i)); if (!al) return;
        c.fillStyle = ink(95 + i * 8 + 12 * Math.sin(t + k), al * .9, o); c.fill(b);
      }));
      if (o.mini) for (let i = 0; i * h * 1.15 < w + h; i++) put(w - i * h * 1.15, h * 1.08, .35, h * 1.15, i);
      else { const s = h * .5; put(w * .5, h, 0, s, 0); put(w * .5, 0, Math.PI, s, 1); put(0, h * .8, .5, s * .7, 2); put(w, h * .2, Math.PI + .5, s * .7, 3); }
    } },
    { id: 'pi', name: 'Décimales de π', draw(c, w, h, t, o) {
      const cell = o.mini ? 13 : Math.max(16, Math.sqrt(w * h / 900)), cols = Math.max(1, Math.floor(w / cell)), rows = Math.max(1, Math.floor(h / (cell * 1.2)));
      const cw = w / cols, ch = h / rows, all = cols * rows, s = pi(), T = o.mini ? 9 : 6.5, page = Math.floor(t / (T + 3)), tt = t % (T + 3);
      const n = Math.min(all, Math.floor(all * tt / T) + 1), fade = Math.min(1, (T + 3 - tt) * 2);
      c.font = '700 ' + Math.round(cell * 1.02) + 'px ' + MONO; c.textAlign = 'center'; c.textBaseline = 'middle';
      const cols10 = Array.from({ length: 11 }, (_, d) => ink(d * 36 + 200, .8 * fade, o));
      for (let i = 0; i < n; i++) {
        const g = s[(page * all + i) % s.length], x = (i % cols + .5) * cw, y = (Math.floor(i / cols) + .5) * ch, young = n - i < 14 && n < all;
        c.fillStyle = young ? (o.dark ? '#fff' : '#17182c') : cols10[g === ',' ? 10 : +g]; c.fillText(g, x, y);
      }
    } },
    { id: 'veille', name: 'Écran de veille', draw(c, w, h, t, o) {
      const fs = o.mini ? Math.min(17, h * .22) : Math.min(38, w * .1), lh = fs * 1.7; c.font = '800 ' + fs + 'px ' + FONT; c.textAlign = 'center'; c.textBaseline = 'middle';
      const lw = c.measureText('WikiDuel').width + fs, X = w - lw, Y = h - lh;
      // Plein écran : le logo touche pile un coin toutes les 4,3 s, comme on en rêvait tous.
      const ux = q => (o.mini ? q * 34 / Math.max(1, X) + .7 : q * 3 / 4.3), uy = q => (o.mini ? q * 13 / Math.max(1, Y) : q * 2 / 4.3);
      const hue = q => (Math.floor(ux(q)) + Math.floor(uy(q))) * 67 + 262, N = o.mini ? 6 : 16;
      for (let k = N; k >= 0; k--) {
        const q = Math.max(0, t - k * (o.mini ? .22 : .05)), x = tri(ux(q)) * X, y = tri(uy(q)) * Y, al = k ? .28 * (1 - k / (N + 1)) : 1;
        c.beginPath(); if (c.roundRect) c.roundRect(x, y, lw, lh, lh / 2.6); else c.rect(x, y, lw, lh);
        c.lineWidth = o.mini ? 1.6 : 3; c.strokeStyle = ink(hue(q), al, o);
        if (k) { c.stroke(); continue; }
        c.fillStyle = ink(hue(q), .95, o); c.fill(); c.fillStyle = o.dark ? '#10131f' : '#fff'; c.fillText('WikiDuel', x + lw / 2, y + lh / 2 + fs * .04);
      }
      const e = t % 4.3;
      if (!o.mini && t > 4.3 && e < 1.1) { // coin touché : confettis
        const x = tri(ux(t - e)) * w, y = tri(uy(t - e)) * h;
        for (let i = 0; i < 60; i++) { const a = rand(i) * TAU, d = (90 + rand(i + 99) * 300) * e; c.fillStyle = ink(i * 47, 1 - e / 1.1, o); c.fillRect(x + Math.cos(a) * d, y + Math.sin(a) * d + 160 * e * e, 8, 8); }
      }
    } },
    { id: 'alphabets', name: 'Pluie d’alphabets', draw(c, w, h, t, o) {
      const G = 'WΩЖ維あअعשกAéßΨЩ字カक한ქԱλДñ文のमخמमZ', cell = o.mini ? 13 : 21, cols = Math.ceil(w / cell), L = o.mini ? 7 : 17;
      c.font = '700 ' + cell * .92 + 'px ' + FONT; c.textAlign = 'center'; c.textBaseline = 'middle';
      const rows = h / cell + L;
      for (let i = 0; i < cols; i++) {
        const v = (o.mini ? 3 : 9) + rand(i) * (o.mini ? 4 : 11), head = Math.floor((rand(i + 50) * rows + t * v) % rows);
        for (let k = 0; k < L; k++) {
          const y = head - k; if (y < 0 || y * cell > h) continue;
          c.fillStyle = k ? ink(150 + i * 3, 1 - k / L, o) : (o.dark ? '#fff' : '#17182c');
          c.fillText(G[Math.floor(rand(i * 31 + y * 7 + Math.floor(t * 2 + rand(i + y)) * (k < 3 ? 1 : 0)) * G.length)], (i + .5) * cell, (y + .5) * cell);
        }
      }
    } },
    { id: 'hyperespace', name: 'Hyperespace', draw(c, w, h, t, o) {
      const N = o.mini ? 170 : 260, x0 = o.mini ? w * .55 : w / 2, y0 = h / 2, R = o.mini ? w * .62 : Math.hypot(w, h) / 2, speed = o.mini ? .16 : .2 + Math.min(.35, t * .07);
      c.lineCap = 'round';
      for (let i = 0; i < N; i++) {
        const a = rand(i) * TAU, z = (rand(i + 500) + t * speed) % 1, r1 = R * z * z * 1.1, r2 = r1 + R * z * z * (o.mini ? .1 : .22);
        c.strokeStyle = ink(205 + rand(i + 900) * 110, Math.min(1, z * (o.mini ? 4 : 2)), o); c.lineWidth = 1 + z * (o.mini ? 1.4 : 3);
        c.beginPath(); c.moveTo(x0 + Math.cos(a) * r1, y0 + Math.sin(a) * r1); c.lineTo(x0 + Math.cos(a) * r2, y0 + Math.sin(a) * r2); c.stroke();
      }
    } },
    { id: 'vie', name: 'Jeu de la vie', draw(c, w, h, t, o) {
      const cell = o.mini ? 7 : 15, W = Math.max(4, Math.ceil(w / cell)), H = Math.max(4, Math.ceil(h / cell)), st = o.st, gen = Math.floor(t * (o.mini ? 5 : 9)), era = Math.floor(gen / 150);
      if (!st.g || st.W !== W || st.H !== H || st.era !== era) {
        st.W = W; st.H = H; st.era = era; st.gen = gen; st.g = new Uint8Array(W * H);
        for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) st.g[y * W + x] = rand(Math.min(x, W - 1 - x) * 57 + y * 131 + era * 17) < .36 ? 1 : 0; // départ symétrique
      }
      for (let guard = 0; st.gen < gen && guard < 3; st.gen++, guard++) {
        const g = st.g, n = new Uint8Array(W * H);
        for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
          let k = 0; for (let dy = -1; dy < 2; dy++) for (let dx = -1; dx < 2; dx++) if ((dx || dy) && g[((y + dy + H) % H) * W + (x + dx + W) % W]) k++;
          const v = g[y * W + x]; n[y * W + x] = v ? (k === 2 || k === 3 ? Math.min(9, v + 1) : 0) : k === 3 ? 1 : 0;
        }
        st.g = n;
      }
      if (st.gen < gen) st.gen = gen;
      const pal = Array.from({ length: 10 }, (_, a) => ink(325 - a * 14, .95 - a * .045, o)), s = cell - (o.mini ? 1 : 2);
      for (let i = 0; i < st.g.length; i++) if (st.g[i]) { c.fillStyle = pal[st.g[i]]; c.fillRect(i % W * cell, Math.floor(i / W) * cell, s, s); }
    } },
    { id: 'tournesol', name: 'Spirale d’or', draw(c, w, h, t, o) {
      const N = o.mini ? 130 : 520, ang = 2.399963 + .012 * Math.sin(t * .35), n = Math.min(N, t * 260);
      spots(w, h, o, 1.45).forEach(([x, y, R]) => {
        for (let i = 1; i < n; i++) {
          const f = Math.sqrt(i / N), a = i * ang + t * .15, r = R * (o.mini ? .85 : 1) * f;
          c.fillStyle = ink(48 - f * 40 + 18 * Math.sin(t * 2 - f * 9), .92, o);
          c.beginPath(); c.arc(x + Math.cos(a) * r, y + Math.sin(a) * r, (o.mini ? .8 : 2) + f * (o.mini ? 1.6 : 7) * (1 + .25 * Math.sin(t * 3 - f * 12)), 0, TAU); c.fill();
        }
      });
    } }
  ];
  /* ---------- Bannières rares : seulement pour ceux qui ont déjà toutes les autres ---------- */
  const RARE_FROM = Date.parse('2027-01-01T00:00:00+01:00'); // même date que FX_RARE_FROM de functions/index.js
  const RARE = [
    { id: 'galaxie', name: 'Galaxie spirale', draw(c, w, h, t, o) {
      const N = o.mini ? 340 : 1300, grow = o.mini ? 1 : Math.min(1, t / 1.6);
      spots(w, h, o, 2.7).forEach(([x, y, R], k) => {
        const S = R * (o.mini ? 1.75 : .8) * grow, flat = o.mini ? .42 : .62;
        at(c, x, y, o.mini ? -.12 : -.35, 1, () => {
          c.save(); c.scale(1, flat);
          const g = c.createRadialGradient(0, 0, 0, 0, 0, S * .5);
          g.addColorStop(0, ink(44, .95, o)); g.addColorStop(.3, ink(28, .5, o)); g.addColorStop(1, ink(300, 0, o));
          c.fillStyle = g; c.beginPath(); c.arc(0, 0, S * .5, 0, TAU); c.fill(); c.restore();
          for (let i = 0; i < N; i++) {
            const f = Math.pow(rand(i + k * 7), .8), arm = i % 2, puff = (rand(i + 700) + rand(i + 1700) + rand(i + 2700) - 1.5) * 1.05;
            const a = arm * Math.PI + f * 4.6 + puff - t * (.5 - f * .22), r = S * (.07 + f * .93);
            const tw = .6 + .4 * Math.sin(t * 3 + i * 1.7), z = (o.mini ? 1 : 1.5) + rand(i + 300) * (o.mini ? 1.5 : 3);
            c.fillStyle = ink(48 - f * 160 + arm * 14, tw * (1 - f * .3), o); c.fillRect(Math.cos(a) * r, Math.sin(a) * r * flat, z, z);
          }
        });
      });
    } },
    { id: 'aurore', name: 'Aurore boréale', draw(c, w, h, t, o) {
      const step = o.mini ? 4 : Math.max(6, Math.round(w / 130)), S = o.mini ? 46 : 240, rise = o.mini ? 1 : Math.min(1, t / 1.8);
      for (let i = 0, n = o.mini ? 46 : 130; i < n; i++) { // étoiles
        const s = 1 + rand(i + 40) * (o.mini ? 1 : 2); c.fillStyle = ink(50 + rand(i) * 170, .25 + .5 * Math.abs(Math.sin(t * 1.3 + i * 2.1)), o); c.fillRect(rand(i + 11) * w, rand(i + 77) * h, s, s);
      }
      for (let b = 0; b < 3; b++) { // trois rideaux de lumière
        const hue = [150, 178, 290][b], g = c.createLinearGradient(0, -1, 0, .12);
        g.addColorStop(0, ink(hue + 130, 0, o)); g.addColorStop(.35, ink(hue + 85, .3, o)); g.addColorStop(.86, ink(hue + 10 * Math.sin(t), .95, o)); g.addColorStop(1, ink(hue, 0, o));
        c.fillStyle = g;
        for (let x = 0; x < w + step; x += step) {
          const u = x / S + b * 2.3, fold = Math.sin(u * 1.3 + t * .7 + b) + .5 * Math.sin(u * 2.9 - t * .9);
          const y = h * (.72 + b * .13) + fold * h * .13, H = h * (.62 + .22 * Math.sin(u * 2.1 + t * 1.1)) * rise;
          c.save(); c.globalAlpha *= .3 + .5 * Math.pow(Math.abs(Math.sin(u * 4.3 + t * .8 + b * 2)), 1.4); c.translate(Math.round(x), y); c.scale(1, H); c.fillRect(0, -1, step, 1.12); c.restore();
        }
      }
    } },
    { id: 'lorenz', name: 'Papillon de Lorenz', draw(c, w, h, t, o) {
      const p = lorenz(o.mini ? 1100 : 3600), n = o.mini ? p.length : Math.min(p.length, Math.floor(t * 1300) + 2), B = o.mini ? 14 : 30, a = .55 * Math.sin(t * .45), ca = Math.cos(a), sa = Math.sin(a);
      const X = q => q[0] * ca + q[1] * sa, paths = [];
      for (let b = 0; b < B; b++) {
        const from = Math.floor(b * p.length / B), to = Math.min(n - 1, Math.floor((b + 1) * p.length / B)); if (to <= from) break;
        const path = new Path2D(); path.moveTo(X(p[from]), p[from][2]); for (let i = from + 1; i <= to; i++) path.lineTo(X(p[i]), p[i][2]);
        paths.push(path);
      }
      const M = o.mini ? 3 : 9;
      spots(w, h, o, 2.1).forEach(([x, y, R], k) => {
        const s = o.mini ? R * .82 : Math.min(w * .5, h * .42) * .95; c.lineJoin = 'round';
        at(c, x, y, 0, s, () => {
          paths.forEach((path, b) => { c.lineWidth = (o.mini ? 1.1 : 1.7) / s; c.strokeStyle = ink(205 + 95 * Math.sin(b * .45 - t * .9 + k * .4), .8, o); c.stroke(path); });
          for (let m = 0; m < M; m++) for (let j = 0; j < 12; j++) { // comètes dorées qui suivent la courbe
            const q = p[Math.floor((t * 85 + m * p.length / M + k * 130) % n) - j * 2]; if (!q) continue;
            c.fillStyle = ink(46, 1 - j / 12, o); c.beginPath(); c.arc(X(q), q[2], (o.mini ? 2.3 : 6) * (1 - j / 14) / s, 0, TAU); c.fill();
          }
        });
      });
    } }
  ];
  const BY = {}; LIST.concat(RARE).forEach(f => { BY[f.id] = f; });
  const isRare = id => RARE.some(f => f.id === id);
  const has = id => typeof id === 'string' && Object.prototype.hasOwnProperty.call(BY, id);

  function paint(id, cv, w, h, t, o) {
    const d = Math.min(2, window.devicePixelRatio || 1), W = Math.round(w * d), H = Math.round(h * d);
    if (cv.width !== W || cv.height !== H) { cv.width = W; cv.height = H; }
    const c = cv.getContext('2d'); c.setTransform(1, 0, 0, 1, 0, 0); c.clearRect(0, 0, W, H); c.setTransform(d, 0, 0, d, 0, 0);
    c.save();
    if (o.beat && o.beat !== 1) { c.translate(w / 2, h / 2); c.scale(o.beat, o.beat); c.translate(-w / 2, -h / 2); }
    BY[id].draw(c, w, h, t, o); c.restore();
    return c;
  }

  /* ---------- Bannières : une seule boucle, seulement pour celles visibles à l'écran ---------- */
  const css = document.createElement('style');
  css.textContent = '.has-fx{position:relative;isolation:isolate}' +
    '.has-fx>.fxb{position:absolute;z-index:-1;left:0;top:0;width:100%;height:100%;border-radius:inherit;pointer-events:none;opacity:.55;-webkit-mask-image:linear-gradient(90deg,rgba(0,0,0,.25),#000 55%,#000 70%,rgba(0,0,0,.35));mask-image:linear-gradient(90deg,rgba(0,0,0,.25),#000 55%,#000 70%,rgba(0,0,0,.35))}' +
    '.has-fx strong,.has-fx small,.has-fx .pos,.has-fx .sc,.has-fx .score,.has-fx .meta-time,.has-fx .acc-info,.has-fx h3{text-shadow:0 0 3px var(--card),0 0 3px var(--card),0 0 3px var(--card),0 0 6px var(--card),0 0 10px var(--card)}' +
    '.has-fx small,.has-fx .acc-elo,.has-fx .acc-info>span{color:var(--ink)}' +
    '.fxb.gold{opacity:.8}.fxb.show{opacity:1;-webkit-mask-image:none;mask-image:none}' +
    // Bannière rare : liseré doré animé tout autour
    '.has-fx>.fxb.fxr{box-sizing:border-box;padding:3px;opacity:1;background:linear-gradient(100deg,#b9770e,#ffd766 18%,#fff6cf 26%,#f0a71c 38%,#b9770e 50%,#ffd766 68%,#fff6cf 76%,#f0a71c 88%,#b9770e) 0 0/200% 100%;animation:fxGold 5s linear infinite;-webkit-mask:linear-gradient(#000 0 0) content-box,linear-gradient(#000 0 0);-webkit-mask-composite:xor;mask:linear-gradient(#000 0 0) content-box exclude,linear-gradient(#000 0 0)}' +
    '@keyframes fxGold{to{background-position:-200% 0}}@media (prefers-reduced-motion:reduce){.has-fx>.fxb.fxr{animation:none}}';
  document.head.appendChild(css);
  const live = new Set(); let raf = 0, lastAt = 0;
  const seen = window.IntersectionObserver ? new IntersectionObserver(es => { es.forEach(e => { if (e.target._fx) e.target._fx.on = e.isIntersecting; }); wake(); }) : null;
  function wake() { if (!raf && live.size) raf = requestAnimationFrame(tick); }
  function tick(now) {
    raf = 0; let any = false;
    if (now - lastAt < 40) { raf = requestAnimationFrame(tick); return; } // 25 images par seconde suffisent
    lastAt = now; const calm = isCalm(), dark = isDark();
    live.forEach(cv => {
      if (!cv.isConnected) { live.delete(cv); if (seen) seen.unobserve(cv); return; }
      const f = cv._fx; if (!f.on) return;
      const w = cv.clientWidth, h = cv.clientHeight; if (!w || !h) return;
      if (calm && f.key === w + 'x' + h + dark) return;
      f.key = w + 'x' + h + dark; if (!calm) any = true;
      try { paint(f.id, cv, w, h, calm ? 6 : 5 + (now - f.t0) / 1000, { mini: true, dark: dark, st: f.st }); } catch (e) { live.delete(cv); }
    });
    if (any) raf = requestAnimationFrame(tick);
  }
  window.addEventListener('resize', () => wake());
  // Pose (ou retire, si id est vide ou inconnu) la bannière au fond d'un élément.
  function set(el, id, cls) {
    if (!el) return;
    let cv = el.querySelector(':scope > canvas.fxb'), ring = el.querySelector(':scope > .fxr');
    if (ring && !isRare(id)) ring.remove();
    if (!has(id)) { if (cv) { live.delete(cv); cv.remove(); } el.classList.remove('has-fx'); return; }
    if (cv && cv._fx.id === id) return;
    if (!cv) { cv = document.createElement('canvas'); cv.className = 'fxb' + (cls ? ' ' + cls : ''); cv.setAttribute('aria-hidden', 'true'); el.appendChild(cv); }
    cv.classList.toggle('gold', isRare(id));
    if (isRare(id) && !ring) { ring = document.createElement('i'); ring.className = 'fxb fxr'; ring.setAttribute('aria-hidden', 'true'); el.appendChild(ring); }
    cv._fx = { id: id, t0: performance.now(), st: {}, on: !seen };
    el.classList.add('has-fx'); live.add(cv); if (seen) { seen.unobserve(cv); seen.observe(cv); } wake();
  }
  // Classements : lit la bannière publique de chaque joueur (li[data-uid]) et la pose derrière sa ligne.
  const known = {};
  function fill(box, db) {
    if (!db || !box) return;
    box.querySelectorAll('li[data-uid]').forEach(li => {
      const id = li.dataset.uid; if (!id) return;
      if (!known[id]) known[id] = db.ref('users/' + id + '/banner').once('value').then(s => s.val()).catch(() => { delete known[id]; return null; });
      known[id].then(b => { if (li.isConnected) set(li, b); });
    });
  }
  const forget = id => { delete known[id]; };
  // Au 10/10 : un fond pas encore débloqué si possible, puis les rares une fois la collection complète, sinon n'importe lequel.
  const rareOpen = now => now >= RARE_FROM;
  function pick(owned, now) {
    const not = l => l.filter(f => !(owned && owned[f.id])), all = rareOpen(now) ? LIST.concat(RARE) : LIST;
    const left = not(LIST).length ? not(LIST) : not(all), from = left.length ? left : all;
    return from[Math.floor(Math.random() * from.length)].id;
  }
  window.WDFx = { list: LIST.map(f => ({ id: f.id, name: f.name })), rare: RARE.map(f => ({ id: f.id, name: f.name })), rareOpen: rareOpen, isRare: isRare, name: id => (has(id) ? BY[id].name : ''), has: has, paint: paint, set: set, fill: fill, forget: forget, pick: pick, dark: isDark, calm: isCalm };
})();
