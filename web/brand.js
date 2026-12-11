// The product's shown name, in one place (the server's copy is server/brand.mjs). Loaded before every other script.
// <title data-brand-title=" · suffix"> and any element with data-brand get the name filled in.
(function () {
  const Brand = Object.freeze({ name: 'Pulse' });
  globalThis.Brand = Brand;
  if (typeof document === 'undefined') return;
  const t = document.querySelector('title[data-brand-title]');
  if (t) document.title = Brand.name + t.getAttribute('data-brand-title');
  const fill = () => { for (const el of document.querySelectorAll('[data-brand]')) el.textContent = Brand.name; };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', fill); else fill();
})();
