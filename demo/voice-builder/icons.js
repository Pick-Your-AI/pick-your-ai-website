// Line icons for the whole demo (24×24 grid, round caps and joins, currentColor): the option
// rail's glyphs and toolbars and the dock's icon buttons draw from this one table. Icon-only
// buttons carry an aria-label and a `data-tip`, shown as a small tooltip on hover and keyboard
// focus (installTips).

export const ICONS = {
  // ----- things (drawn inside the rail's glyphs) -----
  model:
    '<rect x="5" y="2" width="14" height="20" rx="3"/><rect x="8" y="5" width="8" height="6" rx="1.5"/><path d="M8 18v2M11 18v2M14 18v2M17 18v2"/>',
  gpu: '<rect x="1.5" y="6" width="21" height="11" rx="3"/><circle cx="8" cy="11.5" r="3"/><circle cx="16" cy="11.5" r="3"/><path d="M7 17v2h8v-2"/>',
  cpu: '<rect x="6" y="6" width="12" height="12" rx="2"/><path d="M9 3v3M12 3v3M15 3v3M9 18v3M12 18v3M15 18v3M3 9h3M3 12h3M3 15h3M18 9h3M18 12h3M18 15h3"/>',
  ram: '<rect x="2" y="7" width="20" height="9" rx="2"/><path d="M5 10h3v3H5zM10.5 10h3v3h-3zM16 10h3v3h-3zM5 16v2M9 16v2M15 16v2M19 16v2"/>',
  server:
    '<rect x="6" y="2" width="12" height="20" rx="3"/><path d="M9 7h6M9 11h6"/><circle cx="10" cy="17" r="1"/>',
  rack: '<rect x="3" y="2" width="18" height="20" rx="2"/><path d="M3 7.5h18M3 12h18M3 16.5h18"/>',
  cloud: '<path d="M7 19h10a4.5 4.5 0 0 0 .5-9a6 6 0 0 0-11.3-1A5 5 0 0 0 7 19z"/>',
  shield: '<path d="M12 2l8 3v6c0 5-3.5 9-8 11c-4.5-2-8-6-8-11V5z"/>',
  code: '<path d="M8 7l-5 5l5 5M16 7l5 5l-5 5M14 4l-4 16"/>',
  ctx: '<rect x="4" y="2" width="16" height="20" rx="2"/><path d="M8 7h8M8 11h8M8 15h5"/>',
  engine:
    '<rect x="2" y="8" width="20" height="12" rx="4"/><rect x="8" y="4" width="8" height="4" rx="1"/><circle cx="7" cy="14" r="1.5"/>',
  chat: '<path d="M4 4h16v12H9l-5 4z"/>',
  sheet: '<path d="M6 2h8l5 5v15H6z"/><path d="M14 2v5h5M9 12h7M9 15.5h7M9 19h4"/>',
  // what an everyday user wants help with, and what they use
  mail: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3.5 6.5l8.5 6.5 8.5-6.5"/>',
  photo:
    '<rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="9" cy="9.5" r="1.8"/><path d="M3.5 17.5l5-5 4 4 3-3 5 5"/>',
  book: '<path d="M12 6.5C10 5 7 4.5 3.5 5v13c3.5-.5 6.5 0 8.5 1.5c2-1.5 5-2 8.5-1.5V5C17 4.5 14 5 12 6.5zM12 6.5v13"/>',
  lock: '<rect x="5" y="10.5" width="14" height="10" rx="2"/><path d="M8 10.5V7.5a4 4 0 0 1 8 0v3M12 14.5v2.5"/>',
  phone: '<rect x="7" y="2.5" width="10" height="19" rx="2.5"/><path d="M10.5 18.5h3"/>',
  laptop: '<rect x="5" y="5" width="14" height="10" rx="1.5"/><path d="M2.5 18.5h19l-2-3.5h-15z"/>',
  help: '<circle cx="12" cy="12" r="9.5"/><path d="M9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.7.3-1 .9-1 1.7v.5M12 17.2v.3"/>',
  // ----- actions -----
  pick: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
  swap: '<path d="M4 8h14l-4-4M20 16H6l4 4"/>',
  overview:
    '<circle cx="5.5" cy="6" r="1.5"/><circle cx="5.5" cy="12" r="1.5"/><circle cx="5.5" cy="18" r="1.5"/><path d="M10 6h10M10 12h10M10 18h10"/>',
  remove: '<path d="M4 7h16M10 7V4h4v3M6.5 7l1 13h9l1-13M10 11v5M14 11v5"/>',
  close: '<path d="M6 6l12 12M18 6L6 18"/>',
  back: '<path d="M10 6l-6 6 6 6M4 12h16"/>',
  reset: '<path d="M4 12a8 8 0 1 0 2.4-5.7M4 4v4.5h4.5"/>',
  map: '<rect x="3" y="3" width="18" height="18" rx="2.5"/><path d="M3 9h18M3 15h18M9 3v18M15 3v18"/>',
  undo: '<path d="M9 13.5L4.5 9 9 4.5"/><path d="M4.5 9H15a5 5 0 0 1 0 10h-3.5"/>',
  redo: '<path d="M15 13.5L19.5 9 15 4.5"/><path d="M19.5 9H9a5 5 0 0 0 0 10h3.5"/>',
  simpler: '<path d="M4 6h16M4 11h11M4 16h7M15 18.5h6"/>',
  more: '<path d="M4 6h16M4 11h11M4 16h7M15 18.5h6M18 15.5v6"/>',
  flag: '<path d="M5.5 21V3.5M5.5 4h12l-2.5 4.5 2.5 4.5h-12"/>',
  'controls-hide': '<path d="M6 9.5l6 6 6-6"/>',
  'controls-show': '<path d="M6 14.5l6-6 6 6"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4"/>',
  moon: '<path d="M19.5 14.5A8 8 0 0 1 9.5 4.5a8 8 0 1 0 10 10z"/>',
  'voice-on':
    '<path d="M3.5 9.5h3.5l5-4v13l-5-4H3.5z"/><path d="M15.5 9a4.5 4.5 0 0 1 0 6M18.5 6.5a8 8 0 0 1 0 11"/>',
  'voice-off': '<path d="M3.5 9.5h3.5l5-4v13l-5-4H3.5z"/><path d="M16 9.5l5 5M21 9.5l-5 5"/>',
  mic: '<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21M9 21h6"/>',
  'mic-off':
    '<path d="M15 10V6a3 3 0 0 0-5.8-1.1M9 9v2a3 3 0 0 0 4.6 2.5M5.5 11a6.5 6.5 0 0 0 10.6 5M18.5 11a6.4 6.4 0 0 1-.6 2.7M12 17.5V21M9 21h6M3.5 3.5l17 17"/>',
  ptt: '<rect x="2.5" y="7" width="19" height="10" rx="2.5"/><path d="M7 11v2.5h10V11"/>',
  send: '<path d="M4.5 12h14M13 6.5l5.5 5.5-5.5 5.5"/>',
  diagnostics: '<path d="M3 12h4l2.5-6.5 5 13L17 12h4"/>',
};

