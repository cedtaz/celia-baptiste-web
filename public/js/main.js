(function () {
  'use strict';

  var reduit = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  var body = document.body;

  /* ——— Effet de défilement (parallaxe) sur les photos ———
     data-py / data-px / data-pr : coefficients de translation / rotation.
     data-pt : calculé sur le scroll de la page (hero) ; sinon par rapport au
     centre du parent dans la fenêtre. */
  var cibles = Array.prototype.slice.call(document.querySelectorAll('[data-py],[data-px],[data-pr]'));
  var raf = 0;

  function parallaxe() {
    raf = 0;
    var vh = window.innerHeight;
    var sy = window.pageYOffset || document.documentElement.scrollTop || 0;
    cibles.forEach(function (el) {
      var d;
      if (el.hasAttribute('data-pt')) d = -sy;
      else {
        var r = el.parentElement.getBoundingClientRect();
        d = r.top + r.height / 2 - vh / 2;
      }
      var ky = parseFloat(el.getAttribute('data-py') || '0');
      var kx = parseFloat(el.getAttribute('data-px') || '0');
      var kr = parseFloat(el.getAttribute('data-pr') || '0');
      el.style.transform = 'translate3d(' + (-d * kx).toFixed(1) + 'px,' + (-d * ky).toFixed(1) + 'px,0)' +
        (kr ? ' rotate(' + (-d * kr).toFixed(2) + 'deg)' : '');
    });
  }
  function demanderParallaxe() { if (!raf) raf = requestAnimationFrame(parallaxe); }

  if (!reduit) {
    cibles.forEach(function (el) { el.style.willChange = 'transform'; });
    window.addEventListener('scroll', demanderParallaxe, { passive: true });
    window.addEventListener('resize', demanderParallaxe);
    parallaxe();
  }

  /* ——— Menu burger ——— */
  var burger = document.getElementById('burger');
  var menu = document.getElementById('menu');
  var fermer = document.getElementById('menu-fermer');

  function ouvrirMenu() {
    menu.hidden = false;
    burger.setAttribute('aria-expanded', 'true');
    body.classList.add('menu-ouvert');
    majBarre();
    fermer.focus();
  }
  function fermerMenu(rendreFocus) {
    if (menu.hidden) return;
    menu.hidden = true;
    burger.setAttribute('aria-expanded', 'false');
    body.classList.remove('menu-ouvert');
    majBarre();
    if (rendreFocus) burger.focus();
  }
  burger.addEventListener('click', ouvrirMenu);
  fermer.addEventListener('click', function () { fermerMenu(true); });
  menu.addEventListener('click', function (e) {
    if (e.target.closest('a')) fermerMenu(false);
  });
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape') fermerMenu(true);
    // piège de focus dans le menu
    if (e.key === 'Tab' && !menu.hidden) {
      var f = menu.querySelectorAll('a[href], button');
      var premier = f[0], dernier = f[f.length - 1];
      if (e.shiftKey && document.activeElement === premier) { e.preventDefault(); dernier.focus(); }
      else if (!e.shiftKey && document.activeElement === dernier) { e.preventDefault(); premier.focus(); }
    }
  });
  window.addEventListener('resize', function () {
    if (window.innerWidth > 900) fermerMenu(false);
  });

  /* ——— Barre RSVP fixe (mobile) ———
     Visible tant qu'on n'est pas proche du formulaire, que la réponse n'est pas
     envoyée et que le menu est fermé (l'affichage lui-même est géré en CSS ≤ 700px). */
  var rsvp = document.getElementById('rsvp');
  var proche = false, envoye = false;
  function majBarre() {
    proche = rsvp.getBoundingClientRect().top < window.innerHeight * 0.85;
    body.classList.toggle('barre-visible', !proche && !envoye && menu.hidden);
  }
  window.addEventListener('scroll', majBarre, { passive: true });
  window.addEventListener('resize', majBarre);
  majBarre();

  /* ——— Formulaire RSVP ——— */
  var form = document.getElementById('rsvp-form');
  var merci = document.getElementById('merci');
  var champ = {
    name: document.getElementById('f-name'),
    email: document.getElementById('f-email'),
    notes: document.getElementById('f-notes'),
    msg: document.getElementById('f-msg'),
    piege: document.getElementById('f-website')
  };
  var radios = form.querySelectorAll('input[name="attending"]');
  var blocPresence = document.getElementById('bloc-presence');
  var compteurEl = document.getElementById('count');
  var erreur = document.getElementById('erreur');
  var envoyer = document.getElementById('envoyer');
  var count = 1;
  var STOCK = 'rsvp-celia-baptiste';

  function presence() {
    var r = form.querySelector('input[name="attending"]:checked');
    return r ? r.value === 'yes' : null;
  }
  function majPresence() {
    blocPresence.hidden = presence() !== true;
    erreur.hidden = true;
  }
  function majCount() { compteurEl.textContent = String(count); }
  Array.prototype.forEach.call(radios, function (r) { r.addEventListener('change', majPresence); });
  document.getElementById('inc').addEventListener('click', function () { count = Math.min(10, count + 1); majCount(); });
  document.getElementById('dec').addEventListener('click', function () { count = Math.max(1, count - 1); majCount(); });
  champ.name.addEventListener('input', function () { erreur.hidden = true; });

  function montrerErreur(msg) { erreur.textContent = msg; erreur.hidden = false; }

  function lire() { try { return JSON.parse(localStorage.getItem(STOCK) || 'null'); } catch (e) { return null; } }
  function ecrire(v) { try { localStorage.setItem(STOCK, JSON.stringify(v)); } catch (e) { /* mode privé */ } }

  function afficherMerci() {
    var oui = presence() === true;
    var prenom = champ.name.value.trim().split(/\s+/)[0];
    document.getElementById('merci-titre').textContent = 'Merci, ' + prenom;
    document.getElementById('merci-texte').textContent = oui
      ? (count > 1 ? 'Nous vous attendons à ' + count + ' le 4 septembre 2027.' : 'Nous vous attendons le 4 septembre 2027.') +
        ' Nous avons hâte de partager ce jour avec vous.'
      : 'Votre réponse est bien reçue. Vous nous manquerez, nous penserons à vous.';
    form.hidden = true;
    merci.hidden = false;
    envoye = true;
    majBarre();
    merci.setAttribute('tabindex', '-1');
    merci.focus({ preventScroll: true });
  }

  document.getElementById('modifier').addEventListener('click', function () {
    merci.hidden = true;
    form.hidden = false;
    envoye = false;
    majBarre();
    champ.name.focus();
  });

  // Pré-remplir si une réponse a déjà été envoyée depuis cet appareil
  (function restaurer() {
    var s = lire();
    if (!s || !s.data) return;
    champ.name.value = s.data.name || '';
    champ.email.value = s.data.email || '';
    champ.notes.value = s.data.notes || '';
    champ.msg.value = s.data.message || '';
    count = s.data.guests > 0 ? s.data.guests : 1;
    majCount();
    var r = form.querySelector('input[name="attending"][value="' + (s.data.attending ? 'yes' : 'no') + '"]');
    if (r) r.checked = true;
    majPresence();
  })();

  form.addEventListener('submit', function (e) {
    e.preventDefault();
    var nom = champ.name.value.trim();
    var email = champ.email.value.trim();
    var oui = presence();

    if (!nom.split(/\s+/)[0]) { montrerErreur('Merci d’indiquer votre prénom et votre nom.'); champ.name.focus(); return; }
    if (email && !champ.email.checkValidity()) { montrerErreur('Cette adresse e-mail ne semble pas valide.'); champ.email.focus(); return; }
    if (oui === null) { montrerErreur('Merci d’indiquer si vous serez présent·e.'); return; }

    var data = {
      name: nom,
      email: email,
      attending: oui,
      guests: oui ? count : 0,
      notes: oui ? champ.notes.value.trim() : '',
      message: champ.msg.value.trim(),
      website: champ.piege.value
    };
    var existant = lire();
    var modif = existant && existant.id && existant.token;

    envoyer.disabled = true;
    fetch(modif ? '/api/rsvp/' + encodeURIComponent(existant.id) : '/api/rsvp', {
      method: modif ? 'PUT' : 'POST',
      headers: Object.assign({ 'Content-Type': 'application/json' }, modif ? { 'X-Edit-Token': existant.token } : {}),
      body: JSON.stringify(data)
    }).then(function (res) {
      return res.json().catch(function () { return {}; }).then(function (j) { return { res: res, j: j }; });
    }).then(function (o) {
      if (!o.res.ok) {
        // réponse introuvable côté serveur : on repart sur une création
        if (modif && o.res.status === 404) { ecrire(null); form.requestSubmit(); return; }
        throw new Error(o.j.error || 'Une erreur est survenue. Merci de réessayer.');
      }
      var d = { name: data.name, email: data.email, attending: data.attending, guests: data.guests, notes: data.notes, message: data.message };
      ecrire({ id: o.j.id || existant.id, token: o.j.token || existant.token, data: d });
      afficherMerci();
    }).catch(function (err) {
      montrerErreur(err && err.message && err.message !== 'Failed to fetch'
        ? err.message
        : 'Impossible d’envoyer votre réponse pour le moment. Vérifiez votre connexion et réessayez.');
    }).then(function () { envoyer.disabled = false; });
  });
})();
