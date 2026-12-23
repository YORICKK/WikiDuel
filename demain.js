// Carte « reviens demain » de l'écran de fin, partagée par la course (index.html) et le quiz (quiz.html) :
// série de jours, prochain cadeau, temps avant les prochains défis, et un seul bouton principal.
// WDDemain.render(box, { streak, today, pending, race, quiz, here, now, onPlay }) → true si la carte a un bouton principal.
//   race / quiz : défi de la course / quiz du jour déjà joué ; here : 'race' ou 'quiz' (la page) ; pending : le serveur compte encore la série.
'use strict';
window.WDDemain = (function () {
  // Copie de STREAK_GIFTS (functions/index.js) : garder les deux identiques.
  const GIFTS = [{ n: 7, t: 'Flamme olympique', liens: 20 }, { n: 30, t: 'Phénix', liens: 100 }];
  const ic = n => '<svg class="ic" aria-hidden="true"><use href="/icons.svg#' + n + '"></use></svg>';
  const days = n => n + ' jour' + (n > 1 ? 's' : '');

  // Temps avant minuit, heure de Zurich.
  function left(now) {
    const p = new Intl.DateTimeFormat('fr-CH', { timeZone: 'Europe/Zurich', hour: 'numeric', minute: 'numeric', hourCycle: 'h23' }).formatToParts(new Date(now));
    const v = t => +p.find(x => x.type === t).value, m = 24 * 60 - (v('hour') * 60 + v('minute')), h = Math.floor(m / 60);
    return h ? h + ' h ' + String(m % 60).padStart(2, '0') : m + ' min';
  }
  function css() {
    if (document.getElementById('dmCss')) return;
    const s = document.createElement('style'); s.id = 'dmCss';
    s.textContent = '.dm{display:grid;gap:12px;padding:16px;border-radius:18px;background:var(--card);border:2px solid #e8590c;text-align:center}.dm[hidden]{display:none}' +
      '.dm-t{display:flex;align-items:center;justify-content:center;gap:8px;font:800 21px/1.2 var(--display)}.dm-t .ic{width:26px;height:26px;margin:0;color:#e8590c;flex:none}' +
      '.dm-dots{display:flex;justify-content:center;gap:7px}.dm-dots i{width:26px;height:26px;border-radius:50%;display:grid;place-items:center;border:2px solid var(--line);font:800 12px var(--display);color:var(--muted)}' +
      '.dm-dots i.on{background:#e8590c;border-color:#e8590c;color:#fff}.dm-dots i.next{border:2px dashed #e8590c}.dm-dots .ic{width:14px;height:14px;margin:0}' +
      '.dm-bar{height:10px;border-radius:5px;background:var(--line);overflow:hidden}.dm-bar i{display:block;height:100%;background:#e8590c}' +
      '.dm p{margin:0;color:var(--muted);font-size:14.5px;line-height:1.45}.dm p b{color:var(--ink)}' +
      '.dm .btn.dm-go{width:100%;text-decoration:none;color:#fff;background:#d9480f;border-color:#d9480f}.dm .btn.dm-go.quiz{background:#7c3aed;border-color:#7c3aed}' +
      '.dm-link{justify-self:center;min-height:44px;padding:0 10px;border:0;background:none;color:var(--ink);font:700 15px var(--display);text-decoration:underline;text-underline-offset:3px;cursor:pointer}';
    document.head.appendChild(s);
  }

  function render(box, o) {
    css(); clearInterval(box._dm);
    const n = o.streak || 0, count = o.today && n > 0;
    const title = count ? days(n) + ' d’affilée' : o.pending ? 'Journée validée' : n ? 'Garde ta série de ' + days(n) : 'Lance ta série';
    const gift = GIFTS.find(g => g.n > n), won = count && GIFTS.find(g => g.n === n);
    let prog = '';
    if (n < 7) {
      for (let i = 1; i <= 7; i++) prog += '<i class="' + (i <= n ? 'on' : i === n + 1 ? 'next' : '') + '">' + (i <= n ? '✓' : i === 7 ? ic('badge') : i) + '</i>';
      prog = '<div class="dm-dots" aria-hidden="true">' + prog + '</div>';
    } else if (gift) prog = '<div class="dm-bar" aria-hidden="true"><i style="width:' + Math.round(100 * n / gift.n) + '%"></i></div>';
    const goal = (won ? 'Cadeau gagné : badge « ' + won.t + ' » et ' + won.liens + ' Liens !<br>' : '') +
      (o.pending && !count ? 'Ta série se met à jour…'
        : gift ? (count ? 'Encore <b>' + days(gift.n - n) + '</b>' : '<b>' + days(gift.n) + ' d’affilée</b>') + ' : badge « ' + gift.t + ' » et ' + gift.liens + ' Liens.' : '');
    // Un seul bouton : le défi qui reste à jouer (celui de la page d'abord), sinon le rappel.
    const play = o.here === 'quiz' ? (!o.quiz ? 'quiz' : !o.race ? 'race' : '') : (!o.race ? 'race' : !o.quiz ? 'quiz' : '');
    const ask = WDRemind.askable();
    const btn = play ? '<button type="button" class="btn dm-go ' + play + '" data-dm="' + play + '">' + (play === 'quiz' ? 'Jouer le quiz du jour' : 'Jouer le défi de la course') + '</button>' : '';
    const bell = 'Me prévenir demain à 18 h';
    box.innerHTML = '<div class="dm-t">' + ic('flame') + '<span>' + title + '</span></div>' + prog + (goal ? '<p>' + goal.replace(/« | »| (?=Liens|!)/g, m => m.replace(' ', '\u00a0')) + '</p>' : '') + btn +
      '<p>' + (play ? 'Prochains défi et quiz dans ' : 'Tout est joué pour aujourd’hui ! Nouveau défi et nouveau quiz dans ') + '<b data-left></b>.</p>' +
      (!ask ? (WDRemind.on() ? '<p>🔔 Rappel activé : on te fait signe à 18 h si tu n’as pas joué.</p>' : '')
        : play ? '<button type="button" class="dm-link" data-dm="bell">' + bell + '</button>'
        : '<button type="button" class="btn dm-go" data-dm="bell">' + bell + '</button>');
    const t0 = Date.now(), tick = () => { const e = box.querySelector('[data-left]'); if (e) e.textContent = left(o.now + Date.now() - t0); };
    tick(); box._dm = setInterval(() => { if (box.offsetParent) tick(); }, 15000);
    box.onclick = async e => {
      const b = e.target.closest('[data-dm]'); if (!b || b.disabled) return;
      b.disabled = true;
      try {
        if (b.dataset.dm !== 'bell') await o.onPlay(b.dataset.dm);
        else { await WDRemind.toggle(); if (WDRemind.on() && b.isConnected) render(box, Object.assign({}, o, { now: o.now + Date.now() - t0 })); }
      } finally { b.disabled = false; }
    };
    box.hidden = false;
    return !!(play || ask);
  }
  function hide(box) { clearInterval(box._dm); box.hidden = true; box.innerHTML = ''; }
  return { render, hide };
})();
