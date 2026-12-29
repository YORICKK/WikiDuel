/* Fonds animés de WikiDuel (dessinés en direct, sans image) : plein écran après un 10/10 au quiz,
   puis bannières derrière le profil et les lignes de classement.
   Ajouter un fond : une entrée dans LIST (id de 2 à 12 lettres minuscules) ET dans FX_IDS de functions/index.js.
   Série 1 = LIST (tout 10/10) ; série 2, rare = RARE et FX_RARE (demande d'avoir toute la série 1) ;
   quiz du jour = DAILY et FX_DAILY (10/10 au quiz du jour seulement) ; événements = EVENT et FX_EVENT (offertes pendant quelques jours, ou exploit : bonus = bonnes réponses en mort subite) ;
   à compteur = COUNT et FX_COUNT (n bonnes réponses d'un thème, comptées par le serveur ; le thème reste secret pour le joueur). */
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
  // Partie de serpent jouée d'avance : suite des cases de la tête, longueur et point à manger à chaque pas.
  function snakeGame(cols, rows, seed) {
    const n = cols * rows, near = k => { const x = k % cols, l = []; if (x) l.push(k - 1); if (x + 1 < cols) l.push(k + 1); if (k >= cols) l.push(k - cols); if (k + cols < n) l.push(k + cols); return l; };
    const head = [], len = [], food = []; let r = seed * 501, L = Math.min(cols - 3, 16), k = cols * Math.floor(rows / 2);
    for (let i = 0; i < L; i++) { head.push(k + i); len.push(L); food.push(-1); }
    k += L - 1; let f = -1;
    for (let s = 0; s < 420; s++) {
      const body = new Set(head.slice(-L + 1));
      while (f < 0 || body.has(f) || f === k) f = Math.floor(rand(++r) * n);
      food[head.length - 1] = f;
      const from = new Map([[f, -1]]), q = [f]; // plus court chemin, en partant du point
      for (let i = 0; i < q.length && !from.has(k); i++) for (const y of near(q[i])) if (!from.has(y) && !body.has(y)) { from.set(y, q[i]); q.push(y); }
      const free = near(k).filter(y => !body.has(y)); if (!free.length) break;
      k = from.has(k) ? from.get(k) : free.sort((a, b) => near(b).filter(y => !body.has(y)).length - near(a).filter(y => !body.has(y)).length)[0];
      if (k === f) { L += 5; f = -1; }
      head.push(k); len.push(L); food.push(f);
    }
    return { head: head, len: len, food: food };
  }
  // Molécules (formules développées simplifiées) : atomes [x, y, étiquette], liaisons [a, b, double]. Hexagone : sommets 0 à 5, depuis le haut.
  const MOLS = (() => {
    const X = .866, hex = l => [[0, -1], [X, -.5], [X, .5], [0, 1], [-X, .5], [-X, -.5]].map((p, i) => [p[0], p[1], (l || {})[i] || '']);
    const benz = [[0, 1, 1], [1, 2], [2, 3, 1], [3, 4], [4, 5, 1], [5, 0]];
    return [
      ['Caféine', 'C₈H₁₀N₄O₂', hex({ 5: 'N', 3: 'N' }).concat([[X + .951, -.809, 'N'], [X + 1.539, 0, ''], [X + .951, .809, 'N'], [0, -2, 'O'], [-2 * X, 1, 'O'], [-2 * X, -1, ''], [0, 2, ''], [X + 1.26, -1.76, '']]),
        [[5, 0], [0, 1], [1, 2, 1], [2, 3], [3, 4], [4, 5], [1, 6], [6, 7], [7, 8, 1], [8, 2], [0, 9, 1], [4, 10, 1], [5, 11], [3, 12], [6, 13]]],
      ['Eau', 'H₂O', [[0, -.35, 'O'], [-.95, .45, 'H'], [.95, .45, 'H']], [[1, 0], [0, 2]]],
      ['Vanilline', 'C₈H₈O₃', hex().concat([[2 * X, -1, ''], [3 * X, -.5, 'O'], [-2 * X, 1, 'HO'], [-2 * X, -1, 'O'], [-2 * X, -2, '']]), benz.concat([[1, 6], [6, 7, 1], [4, 8], [5, 9], [9, 10]])],
      ['Dopamine', 'C₈H₁₁NO₂', hex().concat([[-2 * X, 1, 'HO'], [-2 * X, -1, 'HO'], [2 * X, -1, ''], [3 * X, -.5, ''], [4 * X, -1, 'NH₂']]), benz.concat([[4, 6], [5, 7], [1, 8], [8, 9], [9, 10]])],
      ['Aspirine', 'C₉H₈O₄', hex().concat([[0, -2, ''], [-X, -2.5, 'O'], [X, -2.5, 'OH'], [2 * X, -1, 'O'], [3 * X, -.5, ''], [3 * X, .5, 'O'], [4 * X, -1, '']]), benz.concat([[0, 6], [6, 7, 1], [6, 8], [1, 9], [9, 10], [10, 11, 1], [10, 12]])],
      ['Menthol', 'C₁₀H₂₀O', hex().concat([[2 * X, -1, 'OH'], [2 * X, 1, ''], [2 * X, 2, ''], [3 * X, .5, ''], [-2 * X, -1, '']]), benz.map(b => [b[0], b[1]]).concat([[1, 6], [2, 7], [7, 8], [7, 9], [5, 10]])]
    ].map(([name, formula, atoms, bonds]) => {
      const xs = atoms.map(a => a[0]), ys = atoms.map(a => a[1]), mx = (Math.min(...xs) + Math.max(...xs)) / 2, my = (Math.min(...ys) + Math.max(...ys)) / 2;
      return { name: name, formula: formula, atoms: atoms.map(a => [a[0] - mx, a[1] - my, a[2]]), bonds: bonds, W: Math.max(...xs) - Math.min(...xs), H: Math.max(...ys) - Math.min(...ys) };
    });
  })();
  const CHLADNI = [[1, 3], [2, 5], [3, 4], [1, 4], [2, 3], [3, 5], [1, 5]];
  // Petits envahisseurs (dessins maison) : 11 × 8 points, la dernière ligne change à chaque pas.
  const ALIENS = [
    ['...#####...', '..#######..', '.####.####.', '.###...###.', '.####.####.', '..#######..', '..#.#.#.#..', '.#..#.#..#.', '..#.#.#.#..'],
    ['#....#....#', '.#..###..#.', '..#######..', '.##.###.##.', '###########', '#..#####..#', '...#...#...', '..#.....#..', '...##.##...'],
    ['....###....', '...#####...', '..#.###.#..', '.#########.', '#.#######.#', '#..#...#..#', '..##...##..', '.##.....##.', '..##...##..']
  ];
  // Pluie de blocs : pièces de 3 à 5 carrés qui remplissent exactement le bas du tableau, dans un ordre où chacune peut tomber.
  const BLOCKS = [[[0, 0], [1, 0], [2, 0]], [[0, 0], [1, 0], [0, 1]], [[0, 0], [1, 0], [2, 0], [3, 0]], [[0, 0], [1, 0], [0, 1], [1, 1]], [[0, 0], [1, 0], [2, 0], [1, 1]], [[0, 0], [1, 0], [1, 1], [2, 1]], [[0, 0], [1, 0], [2, 0], [0, 1]],
    [[0, 0], [1, 0], [2, 0], [0, 1], [2, 1]], [[0, 0], [1, 0], [2, 0], [0, 1], [1, 1]], [[1, 0], [0, 1], [1, 1], [2, 1], [1, 2]]];
  function blockRain(cols, R, seed) {
    const H = new Array(cols).fill(0), out = []; let n = seed * 733;
    const turn = p => { const q = p.map(([x, y]) => [-y, x]), a = Math.min(...q.map(v => v[0])), b = Math.min(...q.map(v => v[1])); return q.map(([x, y]) => [x - a, y - b]); };
    const put = (p, x0) => { // pose sans trou ; null si impossible
      const low = {}; for (const [x, y] of p) low[x] = Math.min(low[x] === undefined ? 9 : low[x], y);
      const xs = Object.keys(low).map(Number); if (xs.some(x => { const l = p.filter(q => q[0] === x).map(q => q[1]); return Math.max(...l) - low[x] + 1 !== l.length; })) return null; // creux sur le côté : laisserait un trou
      if (x0 < 0 || x0 + Math.max(...xs) >= cols) return null;
      const base = H[x0] - low[0]; if (base < 0 || xs.some(x => H[x0 + x] !== base + low[x]) || p.some(([, y]) => base + y >= R)) return null;
      return p.map(([x, y]) => [x0 + x, base + y]);
    };
    while (Math.min(...H) < R) {
      const m = Math.min(...H), lows = H.map((v, i) => (v === m ? i : -1)).filter(i => i >= 0), x = lows[Math.floor(rand(++n) * lows.length)]; let c = null;
      for (let k = 0; k < 26 && !c; k++) { let p = BLOCKS[Math.floor(rand(++n) * BLOCKS.length)]; for (let q = Math.floor(rand(++n) * 4); q--;) p = turn(p); c = put(p, x - Math.floor(rand(++n) * 3)); }
      if (!c) c = put([[0, 0], [1, 0]], x) || put([[0, 0], [0, 1]], x) || put([[0, 0]], x);
      c.forEach(([a, b]) => { H[a] = Math.max(H[a], b + 1); }); out.push(c);
    }
    return out;
  }
  // Échecs : « partie de l'Opéra » (Paul Morphy, Paris, 1858), coup par coup, du début au mat.
  const OPERA = 'e2e4:e4 e7e5:e5 g1f3:Cf3 d7d6:d6 d2d4:d4 c8g4:Fg4 d4e5:dxe5 g4f3:Fxf3 d1f3:Dxf3 d6e5:dxe5 f1c4:Fc4 g8f6:Cf6 f3b3:Db3 d8e7:De7 b1c3:Cc3 c7c6:c6 c1g5:Fg5 b7b5:b5 c3b5:Cxb5 c6b5:cxb5 c4b5:Fxb5+ b8d7:Cbd7 e1c1:0-0-0 a8d8:Td8 d1d7:Txd7 d8d7:Txd7 h1d1:Td1 e7e6:De6 b5d7:Fxd7+ f6d7:Cxd7 b3b8:Db8+ d7b8:Cxb8 d1d8:Td8#';
  const chessGame = () => once('opera', () => {
    let b = 'rnbqkbnrpppppppp................................PPPPPPPPRNBQKBNR'.split(''); const sq = q => (8 - q[1]) * 8 + q.charCodeAt(0) - 97;
    return OPERA.split(' ').map(m => {
      const [u, name] = m.split(':'), a = sq(u.slice(0, 2)), z = sq(u.slice(2)), before = b.slice(), mv = [[a, z]]; b = b.slice();
      if (name === '0-0-0') mv.push([a - 4, a - 1]);
      mv.forEach(([f, to]) => { b[to] = b[f]; b[f] = '.'; });
      return { uci: u, name: name, before: before, after: b, mv: mv };
    });
  });
  const RARE_FROM = Date.parse('2027-01-01T00:00:00+01:00'); // même date que FX_RARE_FROM de functions/index.js
  const RARE = [
    { id: 'vitrail', name: 'Kaléidoscope de vitrail', draw(c, w, h, t, o) {
      const S = o.mini ? 6 : 8, rings = o.mini ? 4 : 7, M = o.mini ? 2 : 3, wedge = Math.PI / S, flow = t * (o.mini ? .22 : .3), base = Math.floor(flow), f = flow - base, spin = t * .09;
      const L = spots(w, h, o, 1.42), R = L[0][2] * (o.mini ? .98 : 1.02) * (o.mini ? 1 : Math.min(1, .25 + t / 1.4)), lead = new Path2D();
      // Un sommet : anneau i (qui avance vers le bord), position j dans le secteur ; les bords du secteur restent fixes, donc le miroir raccorde.
      const pt = (i, j) => {
        const n = (i - base) * 31 + j * 7, side = j === 0 || j === M;
        return [Math.max(0, i + f + (i + f > .6 ? .34 * Math.sin(t * .7 + rand(n) * TAU) : 0)) / rings * R, side ? j / M : (j + .36 * Math.sin(t * .55 + rand(n + 3) * TAU)) / M];
      };
      const each = fn => L.forEach(([x, y], k) => { for (let s = 0; s < S; s++) for (const d of [1, -1]) fn((r, u) => { const a = 2 * s * wedge + d * u * wedge + spin * (k % 2 ? -1 : 1); return [x + Math.cos(a) * r, y + Math.sin(a) * r]; }); });
      c.save();
      if (o.mini) { c.beginPath(); L.forEach(([x, y]) => { c.moveTo(x + R, y); c.arc(x, y, R, 0, TAU); }); c.clip(); }
      for (let i = -1; i < rings + 1; i++) for (let j = 0; j < M; j++) {
        const A = pt(i, j), B = pt(i, j + 1), C = pt(i + 1, j), D = pt(i + 1, j + 1), n = (i - base) * 17 + j * 5, cut = rand(n + 1) < .5;
        (cut ? [[A, B, C], [B, D, C]] : [[A, B, D], [A, D, C]]).forEach((T, q) => {
          const p = new Path2D(); each(to => { T.forEach(([r, u], z) => { const [x, y] = to(r, u); if (z) p.lineTo(x, y); else p.moveTo(x, y); }); p.closePath(); });
          c.fillStyle = ink(rand(n + q * 9 + 60) * 360 + t * 9, .5 + .42 * Math.abs(Math.sin(t * .8 + rand(n + q) * 9)), o); c.fill(p); lead.addPath(p);
        });
      }
      c.lineJoin = 'round'; c.lineWidth = o.mini ? 1.3 : 3.4; c.strokeStyle = o.dark ? 'rgba(12,13,26,.95)' : 'rgba(23,24,44,.8)'; c.stroke(lead); // le plomb
      c.restore();
    } },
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
    } },
    { id: 'neon', name: 'Course rétro', draw(c, w, h, t, o) {
      const x0 = o.mini ? w * .64 : w / 2, hor = h * (o.mini ? .56 : .52), R = o.mini ? h * .42 : Math.min(w * .34, h * .2), D = h - hor, B = 9, u = o.mini ? 1 : 2.2;
      for (let i = 0, n = o.mini ? 40 : 90; i < n; i++) { c.fillStyle = ink(200 + rand(i) * 120, .25 + .6 * Math.abs(Math.sin(t * 1.5 + i * 2)), o); c.fillRect(rand(i + 8) * w, rand(i + 88) * hor * .9, u, u); }
      c.save(); c.beginPath(); c.rect(0, 0, w, hor); c.clip(); // soleil couchant à bandes
      const sy = hor - R * .35, g = c.createLinearGradient(0, sy - R, 0, sy + R * .5); g.addColorStop(0, ink(50, 1, o)); g.addColorStop(.55, ink(18, 1, o)); g.addColorStop(1, ink(325, 1, o)); c.fillStyle = g;
      c.beginPath(); c.arc(x0, sy, R, 0, TAU); c.clip(); let y = sy - R;
      c.fillRect(x0 - R, y, 2 * R, R * .85); y += R * .85;
      for (let i = 0; i < B; i++) { const q = R * (.03 + .012 * i), k = R * .15 - q; c.fillRect(x0 - R, y + q, 2 * R, k); y += R * .15; }
      c.restore();
      c.lineWidth = u; c.lineJoin = 'round'; c.strokeStyle = ink(285, .9, o); c.beginPath(); // montagnes
      const step = o.mini ? 13 : 34; for (let i = 0, x = 0; x <= w + step; i++, x += step) { const far = Math.min(1, Math.abs(x - x0) / (R * 2.1)), my = hor - (far > .62 ? (far - .62) * R * (.5 + 1.5 * rand(i + 5)) * (i % 2 ? 1.5 : .5) : 0); if (i) c.lineTo(x, my); else c.moveTo(x, my); } c.stroke();
      const road = o.mini ? h * .85 : w * .4, f = (t * 1.6) % 1, cols = Math.ceil(w / road) + 6;
      c.strokeStyle = ink(312, .75, o); c.beginPath(); // sol quadrillé qui défile
      for (let i = -cols; i <= cols; i++) { if (!i) continue; const s = (i - Math.sign(i) * .5) * 2; c.moveTo(x0 + s * road * .03, hor); c.lineTo(x0 + s * road * .75, h); }
      for (let i = 0; i < 9; i++) { const yy = hor + D * Math.pow((i + f) / 9, 2.2); c.moveTo(0, yy); c.lineTo(w, yy); } c.stroke();
      c.fillStyle = o.dark ? 'rgba(16,12,38,.92)' : 'rgba(60,40,110,.85)'; c.beginPath(); c.moveTo(x0 - road * .03, hor); c.lineTo(x0 + road * .03, hor); c.lineTo(x0 + road * .75, h); c.lineTo(x0 - road * .75, h); c.fill();
      c.strokeStyle = ink(188, 1, o); c.lineWidth = u * 1.6; [-1, 1].forEach(s => { c.beginPath(); c.moveTo(x0 + s * road * .03, hor); c.lineTo(x0 + s * road * .75, h); c.stroke(); });
      c.fillStyle = ink(50, 1, o); for (let i = 0; i < 6; i++) { const a = Math.pow((i + f) / 6, 2.2), b = Math.pow((i + f + .42) / 6, 2.2), W = road * .035; c.beginPath(); c.moveTo(x0 - W * a, hor + D * a); c.lineTo(x0 + W * a, hor + D * a); c.lineTo(x0 + W * b, hor + D * b); c.lineTo(x0 - W * b, hor + D * b); c.fill(); }
      const cw = o.mini ? h * .3 : w * .17, cx = x0 + Math.sin(t * .9) * road * .22, cy = hor + D * (o.mini ? .72 : .6); // voiture vue de dos
      at(c, cx, cy, Math.cos(t * .9) * .05, cw / 100, () => {
        c.fillStyle = 'rgba(8,8,20,.95)'; c.fillRect(-46, 8, 20, 20); c.fillRect(26, 8, 20, 20);
        c.fillStyle = ink(350, 1, o); c.beginPath(); c.moveTo(-50, 16); c.lineTo(-46, -8); c.lineTo(-32, -13); c.lineTo(-22, -32); c.lineTo(22, -32); c.lineTo(32, -13); c.lineTo(46, -8); c.lineTo(50, 16); c.fill();
        c.fillStyle = 'rgba(18,20,50,.95)'; c.beginPath(); c.moveTo(-26, -13); c.lineTo(-18, -27); c.lineTo(18, -27); c.lineTo(26, -13); c.fill();
        c.fillStyle = ink(46, 1, o); c.fillRect(-43, -3, 22, 8); c.fillRect(21, -3, 22, 8);
      });
    } },
    { id: 'serpent', name: 'Serpent', draw(c, w, h, t, o) {
      const cell = o.mini ? 10 : 25, cols = Math.max(8, Math.floor(w / cell)), rows = Math.max(4, Math.floor(h / cell)), cw = w / cols, ch = h / rows, st = o.st, speed = o.mini ? 11 : 13;
      if (!st.g || st.key !== cols + 'x' + rows) { st.key = cols + 'x' + rows; st.era = 0; st.from = t; st.g = snakeGame(cols, rows, 1); }
      let s = (t - st.from) * speed, pause = speed * 1.2; const G0 = st.g.head.length - 1 - st.g.len[0];
      if (s > G0 + pause || s < 0) { st.era++; st.from = t; s = 0; st.g = snakeGame(cols, rows, st.era + 1); }
      const g = st.g, last = g.head.length - 1, pos = Math.min(last, s + g.len[0]), k = Math.floor(pos), f = pos - k, L = g.len[k], xy = i => [(g.head[i] % cols + .5) * cw, (Math.floor(g.head[i] / cols) + .5) * ch];
      const over = Math.max(0, (s + g.len[0] - last) / pause), al = pos < last ? 1 : Math.max(0, (1 - over) * (Math.sin(t * 22) > -.2 ? 1 : .35));
      c.fillStyle = ink(230, .28, o); for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) c.fillRect((x + .5) * cw - .7, (y + .5) * ch - .7, o.mini ? 1.4 : 2.4, o.mini ? 1.4 : 2.4);
      const fd = g.food[k]; if (fd >= 0 && al === 1) { const x = (fd % cols + .5) * cw, y = (Math.floor(fd / cols) + .5) * ch, z = cell * (.3 + .05 * Math.sin(t * 7)); [[2, .2], [1, 1]].forEach(([m, a]) => { c.fillStyle = ink(352, a, o); c.beginPath(); c.arc(x, y, z * m, 0, TAU); c.fill(); }); }
      const H = xy(k), N = xy(Math.min(last, k + 1)), hd = [H[0] + (N[0] - H[0]) * f, H[1] + (N[1] - H[1]) * f], body = [hd];
      for (let i = 0; i < L && k - i >= 0; i++) body.push(xy(k - i));
      if (body.length > 2) { const a = body[body.length - 1], b = body[body.length - 2]; body[body.length - 1] = [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f]; }
      c.lineCap = 'round'; c.lineJoin = 'round'; const n = body.length - 1;
      for (let i = n; i > 0; i--) { c.lineWidth = cell * (.84 - .34 * i / n); c.strokeStyle = ink(140 + 150 * i / Math.max(26, n), al, o); c.beginPath(); c.moveTo(body[i][0], body[i][1]); c.lineTo(body[i - 1][0], body[i - 1][1]); c.stroke(); }
      const a = Math.atan2(N[1] - H[1], N[0] - H[0]); at(c, hd[0], hd[1], a, 1, () => { // tête
        c.fillStyle = ink(128, al, o); c.beginPath(); c.arc(0, 0, cell * .46, 0, TAU); c.fill();
        [-1, 1].forEach(q => { c.fillStyle = 'rgba(255,255,255,' + al + ')'; c.beginPath(); c.arc(cell * .12, q * cell * .2, cell * .14, 0, TAU); c.fill(); c.fillStyle = 'rgba(10,12,30,' + al + ')'; c.beginPath(); c.arc(cell * .17, q * cell * .2, cell * .07, 0, TAU); c.fill(); });
      });
    } },
    { id: 'chladni', name: 'Figures de Chladni', draw(c, w, h, t, o) {
      const U = o.mini ? h * 1.15 : w, X = w / U, Y = h / U, N = o.mini ? 2600 : 6500, st = o.st, T = 3.4, z = o.mini ? 1.7 : 2.6, key = w + 'x' + h;
      if (st.key !== key) { st.key = key; st.p = {}; }
      const sand = m => { // chaque grain rejoint la ligne immobile la plus proche
        if (st.p[m]) return st.p[m];
        const [a, b] = CHLADNI[m], A = a * Math.PI, B = b * Math.PI, out = new Float32Array(N * 2);
        for (let i = 0; i < N; i++) {
          let x = rand(i + 1) * X, y = rand(i + 9001) * Y;
          for (let s = 0; s < 9; s++) {
            const v = Math.cos(A * x) * Math.cos(B * y) - Math.cos(B * x) * Math.cos(A * y);
            const gx = -A * Math.sin(A * x) * Math.cos(B * y) + B * Math.sin(B * x) * Math.cos(A * y), gy = -B * Math.cos(A * x) * Math.sin(B * y) + A * Math.cos(B * x) * Math.sin(A * y), d = gx * gx + gy * gy + .4;
            const q = Math.min(1, .05 * Math.sqrt(d) / (Math.abs(v) + 1e-6)); x -= v * gx / d * q; y -= v * gy / d * q;
          }
          out[i * 2] = (x + (rand(i + 77) - .5) * .022) * U; out[i * 2 + 1] = (y + (rand(i + 177) - .5) * .022) * U;
        }
        return (st.p[m] = out);
      };
      const k = Math.floor(t / T), f = Math.min(1, (t % T) / 1.3), e = f * f * (3 - 2 * f), M = CHLADNI.length, P1 = sand((k + M - 1) % M), P2 = sand(k % M), shake = Math.sin(f * Math.PI) * (o.mini ? 5 : 16) + (o.mini ? .35 : .8), C = 6;
      for (let q = 0; q < C; q++) {
        c.fillStyle = ink(24 + k * 47 + q * 13, .8 + q * .04, o); c.beginPath();
        for (let i = q; i < N; i += C) { const a = t * 38 + i * 2.4; c.rect(P1[i * 2] + (P2[i * 2] - P1[i * 2]) * e + Math.cos(a) * shake * rand(i), P1[i * 2 + 1] + (P2[i * 2 + 1] - P1[i * 2 + 1]) * e + Math.sin(a * 1.3) * shake * rand(i + 5), z, z); }
        c.fill();
      }
    } },
    { id: 'molecules', name: 'Molécules', draw(c, w, h, t, o) {
      const T = 6, build = 3, k = Math.floor(t / T), tt = t % T, al = Math.min(1, (T - tt) * 2), M = MOLS.length; c.textBaseline = 'middle';
      const mol = (m, x, y, S, tx, ty, fs, align) => {
        const nB = m.bonds.length, p = Math.min(1, tt / build) * nB, born = new Array(m.atoms.length).fill(9e9), pos = i => [x + m.atoms[i][0] * S, y + m.atoms[i][1] * S + Math.sin(t * 1.6 + i) * S * .03];
        m.bonds.forEach(([a, b], i) => { born[a] = Math.min(born[a], i); born[b] = Math.min(born[b], i + .9); });
        c.lineCap = 'round';
        m.bonds.forEach(([a, b, dbl], i) => {
          const f = Math.max(0, Math.min(1, p - i)); if (!f) return;
          const flip = born[a] > born[b], A = pos(flip ? b : a), B = pos(flip ? a : b), dx = B[0] - A[0], dy = B[1] - A[1], l = Math.hypot(dx, dy) || 1, lb = q => (m.atoms[q][2] ? S * .3 : 0), s0 = lb(flip ? b : a) / l, s1 = 1 - lb(flip ? a : b) / l;
          c.strokeStyle = ink(200 + i * 11, al, o); c.lineWidth = Math.max(1.6, S * .12);
          (dbl ? [-1, 1] : [0]).forEach(q => { const ox = -dy / l * q * S * .1, oy = dx / l * q * S * .1, e = s0 + (s1 - s0) * f; c.beginPath(); c.moveTo(A[0] + dx * s0 + ox, A[1] + dy * s0 + oy); c.lineTo(A[0] + dx * e + ox, A[1] + dy * e + oy); c.stroke(); });
          if (f < 1) { const e = s0 + (s1 - s0) * f; c.fillStyle = ink(48, 1, o); c.beginPath(); c.arc(A[0] + dx * e, A[1] + dy * e, S * .16, 0, TAU); c.fill(); } // pointe du crayon
        });
        m.atoms.forEach(([, , s], i) => {
          const g = Math.max(0, Math.min(1, (p - born[i]) * 1.6)); if (!g) return; const q = pos(i);
          if (!s) { c.fillStyle = ink(200, al, o); c.beginPath(); c.arc(q[0], q[1], S * .1 * g, 0, TAU); c.fill(); return; }
          c.font = '800 ' + S * .56 * g + 'px ' + FONT; c.textAlign = 'center'; c.fillStyle = ink(s.includes('N') ? 232 : s.includes('O') ? 355 : 160, al, o);
          const l = s.length > 1 ? (s === 'HO' ? -1 : 1) * S * .17 * (s.length - 1) : 0; c.fillText(s, q[0] + l, q[1] + S * .03);
        });
        const n = Math.floor(Math.min(1, tt / (build * .75)) * (m.name.length + m.formula.length)); c.textAlign = align;
        c.font = '800 ' + fs + 'px ' + FONT; c.fillStyle = ink(46, al, o); c.fillText(m.name.slice(0, n), tx, ty - fs * .1);
        c.font = '700 ' + fs * .72 + 'px ' + MONO; c.fillStyle = ink(190, al, o); c.fillText(m.formula.slice(0, Math.max(0, n - m.name.length)), tx, ty + fs * .95);
      };
      if (o.mini) { const m = MOLS[k % M], S = Math.min(h * .92 / (m.H + .6), w * .34 / (m.W + 1), h * .3), fs = Math.min(h * .29, w * .055), x = w * .95 - (m.W / 2 + .4) * S; mol(m, x, h / 2, S, x - (m.W / 2 + .9) * S - h * .08, h / 2 - fs * .4, fs, 'right'); return; }
      [[k * 2, .19], [k * 2 + 1, .78]].forEach(([i, y]) => { const m = MOLS[i % M], S = Math.min(h * .24 / (m.H + .8), w * .86 / (m.W + 1.2), w * .16); mol(m, w / 2, h * y, S, w / 2, h * (y + .145), Math.min(26, w * .065), 'center'); });
    } },
    { id: 'solitaire', name: 'Cascade de cartes', draw(c, w, h, t, o) {
      const ch = o.mini ? h * .5 : Math.min(h * .15, w * .3), cw = ch * .7, U = o.mini ? h : w, n = o.mini ? 24 : 30, every = o.mini ? .5 : .42, T = n * every + 3.2, era = Math.floor(t / T), tt = t % T, st = o.st, d = Math.min(2, window.devicePixelRatio || 1);
      const home = q => [o.mini ? w * .42 + q * (cw + h * .22) : w / 2 + (q - 1.5) * (cw + w * .035) - cw / 2, o.mini ? h * .06 : h * .05];
      const card = (g, x, y, v, suit) => { // carte dessinée : fond clair, valeur en coin, enseigne
        const r = ch * .09, col = suit % 2 ? '#d3222f' : '#17182c', S = '♠♥♣♦'[suit] + '\uFE0E';
        g.beginPath(); g.moveTo(x + r, y); g.arcTo(x + cw, y, x + cw, y + ch, r); g.arcTo(x + cw, y + ch, x, y + ch, r); g.arcTo(x, y + ch, x, y, r); g.arcTo(x, y, x + cw, y, r); g.closePath();
        g.fillStyle = '#fffdf6'; g.fill(); g.lineWidth = o.mini ? .8 : 1.3; g.strokeStyle = 'rgba(23,24,44,.75)'; g.stroke();
        g.fillStyle = col; g.textBaseline = 'middle'; g.textAlign = 'center';
        g.font = '800 ' + ch * .3 + 'px ' + FONT; g.fillText(['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'V', 'D', 'R'][v], x + cw * (v === 9 ? .3 : .24), y + ch * .2);
        g.font = ch * .56 + 'px ' + FONT; g.fillText(S, x + cw * .58, y + ch * .63);
      };
      const key = w + 'x' + h + ':' + era;
      if (st.key !== key || tt < st.at) { // nouvelle partie : piles complètes, et trajets calculés d'avance
        st.key = key; st.i = 0; st.cv = st.cv || document.createElement('canvas'); st.cv.width = Math.round(w * d); st.cv.height = Math.round(h * d);
        st.g = st.cv.getContext('2d'); st.g.setTransform(d, 0, 0, d, 0, 0); st.p = [];
        for (let k = 0; k < n; k++) {
          const q = k % 4, z = era * 100 + k, dir = rand(z + 3) < (o.mini ? .5 : (q + .5) / 4) ? -1 : 1, G = U * (o.mini ? 7 : 2.6), dt = 1 / 45;
          let [x, y] = home(q), vx = dir * U * (o.mini ? 1 + 2.6 * rand(z + 40) : .22 + .5 * rand(z + 40)), vy = -U * (o.mini ? .9 : .5) * rand(z + 60);
          for (let a = .5 + k * every; a < T && x > -cw && x < w; a += dt) {
            st.p.push([a, x, y, 12 - Math.floor(k / 4) % 13, q]); x += vx * dt; vy += G * dt; y += vy * dt;
            if (y > h - ch) { y = h - ch; vy *= -(.74 + .12 * rand(z + 80)); }
          }
        }
        st.p.sort((a, b) => a[0] - b[0]);
        for (let q = 0; q < 4; q++) card(st.g, home(q)[0], home(q)[1], 12, q);
      }
      st.at = tt;
      while (st.i < st.p.length && st.p[st.i][0] <= tt) { const p = st.p[st.i++]; card(st.g, p[1], p[2], p[3], p[4]); } // la traînée reste, comme dans l'original
      c.globalAlpha *= Math.min(1, tt * 3, (T - tt) * 1.4); c.drawImage(st.cv, 0, 0, w, h);
    } },
    { id: 'invasion', name: 'Invasion de pixels', draw(c, w, h, t, o) {
      const px = o.mini ? h * .026 : w * .0112, W = px * 11, sx = W * 1.42, sy = px * (o.mini ? 10.5 : 12), rows = o.mini ? 2 : 6, cols = Math.max(4, Math.floor(w * (o.mini ? .82 : .95) / sx)), n = rows * cols, dt = o.mini ? .42 : .34, fly = o.mini ? .3 : .45, T = 1 + n * dt + 1.6;
      const era = Math.floor(t / T), tt = t % T, st = o.st, room = w - cols * sx + (sx - W), beat = .38, key = cols + 'x' + rows + ':' + era;
      if (st.key !== key) { // ordre des tirs : toujours l'envahisseur le plus bas de la colonne
        st.key = key; const left = new Array(cols).fill(rows - 1); st.order = [];
        for (let k = 0; k < n; k++) { let q = Math.floor(rand(era * 50 + k * 3) * cols); while (left[q] < 0) q = (q + 1) % cols; st.order.push([q, left[q]--]); }
      }
      const pos = (q, r, tm) => { const k = Math.floor(tm / beat), m = 14; return [room * tri(k / m) + q * sx, (o.mini ? h * .07 : h * .07 + Math.floor(k / m) * px * 5) + r * sy]; };
      const fire = k => 1 + k * dt, aim = k => pos(st.order[k][0], st.order[k][1], fire(k) + fly)[0] + W / 2, base = h - px * (o.mini ? 6.5 : 24), walk = Math.floor(tt / beat) % 2;
      for (let i = 0; i < (o.mini ? 40 : 90); i++) { c.fillStyle = ink(210 + rand(i) * 90, .2 + .4 * Math.abs(Math.sin(t + i)), o); c.fillRect(rand(i + 6) * w, rand(i + 66) * h, px * .7, px * .7); }
      st.order.forEach(([q, r], k) => {
        const hit = fire(k) + fly; if (tt < hit) {
          const [x, y] = pos(q, r, tt), S = ALIENS[(r + era) % 3]; c.fillStyle = ink([285, 188, 128, 46, 330][(r + era) % 5], 1, o); c.beginPath();
          for (let j = 0; j < 8; j++) { const L = S[j === 7 && walk ? 8 : j]; for (let i = 0; i < 11; i++) if (L[i] === '#') c.rect(x + i * px, y + j * px, px * 1.03, px * 1.03); }
          c.fill(); if (tt > hit - fly) { const f = 1 - (hit - tt) / fly; c.fillStyle = ink(50, 1, o); c.fillRect(aim(k) - px * .6, base + (y + px * 6 - base) * f, px * 1.2, px * 4); }
        } else if (tt < hit + .45) { // éclats
          const f = (tt - hit) / .45, [x, y] = pos(q, r, hit); for (let i = 0; i < 14; i++) { const a = i * TAU / 14 + k, d = px * (2 + 9 * f) * (.6 + .5 * rand(i + k)); c.fillStyle = ink(20 + i * 6, 1 - f, o); c.fillRect(x + W / 2 + Math.cos(a) * d, y + px * 4 + Math.sin(a) * d, px * 1.3, px * 1.3); }
        }
      });
      const p = (tt - 1) / dt, k = Math.max(0, Math.min(n - 1, Math.floor(p))), f = Math.max(0, Math.min(1, (p - k) * 1.4)), e = f * f * (3 - 2 * f), a = aim(k), z = aim(Math.min(n - 1, k + 1)), x = tt < 1 ? aim(0) : a + (z - a) * e;
      c.fillStyle = ink(160, 1, o); [[-.8, 0, 1.6, 1.5], [-2, 1.5, 4, 1.2], [-5.5, 2.7, 11, 1.3], [-5.5, 4, 3, 1.6], [2.5, 4, 3, 1.6], [-1.5, 4, 3, .8]].forEach(([X, Y, A, B]) => c.fillRect(x + X * px, base + Y * px, A * px, B * px)); // vaisseau
    } },
    { id: 'blocs', name: 'Pluie de blocs', draw(c, w, h, t, o) {
      const cell = o.mini ? h / 7 : w / 11, cols = Math.max(6, Math.round(w / cell)), cw = w / cols, rows = Math.ceil(h / cw), R = o.mini ? Math.max(3, Math.floor(h / cw) - 2) : Math.round(rows * .82), st = o.st, dt = o.mini ? .24 : .13, step = o.mini ? .07 : .035;
      if (!st.p || st.key !== cols + 'x' + R || t < st.from || t > st.from + st.T) { st.era = st.key === cols + 'x' + R ? (st.era || 0) + 1 : 1; st.key = cols + 'x' + R; st.from = t; st.p = blockRain(cols, R, st.era); st.fall = (rows + 3) * step; st.T = st.fall + st.p.length * dt + 1.7; }
      const tt = t - st.from, done = tt - st.fall - st.p.length * dt, y0 = h - cw, blink = done > 0 && done < .8 && Math.floor(done * 10) % 2;
      const box = (x, y, hue) => {
        const g = cw * .06, r = cw * .2, a = cw - 2 * g; x += g; y += g; c.beginPath(); c.moveTo(x + r, y); c.arcTo(x + a, y, x + a, y + a, r); c.arcTo(x + a, y + a, x, y + a, r); c.arcTo(x, y + a, x, y, r); c.arcTo(x, y, x + a, y, r); c.closePath();
        c.fillStyle = blink ? (o.dark ? '#fff' : '#17182c') : ink(hue, .92, o); c.fill(); if (blink) return;
        c.fillStyle = 'rgba(255,255,255,.35)'; c.beginPath(); c.arc(x + a * .32, y + a * .32, a * .15, 0, TAU); c.fill();
      };
      st.p.forEach((p, k) => {
        const land = st.fall + k * dt, up = Math.max(0, Math.ceil((land - tt) / step)); if (up > rows + 3) return;
        p.forEach(([x, y]) => { if (done > .8 && x < (done - .8) / .7 * cols) return; box(x * cw, y0 - (y + up) * cw, (k * 47 + st.era * 30) % 360); }); // tableau plein : tout clignote, puis s'efface
      });
    } },
    { id: 'echecs', name: 'Partie d’échecs', draw(c, w, h, t, o) {
      const G = chessGame(), D = 1.15, T = G.length * D + 4, tt = t % T, k = Math.min(G.length - 1, Math.floor(tt / D)), f = Math.min(1, tt / D - k), g = G[k], ez = x => { x = Math.max(0, Math.min(1, x)); return x * x * (3 - 2 * x); };
      const e = ez((f - .3) / .4), over = tt > G.length * D - D * .3, al = Math.min(1, tt * 3, (T - tt) * 2), last = k ? G[k - 1].mv[0] : null;
      const board = (x0, y0, s, flip) => {
        const at2 = q => { const x = q % 8, y = Math.floor(q / 8); return flip ? [x0 + (7 - x) * s, y0 + (7 - y) * s] : [x0 + x * s, y0 + y * s]; };
        const sq = (q, col) => { const [x, y] = at2(q); c.fillStyle = col; c.fillRect(x, y, s + .4, s + .4); };
        for (let q = 0; q < 64; q++) sq(q, (q + Math.floor(q / 8)) % 2 ? 'rgba(112,78,205,.95)' : 'rgba(233,226,250,.95)');
        (e > 0 ? g.mv[0] : last || []).forEach(q => sq(q, 'rgba(255,205,60,.85)'));
        const mate = over && G.length - 1 === k ? g.after.indexOf('k') : -1; if (mate >= 0) sq(mate, 'rgba(226,50,60,' + (.65 + .35 * Math.sin(t * 9)) + ')');
        c.textAlign = 'center'; c.textBaseline = 'middle'; c.font = s * .86 + 'px "Segoe UI Symbol", "Noto Sans Symbols 2", "Apple Symbols", ' + FONT; c.lineJoin = 'round'; c.lineWidth = Math.max(1, s * .09);
        const piece = (v, x, y) => { const wh = v < 'a', S = '♚♛♜♝♞♟'['kqrbnp'.indexOf(v.toLowerCase())] + '\uFE0E'; c.strokeStyle = wh ? '#17182c' : '#f4efff'; c.fillStyle = wh ? '#fffdf6' : '#17182c'; c.strokeText(S, x + s / 2, y + s * .54); c.fillText(S, x + s / 2, y + s * .54); };
        const from = g.mv.map(m => m[0]);
        g.before.forEach((v, q) => { if (v === '.' || from.includes(q) || (q === g.mv[0][1] && e > .8)) return; const [x, y] = at2(q); piece(v, x, y); });
        g.mv.forEach(([a, z]) => { const A = at2(a), Z = at2(z), hop = 'nN'.includes(g.before[a]) ? Math.sin(e * Math.PI) * s * .35 : 0; piece(g.before[a], A[0] + (Z[0] - A[0]) * e, A[1] + (Z[1] - A[1]) * e - hop); });
      };
      c.globalAlpha *= al;
      if (!o.mini) { const s = Math.min(w * .84, h * .29) / 8; board((w - 8 * s) / 2, h * .025, s, false); board((w - 8 * s) / 2, h * .885 - 8 * s, s, true); return; } // vu des blancs, puis des noirs
      const s = Math.min(h / 4, w / 9), vis = h / s, row = q => Math.floor(q / 8) + .5, a = row(g.mv[0][0]), z = row(g.mv[0][1]), p = last ? row(last[1]) : a, mid = Math.max(vis / 2, Math.min(8 - vis / 2, p + (a - p) * ez(f / .3) + (z - a) * e)); // la vue suit la pièce
      const x0 = Math.min(w - 8 * s - (w > 260 ? w * .22 : (w - 8 * s) / 2), w * .56);
      board(x0, h / 2 - mid * s, s, false);
      if (w > 260) { c.textAlign = 'left'; c.textBaseline = 'middle'; c.font = '800 ' + Math.min(h * .27, w * .045) + 'px ' + FONT; c.fillStyle = ink(46, 1, o); const [m, r] = over && k === G.length - 1 ? ['Échec', 'et mat !'] : [Math.floor(k / 2) + 1 + (k % 2 ? '…' : '.'), g.name]; c.fillText(m, x0 + 8 * s + h * .14, h * .34); c.fillText(r, x0 + 8 * s + h * .14, h * .68); }
    } }
  ];
  /* ---------- Quiz du jour : gagnées seulement avec un 10/10 au quiz du jour ---------- */
  // Grille de points reliés, légèrement irrégulière (toile de Wikipédia).
  function web(cols, rows, seed) {
    const p = [], near = [];
    for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) { const k = p.length; p.push([(i + .5 + (rand(k * 3 + seed) - .5) * .7) / cols, (j + .5 + (rand(k * 5 + seed + 9) - .5) * .7) / rows]); near.push([]); }
    const link = (a, b) => { near[a].push(b); near[b].push(a); }, edges = [];
    const add = (a, b) => { link(a, b); edges.push([a, b]); };
    for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) {
      const k = j * cols + i;
      if (i + 1 < cols) add(k, k + 1);
      if (j + 1 < rows && rand(k + seed + 70) < .75) add(k, k + cols);
      if (i + 1 < cols && j + 1 < rows && rand(k + seed + 40) < .4) add(k, k + cols + 1);
    }
    const walk = [0]; // promenade sans demi-tour, si possible
    for (let s = 1; s < 600; s++) { const a = walk[s - 1], n = near[a], far = n.filter(x => !walk.slice(-6).includes(x)), l = far.length ? far : n; walk.push(l[Math.floor(rand(s * 7 + seed) * l.length)]); }
    return { p: p, edges: edges, walk: walk };
  }
  // Labyrinthe parfait (parcours en profondeur) : couloirs dans l'ordre du creusement et chemin de l'entrée à la sortie.
  function maze(cols, rows, seed) {
    const from = new Int32Array(cols * rows).fill(-1), cut = [], stack = [0]; let n = seed * 977; from[0] = 0;
    while (stack.length) {
      const k = stack[stack.length - 1], x = k % cols, y = Math.floor(k / cols), l = [];
      if (x && from[k - 1] < 0) l.push(k - 1); if (x + 1 < cols && from[k + 1] < 0) l.push(k + 1);
      if (y && from[k - cols] < 0) l.push(k - cols); if (y + 1 < rows && from[k + cols] < 0) l.push(k + cols);
      if (!l.length) { stack.pop(); continue; }
      const q = l[Math.floor(rand(++n) * l.length)]; from[q] = k; cut.push([k, q]); stack.push(q);
    }
    const way = [cols * rows - 1]; while (way[0]) way.unshift(from[way[0]]);
    return { cut: cut, way: way };
  }
  const DAILY = [
    { id: 'toile', name: 'Toile de Wikipédia', draw(c, w, h, t, o) {
      const cell = o.mini ? 34 : 78, cols = Math.max(3, Math.round(w / cell)), rows = Math.max(2, Math.round(h / (o.mini ? 26 : cell))), st = o.st, key = cols + 'x' + rows;
      if (st.key !== key) { st.key = key; st.web = web(cols, rows, 5); }
      const { p, edges, walk } = st.web, speed = 1.7, s = t * speed, k = Math.floor(s) % (walk.length - 1), f = s % 1, ease = f * f * (3 - 2 * f);
      const at2 = i => [p[i][0] * w + Math.sin(t * .8 + i) * cell * .07, p[i][1] * h + Math.cos(t * .7 + i * 2) * cell * .07], r = o.mini ? 2.6 : 6, show = o.mini ? 1 : Math.min(1, t / 1.2);
      c.lineCap = 'round'; c.lineWidth = o.mini ? 1 : 2; c.strokeStyle = ink(222, .42 * show, o);
      c.beginPath(); edges.forEach(([a, b]) => { const A = at2(a), B = at2(b); c.moveTo(A[0], A[1]); c.lineTo(B[0], B[1]); }); c.stroke();
      for (let j = 7; j >= 0; j--) { // chemin parcouru, qui s'efface
        const i = k - j; if (i < 0) continue; const A = at2(walk[i]), B = at2(walk[i + 1]), e = j ? 1 : ease;
        c.lineWidth = o.mini ? 2.4 : 5.5; c.strokeStyle = ink(18 + j * 4, 1 - (j + f) / 8.5, o); c.beginPath(); c.moveTo(A[0], A[1]); c.lineTo(A[0] + (B[0] - A[0]) * e, A[1] + (B[1] - A[1]) * e); c.stroke();
      }
      p.forEach((_, i) => { const A = at2(i), big = rand(i + 3) < .22; c.fillStyle = ink(205 + rand(i) * 70, .95 * show, o); c.beginPath(); c.arc(A[0], A[1], big ? r * 1.7 : r, 0, TAU); c.fill(); });
      const A = at2(walk[k]), B = at2(walk[k + 1]), x = A[0] + (B[0] - A[0]) * ease, y = A[1] + (B[1] - A[1]) * ease;
      [[3.4, .22], [2.2, .4], [1.25, 1]].forEach(([m, al]) => { c.fillStyle = ink(42, al, o); c.beginPath(); c.arc(x, y, r * m, 0, TAU); c.fill(); });
    } },
    { id: 'nuee', name: 'Nuée d’étourneaux', draw(c, w, h, t, o) {
      const N = o.mini ? 420 : 1500, B = 6, S = o.mini ? Math.min(w * .2, h * 1.5) : w * .3, V = o.mini ? h * .3 : h * .15, z = o.mini ? 1.5 : 2.6, grow = o.mini ? 1 : Math.min(1, t / 1.5);
      const X = o.mini ? w * (.62 + .2 * Math.sin(t * .37)) : w * (.5 + .12 * Math.sin(t * .5)), Y = h * (.5 + (o.mini ? .08 : .12) * Math.sin(t * .61));
      const paths = Array.from({ length: B }, () => new Path2D());
      for (let i = 0; i < N; i++) {
        const a = rand(i) + rand(i + 5e3) + rand(i + 1e4) - 1.5, b = rand(i + 2e4) + rand(i + 3e4) + rand(i + 4e4) - 1.5; // plus dense au centre
        const x = X + S * grow * (a * 1.5 + .55 * Math.sin(b * 2.6 + t * 1.15) + .25 * Math.sin(a * 5 - t * 1.7));
        const y = Y + V * grow * (b * 1.1 + 1.05 * Math.sin(a * 2.7 + t * 1.35) + .4 * Math.sin(b * 6 + t * 2.1 + a * 3));
        const flap = Math.sin(t * 9 + i) * z * .7, p = paths[Math.min(B - 1, Math.floor(Math.abs(Math.sin(a * 2 + t * .9)) * B))];
        p.moveTo(x - z, y - flap); p.lineTo(x, y); p.lineTo(x + z, y - flap);
      }
      c.lineWidth = o.mini ? 1.1 : 1.8; c.lineCap = 'round';
      paths.forEach((p, i) => { c.strokeStyle = ink(200 + i * 27 + 20 * Math.sin(t * .5), .55 + i * .07, o); c.stroke(p); });
    } },
    { id: 'lucioles', name: 'Lucioles', draw(c, w, h, t, o) {
      const N = o.mini ? 26 : 60, blades = Math.ceil(w / (o.mini ? 5 : 9)), H = o.mini ? h * .5 : h * .2, r = o.mini ? 1.5 : 3;
      for (let l = 0; l < 2; l++) { // deux rangées d'herbe qui ondulent
        c.strokeStyle = ink(140 + l * 22, .35 + l * .3, o); c.lineWidth = o.mini ? 1.3 : 3; c.lineCap = 'round'; c.beginPath();
        for (let i = 0; i <= blades; i++) {
          const x = (i + rand(i + l * 300)) * w / blades, tall = H * (.45 + .55 * rand(i + 90 + l * 200)) * (l ? .75 : 1), sway = Math.sin(t * 1.1 + x * .02 + l) * tall * .22 + (rand(i + 7) - .5) * tall * .4;
          c.moveTo(x, h + 2); c.quadraticCurveTo(x, h - tall * .6, x + sway, h - tall);
        }
        c.stroke();
      }
      for (let i = 0; i < N; i++) {
        const x = w * (.02 + .96 * rand(i + 1)) + Math.sin(t * (.3 + rand(i) * .4) + i) * (o.mini ? 14 : 42), y = h * (.1 + .78 * rand(i + 60)) + Math.sin(t * (.4 + rand(i + 5) * .5) + i * 2) * (o.mini ? 7 : 34);
        const on = Math.pow(Math.max(0, Math.sin(t * (.9 + rand(i + 33) * .9) + i * 2.4)), 1.6); if (on < .02) continue;
        [[5.5, .1], [3.3, .2], [1.9, .4], [1, 1]].forEach(([m, al]) => { c.fillStyle = ink(56 + rand(i + 21) * 24, al * on, o); c.beginPath(); c.arc(x, y, r * m, 0, TAU); c.fill(); });
      }
    } },
    { id: 'systeme', name: 'Système solaire', draw(c, w, h, t, o) {
      const x0 = o.mini ? w * .64 : w / 2, y0 = h / 2, RX = o.mini ? w * .62 : w * .72, RY = o.mini ? h * .95 : h * .3, tilt = o.mini ? -.05 : -.35, U = o.mini ? h / 66 : 2.6;
      const PL = [[.16, 2.1, 30, 1.6], [.25, 2.9, 42, 1.15], [.34, 3.1, 205, .9], [.43, 2.5, 8, .74], [.6, 6.6, 28, .42], [.76, 5.4, 46, .3], [.89, 4.2, 182, .22], [1, 4, 232, .17]];
      for (let i = 0; i < (o.mini ? 40 : 120); i++) { c.fillStyle = ink(220 + rand(i) * 80, .2 + .5 * Math.abs(Math.sin(t + i)), o); c.fillRect(rand(i + 8) * w, rand(i + 80) * h, U * .55, U * .55); }
      at(c, x0, y0, tilt, 1, () => {
        c.lineWidth = o.mini ? .8 : 1.4; PL.forEach(([d], i) => { c.strokeStyle = ink(230, .38, o); c.beginPath(); c.ellipse(0, 0, RX * d, RY * d, 0, 0, TAU); c.stroke(); });
        const put = PL.map(([d, r, hue, v], i) => { const a = t * v * 1.1 + i * 2.2; return { x: Math.cos(a) * RX * d, y: Math.sin(a) * RY * d, r: r * U * (.85 + .15 * Math.sin(a)), hue: hue, ring: i === 5, front: Math.sin(a) > 0 }; });
        const planet = q => {
          c.fillStyle = ink(q.hue, 1, o); c.beginPath(); c.arc(q.x, q.y, q.r, 0, TAU); c.fill();
          c.fillStyle = o.dark ? 'rgba(10,12,30,.35)' : 'rgba(255,255,255,.35)'; c.beginPath(); c.arc(q.x + q.r * .3, q.y + q.r * .2, q.r * .72, 0, TAU); c.fill();
          if (q.ring) { c.strokeStyle = ink(38, .95, o); c.lineWidth = U * .9; c.beginPath(); c.ellipse(q.x, q.y, q.r * 1.95, q.r * .62, -.3, 0, TAU); c.stroke(); }
        };
        put.filter(q => !q.front).forEach(planet);
        [[2.3, .1], [1.75, .2], [1.35, .35], [1, 1]].forEach(([m, al]) => { c.fillStyle = ink(44, al, o); c.beginPath(); c.arc(0, 0, U * 8.2 * m * (1 + .03 * Math.sin(t * 3 + m)), 0, TAU); c.fill(); });
        put.filter(q => q.front).forEach(planet);
      });
      const q = (t * .16) % 1.5, cx = w * (1.15 - q * 1.3), cy = h * (.08 + q * .55); // comète
      for (let i = 0; i < 16; i++) { c.fillStyle = ink(190, .8 * (1 - i / 16), o); c.beginPath(); c.arc(cx + i * U * 2.4, cy - i * U * 2.4 * .42 * h / w * (o.mini ? 2 : 1), U * 1.5 * (1 - i / 20), 0, TAU); c.fill(); }
    } },
    { id: 'labyrinthe', name: 'Labyrinthe', draw(c, w, h, t, o) {
      const cell = o.mini ? 11 : 27, cols = Math.max(3, Math.floor(w / cell)), rows = Math.max(3, Math.floor(h / cell)), st = o.st, build = o.mini ? 4 : 2.6, solve = o.mini ? 5 : 3.2, T = build + solve + 1.6;
      const era = Math.floor(t / T), tt = t % T, key = cols + 'x' + rows + ':' + era, cw = w / cols, ch = h / rows;
      if (st.key !== key) { st.key = key; st.m = maze(cols, rows, era + 3); }
      const m = st.m, n = Math.min(m.cut.length, Math.floor(m.cut.length * tt / build)), xy = k => [(k % cols + .5) * cw, (Math.floor(k / cols) + .5) * ch], B = 10, fade = Math.min(1, (T - tt) * 2);
      c.lineCap = 'round'; c.lineJoin = 'round'; c.lineWidth = cell * .5;
      for (let b = 0; b < B; b++) {
        const lo = Math.floor(b * m.cut.length / B), hi = Math.min(n, Math.floor((b + 1) * m.cut.length / B)); if (hi <= lo) break;
        c.strokeStyle = ink(222 + b * 10, .5 * fade, o); c.beginPath();
        for (let i = lo; i < hi; i++) { const A = xy(m.cut[i][0]), Z = xy(m.cut[i][1]); c.moveTo(A[0], A[1]); c.lineTo(Z[0], Z[1]); }
        c.stroke();
      }
      const go = Math.min(1, (tt - build) / solve); if (go <= 0) return;
      const pos = go * (m.way.length - 1), full = Math.floor(pos), f = pos - full; let [x, y] = xy(m.way[0]);
      c.strokeStyle = ink(46, fade, o); c.lineWidth = cell * .26; c.beginPath(); c.moveTo(x, y);
      for (let i = 1; i <= full; i++) { [x, y] = xy(m.way[i]); c.lineTo(x, y); }
      if (full + 1 < m.way.length) { const q = xy(m.way[full + 1]); x += (q[0] - x) * f; y += (q[1] - y) * f; c.lineTo(x, y); }
      c.stroke(); c.fillStyle = ink(14, fade, o); c.beginPath(); c.arc(x, y, cell * .36, 0, TAU); c.fill();
    } }
  ];
  /* ---------- Événements : offertes à qui termine un quiz pendant ces jours-là (from, to), ou exploit en mort subite (bonus) ---------- */
  const EVENT = [
    { id: 'trounoir', name: 'Trou noir', bonus: 10, n: 20, how: 'Réussis 10 questions de mort subite dans une même partie, en solo ou au quiz du jour.', draw(c, w, h, t, o) {
      const x0 = o.mini ? w * .64 : w / 2, y0 = h / 2, S = o.mini ? h * .25 : Math.min(w * .17, h * .13), flat = .2, tilt = -.16, N = o.mini ? 520 : 1700, z = o.mini ? 1.3 : 2.4, grow = o.mini ? 1 : Math.min(1, t / 1.5);
      const farX = o.mini ? w * .75 : w * .85, farY = o.mini ? h * .9 : h * .62;
      c.lineCap = 'round';
      for (let i = 0, n = o.mini ? 90 : 170; i < n; i++) { // étoiles aspirées, de plus en plus vite
        const q = (t * (.05 + rand(i) * .06) + rand(i + 50)) % 1, d = 1 - Math.pow(q, 2.4), a = rand(i + 9) * TAU + 1.6 * q * q + 2.6 * Math.pow(q, 9), len = .01 + .09 * Math.pow(q, 6);
        const p = (d, a) => [x0 + Math.cos(a) * (S * .9 + d * farX), y0 + Math.sin(a) * (S * .9 + d * farY)], A = p(d, a), B = p(d + len * .6, a - len * 1.6);
        c.strokeStyle = ink(205 + rand(i + 4) * 90, Math.min(1, q * 5) * (.45 + .5 * q), o); c.lineWidth = z * (.8 + rand(i + 2) * .7); c.beginPath(); c.moveTo(A[0], A[1]); c.lineTo(B[0], B[1]); c.stroke();
      }
      at(c, x0, y0, tilt, 1, () => {
        const g = c.createRadialGradient(0, 0, S * .9, 0, 0, S * 2.3); g.addColorStop(0, ink(30, .55, o)); g.addColorStop(.4, ink(14, .2, o)); g.addColorStop(1, ink(330, 0, o));
        c.fillStyle = g; c.beginPath(); c.arc(0, 0, S * 2.3, 0, TAU); c.fill();
        const disk = front => { for (let i = 0; i < N; i++) { // disque de matière : plus vif du côté qui vient vers nous
          const f = Math.pow(rand(i + 300), 1.35), r = S * (1.3 + f * 2.5 * grow), a = rand(i) * TAU + t * 3.4 / Math.pow(r / S, 1.5), sn = Math.sin(a); if (sn > 0 !== front) continue;
          c.fillStyle = ink(50 - f * 62, (1 - f * .75) * (.62 - .38 * Math.cos(a)), o); c.fillRect(Math.cos(a) * r, sn * r * flat, z * 1.7, z);
        } };
        disk(false);
        c.fillStyle = o.dark ? '#05060d' : '#17182c'; c.beginPath(); c.arc(0, 0, S, 0, TAU); c.fill();
        [[5, .14], [3, .28], [1.2, 1]].forEach(([m, al]) => { c.strokeStyle = ink(44, al * (.9 + .1 * Math.sin(t * 2.4)), o); c.lineWidth = S * .055 * m; c.beginPath(); c.arc(0, 0, S * 1.08, 0, TAU); c.stroke(); }); // anneau de lumière
        disk(true);
      });
    } },
    { id: 'nouvelan', name: 'Bonne année 2027', from: Date.parse('2027-01-01T00:00:00+01:00'), to: Date.parse('2027-01-08T00:00:00+01:00'), how: 'Offerte à tous ceux qui terminent un quiz entre le 1er et le 7 janvier.', draw(c, w, h, t, o) {
      const tt = t % 12, x0 = o.mini ? w * .64 : w / 2, y0 = o.mini ? h / 2 : h * .46, R = o.mini ? h * .4 : Math.min(w * .32, 150); c.textAlign = 'center'; c.textBaseline = 'middle';
      if (tt < 5) { // 5, 4, 3, 2, 1
        const n = 5 - Math.floor(tt), f = tt % 1, s = f < .18 ? 1.5 - f / .18 * .5 : 1;
        c.lineWidth = R * .13; c.strokeStyle = ink(230, .3, o); c.beginPath(); c.arc(x0, y0, R, 0, TAU); c.stroke();
        c.strokeStyle = ink(46, 1, o); c.lineCap = 'round'; c.beginPath(); c.arc(x0, y0, R, -Math.PI / 2, -Math.PI / 2 + TAU * (1 - f)); c.stroke();
        at(c, x0, y0 + R * .06, 0, s, () => { c.font = '800 ' + R * 1.25 + 'px ' + FONT; c.fillStyle = ink(n * 62 + 300, 1, o); c.fillText(n, 0, 0); });
        for (let i = 0; i < 24; i++) { const a = i * TAU / 24, d = R * (1.35 + f * (o.mini ? 2.4 : 1.1)); c.fillStyle = ink(46 + i * 15, (1 - f) * .8, o); c.fillRect(x0 + Math.cos(a) * d, y0 + Math.sin(a) * d, o.mini ? 2 : 5, o.mini ? 2 : 5); }
        return;
      }
      const u = tt - 5, end = Math.min(1, (12 - tt) * 2);
      for (let k = 0; k < (o.mini ? 16 : 20); k++) { // feux d'artifice
        const s = u - k * .38; if (s < 0 || s > 1.9) continue;
        const x = w * (.06 + .88 * rand(k + 2)), y = h * (.12 + (o.mini ? .6 : .55) * rand(k + 30)), S = (o.mini ? h * .62 : w * .3) * (.7 + .5 * rand(k + 50)), d = S * (1 - Math.pow(1 - Math.min(1, s / 1.3), 3)), hue = rand(k + 70) * 360;
        for (let i = 0; i < 30; i++) { const a = i * TAU / 30 + k, q = d * (i % 2 ? 1 : .62), z = (o.mini ? 2 : 5) * (1 - s / 2.4); c.fillStyle = ink(hue + (i % 2) * 40, Math.max(0, 1 - s / 1.9) * end, o); c.beginPath(); c.arc(x + Math.cos(a) * q, y + Math.sin(a) * q + s * s * S * .12, z, 0, TAU); c.fill(); }
      }
      const pop = Math.min(1, u / .3), z = (pop < 1 ? .4 + pop * .75 : 1 + .15 * Math.max(0, 1 - (u - .3) * 5)) * (1 + .02 * Math.sin(u * 5)), fs = o.mini ? Math.min(h * .3, w * .07) : Math.min(w * .125, 60);
      at(c, x0, y0, o.mini ? 0 : -.05, z, () => {
        c.lineJoin = 'round'; c.strokeStyle = o.dark ? 'rgba(18,19,31,' + .85 * end + ')' : 'rgba(255,252,244,' + .9 * end + ')';
        [['Bonne année', -.52, 1, 46], ['2027', .62, 1.35, 12]].forEach(([s, y, m, hue]) => { c.font = '800 ' + fs * m + 'px ' + FONT; c.lineWidth = fs * .3; c.strokeText(s, 0, y * fs); c.fillStyle = ink(hue + 14 * Math.sin(u * 3), end, o); c.fillText(s, 0, y * fs); });
      });
    } }
  ];
  /* ---------- Bannières à compteur, onglet « Spécial » (bonnes réponses au quiz, comptées par le serveur). La page n'affiche que « 12/100 », sans dire de quoi il s'agit ---------- */
  // Points de terre ferme répartis sur la sphère (contours simplifiés des continents, en longitude, latitude).
  const LAND = [
    [-168,66,-156,71,-125,70,-95,72,-82,68,-94,60,-82,55,-78,62,-64,59,-56,52,-66,45,-70,42,-75,36,-81,31,-80,25,-84,30,-97,26,-97,20,-91,18,-87,21,-88,16,-83,10,-78,8,-85,11,-95,16,-105,20,-112,30,-118,34,-124,41,-124,48,-135,58,-150,60,-162,55,-165,61],
    [-73,78,-60,82,-30,83,-20,75,-25,70,-42,60,-52,65,-55,70], [-78,8,-72,12,-60,9,-50,1,-35,-6,-39,-15,-48,-26,-57,-36,-65,-42,-68,-54,-74,-52,-73,-38,-70,-20,-76,-14,-81,-5,-78,2],
    [-17,15,-16,22,-9,32,-5,36,10,37,11,33,20,31,32,31,35,24,43,12,51,12,42,-2,40,-15,35,-22,32,-28,27,-34,18,-34,12,-18,13,-7,9,1,8,5,-7,5,-13,9], [44,-16,50,-13,49,-20,46,-25,44,-22],
    [-9,37,-9,43,-1,44,-4,48,3,51,8,54,12,54,20,55,24,59,29,60,22,61,25,65,18,62,17,57,12,56,6,58,5,62,14,68,26,71,42,67,55,68,70,73,100,77,140,73,179,69,178,64,163,60,162,53,156,57,155,60,142,59,136,54,140,48,130,42,127,35,126,39,121,39,122,31,118,24,109,21,109,12,105,9,100,13,104,2,98,9,95,17,88,22,80,14,77,8,73,18,67,25,57,26,50,30,51,25,56,26,60,22,52,16,43,13,35,28,35,36,27,37,27,41,41,41,37,46,30,46,28,42,23,37,19,41,13,45,18,40,16,38,12,43,8,44,3,43,0,39,-5,36],
    [-5,50,1,51,0,54,-3,58,-6,58,-4,54], [130,31,136,34,141,36,142,44,145,44,140,41,137,37], [109,1,117,7,118,1,115,-4,110,-3], [95,5,104,-2,106,-6,114,-8,105,-8], [131,-1,141,-3,150,-10,138,-8],
    [114,-22,122,-17,130,-12,136,-12,139,-17,142,-11,146,-19,153,-27,150,-37,141,-38,131,-31,116,-35], [173,-35,178,-38,171,-46,167,-46], [-24,65,-14,66,-14,64,-20,63]
  ];
  const land = n => once('terre' + n, () => {
    const inside = (x, y) => y < -72 || LAND.some(p => { let k = false; for (let i = 0, j = p.length - 2; i < p.length; j = i, i += 2) if ((p[i + 1] > y) !== (p[j + 1] > y) && x < (p[j] - p[i]) * (y - p[i + 1]) / (p[j + 1] - p[i + 1]) + p[i]) k = !k; return k; });
    const out = [];
    for (let i = 0; i < n; i++) { const z = 1 - 2 * (i + .5) / n, lo = (i * 2.399963) % TAU, la = Math.asin(z); if (inside(lo * 360 / TAU - 180, la * 360 / TAU)) out.push([lo - Math.PI, la]); }
    return out;
  });
  const TOWNS = [[7.4, 47], [-74, 40.7], [139.7, 35.7], [-43, -23], [151, -34], [18.4, -34], [77, 28.6], [-99, 19.4], [37.6, 55.7], [103.8, 1.3], [-122, 37.8], [31, 30], [-58, -34.6], [116, 40], [-17, 14.7], [174, -41]].map(p => { const lo = p[0] * TAU / 360, la = p[1] * TAU / 360; return [Math.cos(la) * Math.sin(lo), Math.sin(la), Math.cos(la) * Math.cos(lo)]; });
  // Animal de profil en course, tourné vers la droite : c est à l'échelle de sa hauteur (1), pattes au sol en y = 0.
  const BEASTS = [
    { n: 'elephant', b: [.62, .4], y: .62, leg: .4, lw: .15, v: 1.1, s: 1.15 }, { n: 'girafe', b: [.42, .2], y: .82, leg: .68, lw: .06, v: 1.3, s: 1.2 },
    { n: 'lion', b: [.48, .19], y: .5, leg: .4, lw: .085, v: 2, s: .78 }, { n: 'gazelle', b: [.4, .15], y: .58, leg: .5, lw: .045, v: 2.3, s: .74 },
    { n: 'rhino', b: [.6, .3], y: .5, leg: .32, lw: .13, v: 1.4, s: .9 }, { n: 'zebre', b: [.44, .19], y: .6, leg: .5, lw: .06, v: 2, s: .86 }
  ];
  function beast(c, k, t, o) {
    const a = BEASTS[k], [L, H] = a.b, p = t * a.v * 5.2, y = -a.y - Math.abs(Math.sin(p)) * .05, el = (x, yy, rx, ry, r) => { c.beginPath(); c.ellipse(x, yy, rx, ry, r || 0, 0, TAU); c.fill(); };
    const line = (w, pts) => { c.lineWidth = w; c.beginPath(); pts.forEach((q, i) => (i ? c.lineTo(q[0], q[1]) : c.moveTo(q[0], q[1]))); c.stroke(); };
    c.lineCap = c.lineJoin = 'round';
    [[-.72, 0], [-.6, 1.1], [.66, 2.6], [.78, 3.6]].forEach(([x, f], i) => { // pattes à deux segments
      const s = Math.sin(p + f), lift = Math.max(0, Math.cos(p + f)) * .3, x0 = x * L, x1 = x0 + s * a.leg * .32 + (i < 2 ? -.02 : .02), x2 = x0 + s * a.leg * .62 - lift * .3, y1 = y + (a.y) * .5;
      c.globalAlpha = i % 2 ? 1 : .62; line(a.lw, [[x0, y + H * .4], [x1, y1], [x2, -lift * a.leg * .6 - a.lw / 2]]);
    });
    c.globalAlpha = 1; el(0, y, L, H, a.n === 'lion' ? -.05 : 0);
    const sw = Math.sin(p) * .06;
    if (a.n === 'elephant') { el(L * .98, y - .18, .24, .25); line(.1, [[L + .18, y - .12], [L + .3, y + .12], [L + .25 + sw, y + .42]]); line(.05, [[L + .12, y + .02], [L + .3, y + .1], [L + .42, y + .02]]); line(.035, [[-L, y - .1], [-L - .12, y + .2]]); c.save(); c.globalCompositeOperation = 'destination-out'; c.lineWidth = .025; c.beginPath(); c.ellipse(L * .78, y - .14, .17 + sw * .4, .24, .2, 0, TAU); c.stroke(); c.restore(); }
    if (a.n === 'girafe') { c.beginPath(); c.moveTo(L * .45, y - H * .7); c.lineTo(L + .2 + sw, y - .86); c.lineTo(L + .31 + sw, y - .82); c.lineTo(L * 1.02, y + H * .3); c.fill(); el(L + .34 + sw, y - .85, .15, .065, .35); line(.028, [[L + .24 + sw, y - .88], [L + .21 + sw, y - 1]]); line(.03, [[-L, y - .05], [-L - .1, y + .22]]); }
    if (a.n === 'lion') { el(L + .02, y - .15, .24, .25); el(L + .2, y - .14, .12, .09, .15); line(.04, [[-L, y - .05], [-L - .2, y - .16 + sw], [-L - .34, y - .02 + sw * 2]]); el(-L - .36, y + sw * 2, .055, .05); }
    if (a.n === 'gazelle' || a.n === 'zebre') { const z = a.n === 'zebre'; line(z ? .17 : .1, [[L * .8, y - .04], [L + .15, y - .3]]); el(L + .25, y - .33, .14, z ? .07 : .055, .45); if (z) line(.05, [[L * .55, y - .2], [L + .08, y - .42]]); else line(.026, [[L + .16, y - .36], [L + .1, y - .5], [L + .13, y - .64]]); line(z ? .035 : .03, [[-L, y - .06], [-L - .14, y + .1 + sw]]); }
    if (a.n === 'rhino') { el(L + .04, y + .02, .26, .19, .25); el(L + .24, y + .08, .13, .1, .3); c.beginPath(); c.moveTo(L + .24, y); c.lineTo(L + .42, y - .24); c.lineTo(L + .36, y + .06); c.fill(); line(.06, [[L - .06, y - .16], [L - .1, y - .28]]); line(.03, [[-L, y - .08], [-L - .1, y + .14]]); }
    if (a.n === 'zebre' || a.n === 'girafe') { // rayures et taches : découpées dans la silhouette
      c.save(); c.globalCompositeOperation = 'destination-out';
      if (a.n === 'zebre') { for (let i = -3; i < 4; i++) line(.032, [[i * L * .25 - .02, y - H * .95], [i * L * .25 + .03, y + H * .75]]); }
      else for (let i = 0; i < 12; i++) el((rand(i) - .5) * L * 1.6, y + (rand(i + 20) - .5) * H * 1.2, .035 + .02 * rand(i + 40), .028);
      c.restore();
    }
  }
  const COUNT = [
    { id: 'globe', name: 'Tour du monde', n: 100, draw(c, w, h, t, o) {
      const x0 = o.mini ? w * .64 : w / 2, y0 = h / 2, R = o.mini ? h * .44 : Math.min(w * .38, h * .3), spin = t * .28, tilt = .38, z = o.mini ? 1.5 : 3, ct = Math.cos(tilt), st = Math.sin(tilt);
      const turn = ([x, y, q]) => { const cs = Math.cos(spin), sn = Math.sin(spin), a = x * cs + q * sn, b = q * cs - x * sn; return [a, y * ct - b * st, y * st + b * ct]; };
      const P = v => [x0 + v[0] * R, y0 - v[1] * R];
      for (let i = 0, n = o.mini ? 46 : 110; i < n; i++) { c.fillStyle = ink(210 + rand(i) * 60, .2 + .5 * Math.abs(Math.sin(t * .9 + i)), o); c.fillRect(rand(i + 7) * w, rand(i + 77) * h, z * .7, z * .7); }
      const g = c.createRadialGradient(x0 - R * .4, y0 - R * .45, R * .1, x0, y0, R); g.addColorStop(0, ink(200, .42, o)); g.addColorStop(1, ink(225, .2, o)); c.fillStyle = g; c.beginPath(); c.arc(x0, y0, R, 0, TAU); c.fill();
      c.lineWidth = o.mini ? .6 : 1; c.strokeStyle = ink(205, .3, o); // méridiens et parallèles
      const curve = f => { c.beginPath(); let up = true; for (let i = 0; i <= 40; i++) { const v = turn(f(i / 40)); if (v[2] < 0) { up = true; continue; } const p = P(v); if (up) c.moveTo(p[0], p[1]); else c.lineTo(p[0], p[1]); up = false; } c.stroke(); };
      for (let m = 0; m < 12; m++) curve(u => { const la = (u - .5) * Math.PI, lo = m * TAU / 12; return [Math.cos(la) * Math.sin(lo), Math.sin(la), Math.cos(la) * Math.cos(lo)]; });
      for (let m = -2; m < 3; m++) curve(u => { const la = m * .52, lo = u * TAU; return [Math.cos(la) * Math.sin(lo), Math.sin(la), Math.cos(la) * Math.cos(lo)]; });
      const dots = [new Path2D(), new Path2D(), new Path2D()], d = o.mini ? 1.9 : R * .026;
      land(o.mini ? 1500 : 4200).forEach(([lo, la]) => { const v = turn([Math.cos(la) * Math.sin(lo), Math.sin(la), Math.cos(la) * Math.cos(lo)]); if (v[2] <= 0) return; const p = P(v); dots[v[2] > .6 ? 2 : v[2] > .28 ? 1 : 0].rect(p[0] - d / 2, p[1] - d / 2, d, d); });
      dots.forEach((q, i) => { c.fillStyle = ink(145, [.4, .7, 1][i], o); c.fill(q); });
      c.strokeStyle = ink(200, .8, o); c.lineWidth = z * .7; c.beginPath(); c.arc(x0, y0, R, 0, TAU); c.stroke();
      for (let k = 0; k < 7; k++) { // vols entre deux villes : la trace s'allonge derrière l'avion
        const u = t * .24 + k / 7 * 1.6, e = Math.floor(u / 1.6), q = (u % 1.6), A = TOWNS[(k * 5 + e * 3) % 16]; let B = TOWNS[(k * 5 + e * 3 + 1 + (k + e) % 6) % 16]; const om = Math.acos(Math.max(-1, Math.min(1, A[0] * B[0] + A[1] * B[1] + A[2] * B[2]))), so = Math.sin(om) || 1;
        const head = Math.min(1, q), tail = Math.max(0, q - .6), N = 26, hue = [46, 12, 325, 190, 280, 30, 350][k]; let last = null, dir = null;
        for (let i = 0; i <= N; i++) {
          const f = tail + (head - tail) * i / N, a = Math.sin((1 - f) * om) / so, b = Math.sin(f * om) / so, up = 1 + .32 * Math.sin(f * Math.PI) * Math.min(1, om), v = turn([(A[0] * a + B[0] * b) * up, (A[1] * a + B[1] * b) * up, (A[2] * a + B[2] * b) * up]), p = P(v), vis = v[2] > 0 || Math.hypot(v[0], v[1]) > 1.01;
          if (last && vis && last[2]) { c.strokeStyle = ink(hue, .15 + .85 * i / N, o); c.lineWidth = z; c.beginPath(); c.moveTo(last[0], last[1]); c.lineTo(p[0], p[1]); c.stroke(); dir = Math.atan2(p[1] - last[1], p[0] - last[0]); }
          last = [p[0], p[1], vis];
        }
        if (last && last[2] && dir !== null && q < 1) at(c, last[0], last[1], dir, o.mini ? 4.6 : R * .062, () => { c.fillStyle = o.dark ? '#fff' : '#17182c'; c.beginPath(); [[1.2, 0], [.3, .22], [-.3, 1.05], [-.62, 1.05], [-.2, .2], [-.8, .16], [-1.1, .5], [-1.3, .5], [-1.12, 0], [-1.3, -.5], [-1.1, -.5], [-.8, -.16], [-.2, -.2], [-.62, -1.05], [-.3, -1.05], [.3, -.22]].forEach((p, i) => (i ? c.lineTo(p[0], p[1]) : c.moveTo(p[0], p[1]))); c.fill(); });
      }
    } },
    { id: 'bobine', name: 'Cinéphile', n: 50, draw(c, w, h, t, o) {
      const m = o.mini, dk = o.dark ? '#0b0c16' : '#23243a', S = m ? h * .74 : Math.min(w * .5, h * .27), W = S * 1.32, body = '#f6ead0';
      // Scènes animées dans les cases de la pellicule.
      const scene = (k, u) => {
        const sky = [[228, 268], [18, 46], [195, 165], [285, 330], [205, 225]][k], g = c.createLinearGradient(0, 0, 0, 1); g.addColorStop(0, ink(sky[0], .95, o)); g.addColorStop(1, ink(sky[1], .75, o)); c.fillStyle = g; c.fillRect(0, 0, 1.5, 1);
        c.fillStyle = body;
        if (k === 0) { c.beginPath(); c.arc(.98, .42, .27, 0, TAU); c.fill(); c.fillStyle = 'rgba(0,0,0,.16)'; [[.9, .33, .06], [1.06, .5, .08], [.93, .55, .04]].forEach(q => { c.beginPath(); c.arc(q[0], q[1], q[2], 0, TAU); c.fill(); }); at(c, .15 + (u * .32 % 1) * .62, .92 - (u * .32 % 1) * .5, .85, .13, () => { c.fillStyle = '#ff5a36'; c.beginPath(); c.moveTo(0, -1.3); c.quadraticCurveTo(.6, -.3, .4, .7); c.lineTo(-.4, .7); c.quadraticCurveTo(-.6, -.3, 0, -1.3); c.fill(); c.fillStyle = '#ffd23f'; c.beginPath(); c.moveTo(-.3, .75); c.lineTo(.3, .75); c.lineTo(0, 1.3 + .4 * Math.sin(u * 30)); c.fill(); }); }
        else if (k === 1) { c.beginPath(); c.arc(.75, .62, .24, 0, TAU); c.fill(); c.fillStyle = 'rgba(30,20,40,.85)'; c.fillRect(0, .76, 1.5, .24); const x = 1.5 - (u * .3 % 1) * 2; c.fillRect(x, .5, .09, .3); c.fillRect(x - .13, .58, .3, .06); c.fillRect(x - .13, .5, .06, .1); c.fillRect(x + .12, .46, .06, .15); }
        else if (k === 2) { c.fillStyle = 'rgba(12,30,60,.85)'; c.beginPath(); c.moveTo(0, 1); for (let x = 0; x <= 1.5; x += .1) c.lineTo(x, .78 + .04 * Math.sin(x * 9 + u * 4)); c.lineTo(1.5, 1); c.fill(); at(c, .75, .74, .07 * Math.sin(u * 2), 1, () => { c.beginPath(); c.moveTo(-.38, -.06); c.lineTo(.42, -.1); c.lineTo(.3, .09); c.lineTo(-.3, .09); c.fill(); c.fillStyle = body; c.fillRect(-.22, -.17, .44, .1); c.fillStyle = '#ff5a36'; [-.15, 0, .15].forEach(x => c.fillRect(x - .03, -.33, .07, .16)); }); }
        else if (k === 3) { const b = 1 + .12 * Math.pow(Math.abs(Math.sin(u * 3)), 4); at(c, .75, .52, 0, .36 * b, () => { c.fillStyle = '#ff3d6e'; c.beginPath(); c.moveTo(0, .85); c.bezierCurveTo(-1.5, -.1, -.75, -1.15, 0, -.4); c.bezierCurveTo(.75, -1.15, 1.5, -.1, 0, .85); c.fill(); }); }
        else { const n = 3 - Math.floor(u) % 3, f = u % 1; c.strokeStyle = body; c.lineWidth = .025; c.beginPath(); c.arc(.75, .5, .36, 0, TAU); c.moveTo(.1, .5); c.lineTo(1.4, .5); c.moveTo(.75, .06); c.lineTo(.75, .94); c.stroke(); c.fillStyle = 'rgba(0,0,0,.28)'; c.beginPath(); c.moveTo(.75, .5); c.arc(.75, .5, .7, -Math.PI / 2, -Math.PI / 2 + f * TAU); c.fill(); c.fillStyle = body; c.font = '800 .5px ' + FONT; c.save(); c.scale(.01, .01); c.font = '800 52px ' + FONT; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText(n, 75, 53); c.restore(); }
      };
      const strip = (y, rot, v, off, al) => at(c, w / 2, y, rot, 1, () => {
        const L = Math.hypot(w, m ? 0 : h) / 2 + W, x = ((t * v * S) % (W * 5) + W * 5) % (W * 5), n = Math.ceil(2 * L / W) + 1, i0 = Math.floor((x - L) / W), pf = S * .085, stp = W / 6; c.globalAlpha = al;
        c.fillStyle = dk; c.fillRect(-L, -S / 2, 2 * L, S);
        for (let i = i0; i <= i0 + n; i++) {
          const X = i * W - x; c.save(); c.translate(X + W * .04, -S * .34); c.scale(S * .68, S * .68); const fw = W * .92 / (S * .68); c.beginPath(); c.rect(0, 0, fw, 1); c.clip(); c.scale(fw / 1.5, 1); scene((((i + off) % 5) + 5) % 5, t + i * .37); c.restore(); c.globalAlpha = al;
          c.fillStyle = o.dark ? '#d9d6e8' : '#fffaf0'; for (let j = 0; j < 6; j++) [-S * .455, S * .37].forEach(yy => c.fillRect(X + j * stp + stp * .28, yy, stp * .44, pf));
        }
      });
      const reel = (x, y, r, a) => at(c, x, y, a, 1, () => {
        c.fillStyle = dk; c.beginPath(); c.arc(0, 0, r * .9, 0, TAU); c.fill(); c.strokeStyle = ink(265, .5, o); c.lineWidth = r * .02; for (let i = 1; i < 5; i++) { c.beginPath(); c.arc(0, 0, r * (.5 + i * .09), 0, TAU); c.stroke(); }
        c.fillStyle = ink(46, 1, o); c.beginPath(); c.arc(0, 0, r, 0, TAU); for (let i = 0; i < 5; i++) { const q = i * TAU / 5, X = Math.cos(q) * r * .57, Y = Math.sin(q) * r * .57; c.moveTo(X + r * .25, Y); c.arc(X, Y, r * .25, 0, TAU, true); } c.moveTo(r * .11, 0); c.arc(0, 0, r * .11, 0, TAU, true); c.fill();
      });
      if (m) { strip(h / 2, 0, .42, 0, 1); reel(w * .9, h * .5, h * .42, t * 1.1); return; }
      strip(h * .16, -.16, .3, 2, .9); strip(h * .84, -.16, .3, 4, .9); strip(h * .5, .1, -.42, 0, 1);
      reel(w * .16, h * .31, S * .42, -t * .9); reel(w * .86, h * .69, S * .42, t * .9);
    } },
    { id: 'faune', name: 'Naturaliste', n: 50, draw(c, w, h, t, o) {
      const m = o.mini, gy = h * (m ? .9 : .7), x0 = m ? w * .64 : w * .5, R = m ? h * .4 : Math.min(w * .3, h * .17), U = m ? h * .56 : Math.min(w * .3, h * .16);
      const g = c.createLinearGradient(0, 0, 0, gy); g.addColorStop(0, ink(322, .26, o)); g.addColorStop(.6, ink(18, .34, o)); g.addColorStop(1, ink(44, .5, o)); c.fillStyle = g; c.fillRect(0, 0, w, gy);
      c.fillStyle = ink(42, 1, o); c.beginPath(); c.arc(x0, gy - R * .75, R, 0, TAU); c.fill(); [1.25, 1.55].forEach(k => { c.fillStyle = ink(38, .14, o); c.beginPath(); c.arc(x0, gy - R * .75, R * k, 0, TAU); c.fill(); });
      const far = (v, gap, f) => { const n = Math.ceil(w / gap) + 2, off = (t * v) % gap, k0 = Math.floor(t * v / gap); for (let i = -1; i < n; i++) f(i * gap - off, i + k0); };
      c.fillStyle = ink(350, .4, o); c.beginPath(); c.moveTo(0, gy); for (let x = 0; x <= w + 12; x += 12) { const q = (x + t * U * .12) / U; c.lineTo(x, gy - U * (.2 + .13 * Math.sin(q * .9) + .07 * Math.sin(q * 2.3))); } c.lineTo(w, gy); c.fill(); // collines
      const tree = o.dark ? 'rgba(58,28,60,' : 'rgba(86,46,70,';
      far(U * .32, U * 3.1, (x, k) => { const s = U * (.75 + .4 * rand(k + 3)); x += rand(k) * U * 1.4; c.strokeStyle = c.fillStyle = tree + '.9)'; c.lineCap = 'round'; c.lineWidth = s * .06; c.beginPath(); c.moveTo(x, gy); c.lineTo(x + s * .05, gy - s * .55); c.lineTo(x - s * .28, gy - s * .92); c.moveTo(x + s * .05, gy - s * .55); c.lineTo(x + s * .32, gy - s * .9); c.stroke(); c.beginPath(); c.ellipse(x, gy - s, s * .62, s * .13, 0, 0, TAU); c.ellipse(x + s * .2, gy - s * 1.1, s * .4, s * .1, 0, 0, TAU); c.fill(); });
      for (let i = 0; i < 6; i++) { const x = (w * 1.2 - ((t * U * .28 + i * U * .42) % (w * 1.4))), y = h * (m ? .2 : .2) + (i % 3) * U * .13 + Math.sin(t + i) * 3, f = Math.sin(t * 7 + i) * .5, s = U * .1; c.strokeStyle = tree + '1)'; c.lineWidth = m ? 1.3 : 2.4; c.beginPath(); c.moveTo(x - s, y - s * f); c.quadraticCurveTo(x - s * .4, y - s * .5, x, y); c.quadraticCurveTo(x + s * .4, y - s * .5, x + s, y - s * f); c.stroke(); } // oiseaux
      c.fillStyle = tree + (o.dark ? '1)' : '.95)'); c.fillRect(0, gy, w, h - gy);
      // La troupe : dessinée à part, pour découper les rayures et les taches sans trouer le décor.
      const cv = once('troupe' + (m ? 1 : 0), () => document.createElement('canvas')), d = Math.min(2, window.devicePixelRatio || 1), H = Math.ceil(U * 2.4), ww = Math.round(w * d), hh = Math.round(H * d); if (cv.width !== ww || cv.height !== hh) { cv.width = ww; cv.height = hh; }
      const q = cv.getContext('2d'); q.setTransform(1, 0, 0, 1, 0, 0); q.clearRect(0, 0, ww, hh); q.setTransform(d, 0, 0, d, 0, 0); const span = Math.max(w + U * 3, U * 1.75 * 6);
      for (let i = 0; i < 6; i++) { const x = ((t * U * .62 + i * span / 6) % span) - U * 1.5, k = [0, 3, 1, 5, 2, 4][i], s = U * BEASTS[k].s * (m ? .74 : .9); q.save(); q.translate(x, H - 1); q.scale(s, s); q.fillStyle = q.strokeStyle = o.dark ? '#150d1f' : '#2b1a33'; beast(q, k, t + i * .4, o); q.restore(); }
      c.drawImage(cv, 0, gy - H + (m ? 2 : U * .06), w, H);
      far(U * .95, U * .2, (x, k) => { const s = U * (.08 + .13 * rand(k)); c.strokeStyle = ink(40 + rand(k + 4) * 60, .75, o); c.lineWidth = m ? 1.1 : 2; c.beginPath(); c.moveTo(x, gy + U * .1); c.quadraticCurveTo(x, gy + U * .1 - s * .6, x + s * .5, gy + U * .1 - s); c.stroke(); }); // herbes
    } }
  ];
  const BY = {}; LIST.concat(RARE, DAILY, EVENT, COUNT).forEach(f => { BY[f.id] = f; });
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

  /* ---------- Bordures (indépendantes des bannières) ----------
     Gagnées au quiz seulement, en mort subite : 1 chance sur 50 par bonne réponse (40 une fois la série 1 complète), tirée par le serveur.
     Ajouter une bordure : une entrée ici (id de 2 à 12 lettres minuscules) ET dans BD_IDS de functions/index.js. */
  const run = (g, s) => 'background:linear-gradient(' + g + ') 0 0/200% 100%;animation:bdRun ' + s + 's linear infinite';
  const BORDERS = [
    { id: 'or', name: 'Or', css: run('100deg,#b9770e,#ffd766 18%,#fff6cf 26%,#f0a71c 38%,#b9770e 50%,#ffd766 68%,#fff6cf 76%,#f0a71c 88%,#b9770e', 5) },
    { id: 'arcenciel', name: 'Arc-en-ciel', css: run('90deg,#ff4d4d,#ffb020,#ffe94d,#3ddc84,#35b6ff,#9b5cff,#ff4d4d', 6) },
    { id: 'neon', name: 'Néon', css: run('90deg,#3b2a8c 0 30%,#00e5ff 44%,#fff 50%,#ff2bd6 56%,#3b2a8c 70%', 3) },
    { id: 'braise', name: 'Braise', css: run('90deg,#8a1500,#ff3d00 20%,#ffb300 38%,#ffe08a 46%,#ff6a00 60%,#d62000 80%,#8a1500', 4).replace('infinite', 'infinite,bdFlame .9s ease-in-out infinite') },
    { id: 'glace', name: 'Glace', css: run('115deg,#5bb8f5,#e9fbff 15%,#8fd8ff 30%,#fff 42%,#3f9fe8 55%,#d5f4ff 72%,#8fd8ff 86%,#5bb8f5', 9) },
    { id: 'pixels', name: 'Pixels', css: 'padding:4px;background:conic-gradient(#ff4fa3 25%,#ffd23f 0 50%,#35d6ff 0 75%,#7b4dff 0) 0 0/8px 8px;animation:bdStep 1.2s steps(4) infinite' }
  ];
  const hasBd = id => BORDERS.some(b => b.id === id), bdName = id => (BORDERS.find(b => b.id === id) || { name: '' }).name;
  // Pose (ou retire, si id est vide ou inconnu) la bordure d'un élément.
  function setBorder(el, id) {
    if (!el) return;
    let r = el.querySelector(':scope > .bdr');
    if (!hasBd(id)) { if (r) r.remove(); el.classList.remove('has-bd'); return; }
    if (!r) { r = document.createElement('i'); r.setAttribute('aria-hidden', 'true'); el.appendChild(r); }
    r.className = 'bdr bd-' + id; el.classList.add('has-bd');
    r.style.inset = '-' + (parseFloat(getComputedStyle(el).borderTopWidth) || 0) + 'px'; // recouvre exactement le bord de base
  }

  /* ---------- Bannières : une seule boucle, seulement pour celles visibles à l'écran ---------- */
  const css = document.createElement('style');
  css.textContent = '.has-fx{position:relative;isolation:isolate}' +
    '.has-fx>.fxb{position:absolute;z-index:-1;left:0;top:0;width:100%;height:100%;border-radius:inherit;pointer-events:none;opacity:.55;-webkit-mask-image:linear-gradient(90deg,rgba(0,0,0,.25),#000 55%,#000 70%,rgba(0,0,0,.35));mask-image:linear-gradient(90deg,rgba(0,0,0,.25),#000 55%,#000 70%,rgba(0,0,0,.35))}' +
    '.has-fx strong,.has-fx small,.has-fx .pos,.has-fx .sc,.has-fx .score,.has-fx .meta-time,.has-fx .acc-info,.has-fx h3{text-shadow:0 0 3px var(--card),0 0 3px var(--card),0 0 3px var(--card),0 0 6px var(--card),0 0 10px var(--card)}' +
    '.has-fx small,.has-fx .acc-elo,.has-fx .acc-info>span{color:var(--ink)}' +
    '.fxb.gold{opacity:.8}.fxb.show{opacity:1;-webkit-mask-image:none;mask-image:none}' +
    // Bordures : anneau posé à la place du bord de base (rendu transparent), indépendant de la bannière
    '.has-bd{position:relative;border-color:transparent!important}.has-bd>.bdr{position:absolute;z-index:0;inset:0;box-sizing:border-box;padding:3px;border-radius:inherit;pointer-events:none;-webkit-mask:linear-gradient(#000 0 0) content-box,linear-gradient(#000 0 0);-webkit-mask-composite:xor;mask:linear-gradient(#000 0 0) content-box exclude,linear-gradient(#000 0 0)}' +
    BORDERS.map(b => '.bdr.bd-' + b.id + '{' + b.css + '}').join('') +
    '@keyframes bdRun{to{background-position:-200% 0}}@keyframes bdStep{to{background-position:16px 0}}@keyframes bdFlame{50%{filter:brightness(1.3)}}@media (prefers-reduced-motion:reduce){.has-bd>.bdr{animation:none}}';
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
    let cv = el.querySelector(':scope > canvas.fxb');
    if (!has(id)) { if (cv) { live.delete(cv); cv.remove(); } el.classList.remove('has-fx'); return; }
    if (cv && cv._fx.id === id) return;
    if (!cv) { cv = document.createElement('canvas'); cv.className = 'fxb' + (cls ? ' ' + cls : ''); cv.setAttribute('aria-hidden', 'true'); el.appendChild(cv); }
    cv.classList.toggle('gold', isRare(id));
    cv._fx = { id: id, t0: performance.now(), st: {}, on: !seen };
    el.classList.add('has-fx'); live.add(cv); if (seen) { seen.unobserve(cv); seen.observe(cv); } wake();
  }
  // Classements : lit la bannière et la bordure publiques de chaque joueur (li[data-uid]) et les pose sur sa ligne.
  const known = {};
  function fill(box, db) {
    if (!db || !box) return;
    box.querySelectorAll('li[data-uid]').forEach(li => {
      const id = li.dataset.uid; if (!id) return;
      if (!known[id]) known[id] = Promise.all(['banner', 'border'].map(k => db.ref('users/' + id + '/' + k).once('value').then(s => s.val()))).catch(() => { delete known[id]; return []; });
      known[id].then(([b, d]) => { if (li.isConnected) { set(li, b); setBorder(li, d); } });
    });
  }
  const forget = id => { delete known[id]; };
  // Au 10/10 : d'abord celles du quiz du jour (daily), puis la série 1, puis la série 2 une fois la première complète, sinon n'importe laquelle.
  const eventOn = now => EVENT.filter(f => now >= f.from && now < f.to);
  const rareOpen = now => now >= RARE_FROM;
  function pick(owned, now, daily) {
    const not = l => l.filter(f => !(owned && owned[f.id])), all = rareOpen(now) ? LIST.concat(RARE) : LIST;
    const left = daily && not(DAILY).length ? not(DAILY) : not(LIST).length ? not(LIST) : not(all), from = left.length ? left : all;
    return from[Math.floor(Math.random() * from.length)].id;
  }
  window.WDFx = { borders: BORDERS.map(b => ({ id: b.id, name: b.name })), hasBd: hasBd, bdName: bdName, setBorder: setBorder, list: LIST.map(f => ({ id: f.id, name: f.name })), rare: RARE.map(f => ({ id: f.id, name: f.name })), daily: DAILY.map(f => ({ id: f.id, name: f.name })), event: EVENT.map(f => ({ id: f.id, name: f.name, bonus: f.bonus || 0, n: f.n || 0 })), count: COUNT.map(f => ({ id: f.id, name: f.name, n: f.n })), eventOn: now => eventOn(now).map(f => f.id), rareOpen: rareOpen, isRare: isRare, name: id => (has(id) ? BY[id].name : ''), has: has, paint: paint, set: set, fill: fill, forget: forget, pick: pick, dark: isDark, calm: isCalm };
})();
