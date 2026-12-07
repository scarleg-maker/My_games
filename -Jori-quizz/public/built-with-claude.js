/* Mention « Built with Claude.AI » — fichier autonome, aucune dépendance.
   Usage : <script src="built-with-claude.js"></script> juste avant </body>
   Options (attributs data- sur la balise <script>) :
     data-text="Built with Claude.AI"   texte affiché
     data-size="1.36rem"                taille de police
     data-color="#fff"                  couleur
     data-position="right"              "right" (défaut) ou "left"
     data-band="34"                     hauteur de la bande réservée en haut de page, en px (0 = aucune)
*/
(function () {
  var s = document.currentScript || {};
  var d = (s.dataset) || {};
  var text = d.text || 'Built with Claude.AI';
  var band = d.band != null ? +d.band : 34;
  var side = d.position === 'left' ? 'left' : 'right';
  var css = '.made-with{position:absolute;top:6px;' + side + ':14px;z-index:5;font:500 ' + (d.size || '1.36rem') +
    '/1 system-ui,-apple-system,"Segoe UI",sans-serif;letter-spacing:.02em;color:' + (d.color || '#fff') +
    ';opacity:.95;pointer-events:none;user-select:none;white-space:nowrap}' +
    (band > 0 ? 'body{padding-top:' + band + 'px}' : '');
  var st = document.createElement('style'); st.textContent = css; document.head.appendChild(st);
  var el = document.createElement('div'); el.className = 'made-with'; el.textContent = text;
  document.body.appendChild(el);
})();