/** A standalone icon, `size` CSS px square. Strokes stay 1.5 px at any size. */
export function iconSvg(name, size = 18) {
  return (
    `<svg class="ic" width="${size}" height="${size}" viewBox="0 0 24 24" aria-hidden="true" focusable="false" ` +
    `fill="none" stroke="currentColor" stroke-width="${+((1.5 * 24) / size).toFixed(2)}" ` +
    `stroke-linecap="round" stroke-linejoin="round">${ICONS[name] ?? ''}</svg>`
  );
}

/** Put (or swap) an element's icon: its first `svg.ic`, drawn from `data-icon` or `name`. */
export function setIcon(el, name = el.dataset.icon, size = Number(el.dataset.iconSize) || 18) {
  el.dataset.icon = name;
  const old = el.querySelector(':scope > svg.ic');
  if (old) old.outerHTML = iconSvg(name, size);
  else el.insertAdjacentHTML('afterbegin', iconSvg(name, size));
}

/** Draw every `[data-icon]` element's icon under `root`. */
export function paintIcons(root = document) {
  for (const el of root.querySelectorAll('[data-icon]')) setIcon(el);
}

/**
 * One tooltip for every `[data-tip]` control: shown on mouse hover and keyboard focus, hidden on
 * leave, blur or Escape; the pointer can move onto it (WCAG 1.4.13). Visual only: the control's
 * aria-label already names it.
 */
export function installTips(doc = document) {
  const tip = doc.createElement('div');
  tip.className = 'ic-tip';
  tip.setAttribute('aria-hidden', 'true');
  tip.hidden = true;
  doc.body.append(tip);
  let owner = null;
  let timer = 0;

  function place() {
    if (!owner?.isConnected) return hide();
    tip.textContent = owner.dataset.tip;
    const r = owner.getBoundingClientRect();
    const w = tip.offsetWidth;
    const h = tip.offsetHeight;
    const left = Math.max(6, Math.min(r.left + r.width / 2 - w / 2, innerWidth - w - 6));
    const top = r.top - h - 6 >= 6 ? r.top - h - 6 : r.bottom + 6;
    tip.style.left = `${Math.round(left)}px`;
    tip.style.top = `${Math.round(top)}px`;
  }
  function show(el) {
    clearTimeout(timer);
    if (!el.dataset.tip) return;
    owner = el;
    tip.hidden = false;
    place();
  }
  function hide() {
    clearTimeout(timer);
    owner = null;
    tip.hidden = true;
  }
  const hideSoon = () => {
    clearTimeout(timer);
    timer = setTimeout(hide, 120);
  };

  // A clicked or tapped button keeps its tip away until the pointer leaves it: the tip is for
  // finding a button, and over the talk button or the typing field it only gets in the way.
  let quiet = null;
  doc.addEventListener('pointerover', (e) => {
    if (e.pointerType !== 'mouse') return;
    if (tip.contains(e.target)) return clearTimeout(timer);
    const el = e.target.closest?.('[data-tip]');
    if (quiet && el !== quiet) quiet = null;
    if (el && el !== quiet) show(el);
    else if (owner) hideSoon();
  });
  doc.addEventListener('pointerout', (e) => {
    if (!e.relatedTarget && owner) hide(); // left the window
  });
  // Focus shows a tip only while the keyboard is in use: focus a script moves after a tap (or
  // before any key) would otherwise leave a tip over the typing field on a phone (QA 42).
  let keyboard = false;
  doc.addEventListener('pointerdown', (e) => {
    keyboard = false;
    if (!owner) return;
    quiet = owner.contains(e.target) ? owner : null;
    hide();
  });
  doc.addEventListener('focusin', (e) => {
    const el = e.target.closest?.('[data-tip]');
    if (el && keyboard && e.target.matches(':focus-visible')) show(el);
  });
  doc.addEventListener('focusout', (e) => {
    if (owner && owner.contains(e.target)) hide();
  });
  doc.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && owner) return hide();
    if (!e.metaKey && !e.ctrlKey && !e.altKey) keyboard = true;
  });
  // A toggle's tip follows its new state when it was pressed from the keyboard (focus keeps it).
  doc.addEventListener('click', (e) => owner && e.detail === 0 && requestAnimationFrame(place));
  addEventListener('scroll', () => owner && place(), { capture: true, passive: true });
}
