// Guided tour (tour.json): "Take the tour" or ?tour=1 plays a scripted conversation by clicking
// the real controls, so the engine, the rail, the figure, the gauges, the lab, the comparison and
// the capacity map react exactly as they do for a visitor, and every reply in the conversation
// band is the assistant's real templated answer. Where a step has no control on screen (a number
// no tile offers), the same click action is committed through app.js (`act`). A what-if slider is
// moved stop by stop, with the input events a drag sends.
// No microphone, no Jev, and no voice unless the visitor opts in on the tour bar.
// Controls: Back / Pause / Next / Exit, and Space, →, ←, Esc while the tour runs. Back replays the
// script from the start without pauses up to the step before (the steps are deterministic).
// Under reduced motion the progress bar does not animate and scrolling jumps.
import script from './tour.json' with { type: 'json' };

const STEPS = script.steps;
const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const narrow = () => matchMedia('(max-width: 600px)').matches;
const esc = (s) =>
  String(s).replace(
    /[&<>"]/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c],
  );
/** One frame, then a little: enough for a render and a rail update. */
const settle = () => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 60)));

/**
 * @param {object} hooks
 * @param {(action: string) => void} hooks.act commit a click action (app.js onClick)
 * @param {(quiet: boolean) => void} hooks.quiet keep the voice silent for tour replies
 * @param {() => boolean} hooks.voice whether the demo has a voice at all
 * @param {() => object} hooks.values the decided values (for the data-sheet preview)
 */
