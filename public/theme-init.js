// Applies the colour theme before first paint (external file so CSP can stay 'self').
// The visitor's stored choice wins; otherwise the system setting decides (brand kit decision 0004).
// Always sets `light` or `dark` on <html>: mock.css and the brand kit tokens both key off it.
(function () {
  var stored = null;
  try {
    stored = localStorage.getItem('pyai.theme');
  } catch (e) {
    /* storage unavailable: follow the system setting */
  }
  var light =
    stored === 'light' ||
    (stored !== 'dark' &&
      !!(window.matchMedia && window.matchMedia('(prefers-color-scheme: light)').matches));
  var root = document.documentElement;
  root.classList.toggle('light', light);
  root.classList.toggle('dark', !light);
  root.style.colorScheme = light ? 'light' : 'dark';
})();
