// Barre du haut (Course / Quiz) : petit « + » à droite qui ouvre la liste des autres jeux.
// Ajouter un jeu : une entrée de plus dans GAMES.
(function () {
  'use strict';
  var GAMES = [
    { href: '/wikiguess', name: 'WikiGuess', sub: 'Faites deviner des personnalités en équipe', badge: 'Nouveau' }
  ];
  var nav = document.querySelector('nav.modes');
  if (!nav || nav.querySelector('.mm')) return;
  var here = location.pathname.replace(/\.html$/, '').replace(/\/+$/, '');
  var cur = GAMES.filter(function (g) { return g.href === here; })[0];
  var box = document.createElement('div');
  box.className = 'mm';
  box.innerHTML = '<button type="button" class="mm-btn' + (cur ? ' on' : '') + '" aria-haspopup="menu" aria-expanded="false" aria-controls="mmMenu"' +
    ' aria-label="' + (cur ? cur.name + ' (autres jeux)' : 'Autres jeux') + '" title="Autres jeux">' +
    (cur ? '<svg class="ic" aria-hidden="true"><use href="/icons.svg#guess"></use></svg>' : '<span aria-hidden="true">+</span>') + '</button>' +
    '<div class="mm-menu" id="mmMenu" role="menu" hidden><span class="mm-h">Autres jeux</span>' +
    GAMES.map(function (g) {
      return '<a role="menuitem" href="' + g.href + '"' + (g === cur ? ' aria-current="page" class="on"' : '') + '>' +
        '<span class="mm-ico"><svg class="ic" aria-hidden="true"><use href="/icons.svg#guess"></use></svg></span>' +
        '<span class="mm-t"><b>' + g.name + '</b><small>' + g.sub + '</small></span>' + (g.badge ? '<em>' + g.badge + '</em>' : '') + '</a>';
    }).join('') + '</div>';
  nav.appendChild(box);
  nav.classList.add('has-more');
  var btn = box.querySelector('.mm-btn'), menu = box.querySelector('.mm-menu');
  function set(open) { menu.hidden = !open; btn.setAttribute('aria-expanded', String(open)); }
  btn.addEventListener('click', function (e) { e.stopPropagation(); set(menu.hidden); if (!menu.hidden) { var a = menu.querySelector('a'); if (a) a.focus(); } });
  document.addEventListener('click', function (e) { if (!menu.hidden && !box.contains(e.target)) set(false); });
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && !menu.hidden) { set(false); btn.focus(); } });
})();