export function createTour({ act, quiet, voice, values }) {
  const button = document.getElementById('tour-start');
  let bar = null;
  let sheet = null;
  let sheetUrl = null;
  let at = -1; // the step on screen; STEPS.length = the end card
  let run = 0; // bumped to cancel the step that is playing
  let paused = false;
  let hurry = false; // Next was pressed: finish the step on screen at once
  let voiceOptIn = false;
  let spots = [];
  let skipped = [];

  // ---------- timing ----------
  /**
   * Wait `ms`; false when the step was cancelled meanwhile. `hold`: the reading time, which
   * stops while paused and ends at once when Next was pressed. Waits between clicks always run.
   */
  async function sleep(ms, id, { hold = false, progress = null } = {}) {
    let left = ms;
    while (left > 0) {
      if (id !== run) return false;
      if (hurry) return true;
      const step = Math.min(100, left);
      await new Promise((r) => setTimeout(r, step));
      if (!hold || !paused) {
        left -= step;
        progress?.(1 - left / ms);
      }
    }
    return id === run;
  }
  /** The first element a selector (or list of them) finds, waiting up to `ms` for it. */
  async function find(sel, ms, id) {
    const list = Array.isArray(sel) ? sel : [sel];
    const end = performance.now() + ms;
    for (;;) {
      for (const s of list) {
        const el = document.querySelector(s);
        if (el && !el.closest('[hidden], [inert]')) return el;
      }
      if (performance.now() > end || id !== run) return null;
      await new Promise((r) => setTimeout(r, 80));
    }
  }
  const press = (el) =>
    typeof el.click === 'function'
      ? el.click()
      : el.dispatchEvent(
          new MouseEvent('click', { bubbles: true, cancelable: true, view: window }),
        );

  // ---------- ops ----------
  /**
   * Scroll `el` into view. `below`: a sticky part (a selector) its scroll box keeps on top, such as
   * the comparison's column heads; the box then scrolls vertically only, so a wide table keeps its
   * columns where they are.
   */
  function reveal(el, { block = 'center', below = null, fast = false } = {}) {
    const behavior = reduced() || fast ? 'auto' : 'smooth';
    const head = below && document.querySelector(below);
    let box = head ? el.parentElement : null;
    while (box && !(/(auto|scroll)/.test(getComputedStyle(box).overflowY) && box.contains(head)))
      box = box.parentElement;
    if (!box) return el.scrollIntoView({ block, inline: 'nearest', behavior });
    const top =
      el.getBoundingClientRect().top -
      box.getBoundingClientRect().top +
      box.scrollTop -
      head.getBoundingClientRect().height -
      8;
    box.scrollTo({ top, behavior });
  }

  /** One op of a step: its control on screen if there is one, else the click action. */
  async function perform(op, fast, id) {
    const wait = fast ? 600 : 1500;
    // `read`: reading time inside a step (stops while paused, ends at once on Next).
    if (op.wait != null) return fast ? settle() : sleep(op.wait, id, { hold: Boolean(op.read) });
    if (op.undo) {
      for (let i = 0; i < op.undo; i++) {
        const undo = document.getElementById('undo');
        if (!undo || undo.disabled) break;
        press(undo);
        if (!(fast ? await settle().then(() => true) : await sleep(op.every ?? 800, id))) return;
      }
      return;
    }
    if (op.sheet) return fast ? undefined : showSheet();
    if (op.close === 'sheet') return closeSheet();
    if (op.scroll) {
      const el = await find(op.scroll, wait, id);
      if (el) reveal(el, { block: op.block, below: op.below, fast });
      else if (!op.optional) skipped.push(op.scroll);
      return;
    }
    // A slider (a what-if): one stop at a time to `to` (a stop index, "min" or "max"), each with
    // the input event a drag sends. The panel re-renders on every move, so it is found again.
    if (op.slide) {
      let el = await find(op.slide, wait, id);
      if (!el) {
        if (!op.optional) skipped.push(op.slide);
        return;
      }
      const to = op.to === 'max' ? Number(el.max) : op.to === 'min' ? Number(el.min) : op.to;
      for (let v = Number(el.value); v !== to && el; el = document.querySelector(op.slide)) {
        v += Math.sign(to - v);
        el.value = String(v);
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
        if (!(fast ? await settle().then(() => true) : await sleep(op.every ?? 900, id))) return;
      }
      return;
    }
    let el = null;
    if (op.bay) el = await find(`#bench .bench-bay[data-slot="${op.bay}"]`, wait, id);
    else if (op.click) el = await find(op.click, wait, id);
    else if (op.action) el = await find(`[data-action="${CSS.escape(op.action)}"]`, wait, id);
    if (id !== run) return;
    if (el) {
      if (!fast && !el.closest('#compare')) el.scrollIntoView?.({ block: 'nearest' });
      press(el);
    } else if (op.action) act(op.action);
    else if (!op.optional) skipped.push(op.click ?? op.bay);
    await settle();
  }

  // ---------- steps ----------
  async function play(index, { fast = false } = {}) {
    const id = ++run;
    unspot();
    at = index;
    if (index >= STEPS.length) return showEnd();
    const step = STEPS[index];
    skipped = [];
    if (!fast) caption(step, index);
    for (const op of step.do ?? []) {
      await perform(op, fast || hurry, id);
      if (id !== run) return;
    }
    if (fast) return;
    if (skipped.length)
      note('Part of this step is not available in this build, so it was skipped.');
    spot(step.spot);
    const fill = bar.querySelector('.tour-fill');
    const done = await sleep((step.hold ?? 8) * 1000, id, {
      hold: true,
      progress: (f) => {
        fill.style.setProperty('--tour-p', f.toFixed(3));
        // A late render (live prices, a reply) can replace the ringed part: ring the new one.
        if (spots.length && !spots[0].isConnected) spot(step.spot, { scroll: false });
      },
    });
    hurry = false;
    if (done) play(index + 1);
  }

  /** Back (or a jump): replay from the start without pauses, then play `index` as usual. */
  async function jump(index) {
    const id = ++run;
    hurry = false;
    index = Math.max(0, Math.min(index, STEPS.length));
    closeSheet();
    unspot();
    tidy();
    showBusy(index);
    for (let i = 0; i < index; i++) {
      await play(i, { fast: true });
      if (run !== id + i + 1) return; // a newer jump took over
    }
    play(index);
  }

  /** Close what a step may have left open (lab, comparison, map, overview, a source), before a replay. */
  function tidy() {
    document.querySelector('.src-pop:not([hidden]) .src-x')?.click();
    document.querySelector('#lab:not([hidden]) .lab-x')?.click();
    document
      .querySelector('#compare:not([hidden]) button[aria-label^="Close comparison"]')
      ?.click();
    const map = document.getElementById('capmap-toggle');
    if (map?.getAttribute('aria-expanded') === 'true') map.click();
    document.querySelector('#rail [data-ov="back"]')?.click();
  }

  // ---------- the bar ----------
  function build() {
    bar = document.createElement('section');
    bar.className = 'tour';
    bar.setAttribute('aria-label', 'Guided tour');
    bar.tabIndex = -1;
    bar.innerHTML =
      `<div class="tour-top"><span class="tour-n"></span>` +
      `<span class="tour-paused" hidden>Paused</span></div>` +
      `<div class="tour-live" aria-live="polite" aria-atomic="true">` +
      `<h2 class="tour-t"></h2><p class="tour-say" hidden></p><p class="tour-c"></p>` +
      `<div class="tour-notice"><button type="button" class="tour-nh" data-t="notice" aria-expanded="true">Notice</button><ul></ul></div>` +
      `<p class="tour-note" hidden></p></div>` +
      `<div class="tour-track" aria-hidden="true"><div class="tour-fill"></div></div>` +
      `<div class="tour-ctl">` +
      `<button type="button" data-t="back" aria-keyshortcuts="ArrowLeft">‹ Back</button>` +
      `<button type="button" data-t="pause" aria-keyshortcuts="Space" aria-pressed="false">Pause</button>` +
      `<button type="button" class="tour-bar-next" data-t="next" aria-keyshortcuts="ArrowRight">Next ›</button>` +
      `<label class="tour-voice" hidden><input type="checkbox" data-t="voice" /> Read <span class="tour-long">replies </span>aloud <span class="tour-small">(paid<span class="tour-long"> voice</span>)</span></label>` +
      `<button type="button" data-t="exit" aria-keyshortcuts="Escape" aria-label="Exit tour">Exit<span class="tour-long"> tour</span></button>` +
      `</div>`;
    bar.addEventListener('click', (e) => {
      const b = e.target.closest('button[data-t]');
      if (!b) return;
      ({ back, pause: togglePause, next, exit, restart: () => jump(0), notice: toggleNotice })[
        b.dataset.t
      ]?.();
    });
    bar.querySelector('[data-t="voice"]').addEventListener('change', (e) => {
      voiceOptIn = e.target.checked;
      quiet(!voiceOptIn);
    });
    document.body.append(bar);
    syncHeight();
  }
  const syncHeight = () =>
    bar &&
    document.documentElement.style.setProperty('--tour-h', `${Math.ceil(bar.offsetHeight)}px`);
  const ro = new ResizeObserver(syncHeight);
  // The comparison takes the whole screen above the dock and its column heads are at the top:
  // while it is open the bar sits low, just above the dock.
  function place() {
    if (!bar) return;
    const low = document.getElementById('compare')?.hidden === false;
    bar.classList.toggle('is-low', low);
    const dock = document.querySelector('.dock')?.getBoundingClientRect().height ?? 0;
    document.documentElement.style.setProperty('--tour-dock', `${Math.ceil(dock)}px`);
  }
  const mo = new MutationObserver(place);

  function caption(step, index) {
    bar.querySelector('.tour-n').textContent = `Step ${index + 1} of ${STEPS.length}`;
    bar.querySelector('.tour-t').textContent = step.title;
    const say = bar.querySelector('.tour-say');
    say.hidden = !step.say;
    say.innerHTML = step.say
      ? `<span class="tour-sl">In a live demo, say:</span> “${esc(step.say)}” <span class="tour-small">The tour taps the same choice.</span>`
      : '';
    bar.querySelector('.tour-c').textContent = step.caption ?? '';
    const notice = bar.querySelector('.tour-notice');
    notice.hidden = !step.notice?.length;
    notice.querySelector('ul').innerHTML = (step.notice ?? [])
      .map((n) => `<li>${esc(n)}</li>`)
      .join('');
    // On a phone the bar shares the screen with the page: the notes start folded.
    toggleNotice(!narrow());
    note('');
    bar.querySelector('.tour-fill').style.setProperty('--tour-p', '0');
    bar.querySelector('[data-t="back"]').disabled = index === 0;
    // After the end card this button is the Restart one: find it by its place, not its action.
    const next = bar.querySelector('.tour-bar-next');
    next.textContent = 'Next ›';
    next.dataset.t = 'next';
    bar.classList.remove('is-end');
  }
  function note(text) {
    const n = bar.querySelector('.tour-note');
    n.textContent = text;
    n.hidden = !text;
  }
  /** Fold or unfold the notes (`open`; no argument flips them). */
  function toggleNotice(open) {
    const b = bar.querySelector('.tour-nh');
    b.setAttribute('aria-expanded', String(open ?? b.getAttribute('aria-expanded') !== 'true'));
  }
  function showBusy(index) {
    bar.querySelector('.tour-t').textContent = `Going to step ${index + 1}…`;
    bar.querySelector('.tour-say').hidden = true;
    bar.querySelector('.tour-c').textContent = 'Replaying the earlier steps without pauses.';
    bar.querySelector('.tour-notice').hidden = true;
  }
  function showEnd() {
    unspot();
    at = STEPS.length;
    bar.classList.add('is-end');
    bar.querySelector('.tour-n').textContent = 'The end';
    bar.querySelector('.tour-t').textContent = script.end.title;
    bar.querySelector('.tour-say').hidden = true;
    bar.querySelector('.tour-c').textContent = script.end.caption;
    bar.querySelector('.tour-notice').hidden = true;
    note('');
    bar.querySelector('.tour-fill').style.setProperty('--tour-p', '1');
    const next = bar.querySelector('.tour-bar-next');
    next.textContent = 'Restart';
    next.dataset.t = 'restart';
    bar.querySelector('[data-t="back"]').disabled = false;
  }

  // ---------- spotlight ----------
  function spot(selectors, { scroll = true } = {}) {
    unspot();
    for (const s of selectors ?? []) {
      const el = document.querySelector(s);
      if (el && !el.hidden) {
        el.classList.add('tour-spot');
        spots.push(el);
        // On a phone the page scrolls: bring the part into view (a no-op when it already is),
        // clear of the bar above and of the reply and dock that stick to the bottom.
        const foot = document.querySelector('.dock')?.parentElement;
        const sticky = foot && getComputedStyle(foot).position === 'sticky';
        document.documentElement.style.setProperty(
          '--tour-foot',
          `${sticky ? Math.ceil(foot.getBoundingClientRect().height) : 0}px`,
        );
        if (scroll)
          el.scrollIntoView({ block: 'nearest', behavior: reduced() ? 'auto' : 'smooth' });
        break;
      }
    }
  }
  function unspot() {
    for (const el of spots) el.classList.remove('tour-spot');
    spots = [];
  }

  // ---------- data sheet preview ----------
  // The exported sheet itself (datasheet.js), shown in the page instead of a print window, so the
  // tour keeps going; "Open printable sheet" is the real export (a click, so the window may open).
  async function showSheet() {
    closeSheet();
    const id = run;
    const [{ datasheetSvg, exportBuild }, { makeContext }] = await Promise.all([
      import('./datasheet.js'),
      import('./domain.js'),
    ]);
    const v = Object.fromEntries(
      Object.entries(values() ?? {}).filter(([, x]) => x != null && x !== ''),
    );
    const c = makeContext(v);
    if (!c.model || !c.hw) {
      note('No build with a model and a machine on screen, so there is no data sheet to show.');
      return;
    }
    const css = await fetch('bench/bench.css').then(
      (r) => (r.ok ? r.text() : ''),
      () => '',
    );
    if (id !== run || !bar) return;
    // As an image, so the sheet's own light-paper styles stay inside it and off the page.
    const svg = datasheetSvg(c, { size: 'a4', benchCss: css });
    sheetUrl = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
    const name = [c.model?.name, c.hw?.label].filter(Boolean).join(' on ');
    sheet = document.createElement('div');
    sheet.className = 'tour-sheet';
    sheet.setAttribute('role', 'region');
    sheet.setAttribute('aria-label', 'Data sheet preview');
    sheet.innerHTML =
      `<div class="tour-sheet-page"><img src="${sheetUrl}" alt="${esc(`Data sheet, one A4 page${name ? `: ${name}` : ''}`)}" /></div>` +
      `<div class="tour-sheet-acts"><button type="button" data-s="open">Open printable sheet</button>` +
      `<button type="button" data-s="close">Close preview</button></div>`;
    sheet.addEventListener('click', (e) => {
      const b = e.target.closest('button[data-s]');
      if (b?.dataset.s === 'open')
        exportBuild(v, { format: 'print' }).catch((error) =>
          note(`Could not open the data sheet: ${error.message}`),
        );
      if (b?.dataset.s === 'close') closeSheet();
    });
    document.body.append(sheet);
  }
  function closeSheet() {
    sheet?.remove();
    sheet = null;
    if (sheetUrl) URL.revokeObjectURL(sheetUrl);
    sheetUrl = null;
  }

  // ---------- controls ----------
  /** Next: the step on screen finishes its clicks at once, then the next one plays. */
  function next() {
    if (at >= STEPS.length) return jump(0);
    hurry = true;
  }
  function back() {
    jump(at - 1);
  }
  function togglePause() {
    paused = !paused;
    const b = bar.querySelector('[data-t="pause"]');
    b.textContent = paused ? 'Play' : 'Pause';
    b.setAttribute('aria-pressed', String(paused));
    bar.querySelector('.tour-paused').hidden = !paused;
    bar.classList.toggle('is-paused', paused);
  }

  // Window, capture phase: the tour's keys win over the page's (history arrows, push to talk,
  // closing the comparison) while it runs. Typing fields and the tour's own buttons keep theirs.
  function onKey(e) {
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    const t = e.target;
    if (t instanceof Element && t.closest('input, textarea, select, [contenteditable="true"]'))
      return;
    const own = t instanceof Element && t.closest('.tour button, .tour-sheet button');
    const handled = {
      ' ': () => !own && togglePause(),
      ArrowRight: next,
      ArrowLeft: () => at > 0 && back(),
      Escape: exit,
    }[e.key];
    if (!handled || (e.key === ' ' && own)) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    if (!e.repeat) handled();
  }
  // The keyup of Space must not reach push to talk either.
  const onKeyUp = (e) => {
    if (
      e.key === ' ' &&
      bar &&
      !(e.target instanceof Element && e.target.closest('input, textarea, .tour button'))
    )
      e.stopImmediatePropagation();
  };

  function start() {
    if (bar) return jump(0);
    paused = false;
    quiet(!voiceOptIn);
    build();
    ro.observe(bar);
    const cmp = document.getElementById('compare');
    if (cmp) mo.observe(cmp, { attributes: true, attributeFilter: ['hidden'] });
    place();
    bar.querySelector('.tour-voice').hidden = !voice();
    document.documentElement.classList.add('touring');
    addEventListener('keydown', onKey, true);
    addEventListener('keyup', onKeyUp, true);
    button?.setAttribute('aria-expanded', 'true');
    bar.focus({ preventScroll: true });
    play(0);
  }
  function exit() {
    if (!bar) return;
    run += 1;
    unspot();
    closeSheet();
    ro.disconnect();
    mo.disconnect();
    bar.remove();
    bar = null;
    at = -1;
    quiet(false);
    document.documentElement.classList.remove('touring');
    document.documentElement.style.removeProperty('--tour-h');
    document.documentElement.style.removeProperty('--tour-dock');
    document.documentElement.style.removeProperty('--tour-foot');
    removeEventListener('keydown', onKey, true);
    removeEventListener('keyup', onKeyUp, true);
    button?.setAttribute('aria-expanded', 'false');
    button?.focus({ preventScroll: true });
  }

  button?.addEventListener('click', start);
  if (new URLSearchParams(location.search).get('tour') === '1') start();
  return { start, exit };
}
