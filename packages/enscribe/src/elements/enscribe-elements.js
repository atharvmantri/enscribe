// Enscribe's library for a document written in HTML, in one script line (notes/specs/ehtml-spelling.md, "Loading the
// library"). A page links dist/default.css in its head, and loads this file at the end of its body:
//
//   <script src="…/dist/enscribe-elements.js"></script>
//
// It loads the engine that stands beside it (enscribe.browser.global.js) and makes the page's Enscribe tags its
// elements, with no options. A page that gives options loads the engine itself and calls enscribe.defineElements({…}).
// The engine defines nothing by itself, because it also runs the live pages and the editor.
//
// A classic script, not a module: a browser loads no module from a file opened from disk, and the engine is a classic
// script too. The build copies this file into dist/ as it stands (build/copy-dist-files.mjs), so it imports nothing.
(function () {
  var self = document.currentScript;
  if (!self) {
    console.warn('Enscribe: load enscribe-elements.js with a plain <script src>, not as a module.');
    return;
  }
  var engine = document.createElement('script');
  engine.src = new URL('enscribe.browser.global.js', self.src).href;
  engine.onload = function () { window.enscribe.defineElements(); };
  engine.onerror = function () { console.warn('Enscribe: the library could not be loaded from ' + engine.src); };
  self.after(engine);
})();
