import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  Link,
  NavLink,
  Outlet,
  ScrollRestoration,
  useLocation,
  useNavigationType,
  type Location,
} from 'react-router';
import { CONTRACT_PROVENANCE, kindsInTier } from '../contracts';
import { buildVersion, shortSha } from '../lib/version';
import { useData } from '../app/data-context';
import { useBuilder } from '../app/builder-context';
import { applyRouteMeta } from '../app/route-meta';
import { LAYERS } from '../lib/layers';
import { Icon, IconSprite } from './icon';
import { ToastProvider } from './feedback';
import { CrmRecognition } from './crm';

const NAV = [
  { to: '/', label: 'Discover', end: true },
  { to: '/builder', label: 'Builder' },
  { to: '/catalog', label: 'Catalog' },
  { to: '/compare', label: 'Compare' },
  { to: '/builds', label: 'My Builds' },
  { to: '/methodology', label: 'Methodology' },
  { to: '/about', label: 'About' },
];

const SITE_REPO = 'https://github.com/Pick-Your-AI/pick-your-ai-website';
const RESEARCH_REPO = 'https://github.com/Pick-Your-AI/pick-your-ai-research';
const LEADERBOARD_URL = 'https://leaderboard.pickyour.ai';

export function Brand({ className = 'brand' }: { className?: string }) {
  return (
    <Link to="/" className={className}>
      <img className="brand-logo" src="/brand/mark.svg" alt="" width={34} height={34} />
      <span className="brand-name">
        Pick Your <span>AI</span>
      </span>
    </Link>
  );
}

/** "INTERACTIVE DESIGN PREVIEW" strip: the site's standing synthetic-data disclosure. */
export function DemoBanner() {
  const { mode } = useData();
  return (
    <div className="demo-banner" role="note" aria-label="Demo mode">
      <strong>INTERACTIVE DESIGN PREVIEW</strong>{' '}
      <span>
        · Components, costs and compatibility checks use synthetic illustrative demo data, not
        verified vendor information.
        {mode === 'http' ? ' This deployment reads a configured API.' : ''}{' '}
        <Link to="/methodology#data" className="underline underline-offset-2">
          Why?
        </Link>
      </span>
    </div>
  );
}

function ThemeToggle() {
  const [light, setLight] = useState(
    () => typeof document !== 'undefined' && document.documentElement.classList.contains('light'),
  );
  // Only a click stores a choice; until then the system setting applies (brand kit decision 0004).
  const chosen = useRef(false);
  useEffect(() => {
    const root = document.documentElement;
    root.classList.toggle('light', light);
    root.classList.toggle('dark', !light);
    root.style.colorScheme = light ? 'light' : 'dark';
    if (!chosen.current) return;
    try {
      localStorage.setItem('pyai.theme', light ? 'light' : 'dark');
    } catch {
      /* storage unavailable: theme is session-only */
    }
  }, [light]);
  return (
    <button
      aria-label={light ? 'Switch to dark theme' : 'Switch to light theme'}
      className="icon-button"
      type="button"
      title="Toggle light and dark theme"
      onClick={() => {
        chosen.current = true;
        setLight((v) => !v);
      }}
    >
      <Icon name={light ? 'moon' : 'sun'} />
    </button>
  );
}

function Header() {
  const location = useLocation();
  const navigationType = useNavigationType();
  const [openOn, setOpenOn] = useState<Location | null>(null);
  const menuOpen = openOn !== null;
  const navRef = useRef<HTMLElement>(null);
  const menuButtonRef = useRef<HTMLButtonElement>(null);
  const focusOnClose = useRef<'toggle' | 'heading' | null>(null);
  const { draft } = useBuilder();

  // Filters replace the query in place. A link to the current URL also replaces the
  // history entry, but leaves the query unchanged. Back and Forward always close the menu.
  if (openOn && openOn !== location) {
    const filterChange =
      navigationType === 'REPLACE' &&
      openOn.pathname === location.pathname &&
      openOn.search !== location.search;
    setOpenOn(filterChange ? location : null);
  }

  useLayoutEffect(() => {
    if (menuOpen) return;
    const target = focusOnClose.current;
    focusOnClose.current = null;
    // On Escape, wait for the button's label and expanded state to reflect the closed menu.
    if (target === 'toggle') {
      menuButtonRef.current?.focus();
      return;
    }
    // WebKit can leave focus on the body when a link is tapped. Wait for the new heading
    // here because a same-path link can clear filters and replace the old heading.
    const nav = navRef.current;
    if (nav?.offsetParent || (target !== 'heading' && !nav?.contains(document.activeElement)))
      return;
    const heading = document.querySelector<HTMLElement>('main h1');
    heading?.setAttribute('tabindex', '-1');
    heading?.focus({ preventScroll: true });
  }, [menuOpen]);

  useEffect(() => {
    if (!menuOpen) return;
    const onKey = (event: KeyboardEvent) => {
      // A dialog opened over the menu handles Escape first.
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      focusOnClose.current = 'toggle';
      setOpenOn(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [menuOpen]);

  const selectedKinds = new Set(
    (draft?.build.selections ?? []).filter((s) => s.enabled).map((s) => s.kind),
  );
  // A layer is a tier; it counts as filled when any of its kinds has an enabled selection.
  const filledLayers = LAYERS.filter((layer) =>
    kindsInTier(layer.tier).some((k) => selectedKinds.has(k.kind)),
  ).length;

  const linkClass = ({ isActive }: { isActive: boolean }) =>
    isActive ? 'nav-link active' : 'nav-link';

  const onMenuLink = (event: React.MouseEvent<HTMLAnchorElement>) => {
    if (event.defaultPrevented || event.button !== 0) return;
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    // RouteFocus handles navigation to another path.
    if (menuOpen && event.currentTarget.pathname === location.pathname) {
      focusOnClose.current = 'heading';
    }
  };

  return (
    <header className="site-header no-print">
      <div className="container header-inner">
        <Brand />
        <nav
          ref={navRef}
          id="mainNav"
          aria-label="Main navigation"
          className={menuOpen ? 'main-nav open' : 'main-nav'}
        >
          {NAV.map((n) => (
            <NavLink key={n.to} to={n.to} end={n.end} className={linkClass} onClick={onMenuLink}>
              {n.label}
            </NavLink>
          ))}
          <a href={LEADERBOARD_URL} className="nav-link">
            Leaderboard
          </a>
        </nav>
        <div className="header-actions">
          <ThemeToggle />
          <Link className="header-build" to="/builder">
            <Icon name="layers" />
            Your stack
            {/*
              The count is exposed with aria-label rather than an inner `.sr-only` span: an
              absolutely-positioned visually-hidden span at the end of this right-aligned counter is
              laid out past the viewport edge and extended the document's scroll width, so the page
              scrolled sideways on a phone.
            */}
            <span
              className="tiny-counter"
              aria-label={`${filledLayers} of ${LAYERS.length} layers selected`}
            >
              {filledLayers}
            </span>
          </Link>
          <button
            ref={menuButtonRef}
            aria-expanded={menuOpen}
            aria-controls="mainNav"
            aria-label={menuOpen ? 'Close navigation' : 'Open navigation'}
            className="icon-button hamburger"
            type="button"
            title="Toggle menu"
            onClick={() => setOpenOn(menuOpen ? null : location)}
          >
            <Icon name={menuOpen ? 'x' : 'menu'} />
          </button>
        </div>
      </div>
    </header>
  );
}

function Footer() {
  return (
    <footer className="no-print">
      <div className="container">
        <div className="footer-grid">
          <div className="footer-brand">
            <Brand />
            <p className="footer-description">
              A better way to plan your AI architecture. Compare parts, check dependencies, and make
              informed choices, one layer at a time.
            </p>
            <nav className="footer-column" aria-label="Social profiles">
              <a href="https://github.com/Pick-Your-AI">GitHub</a>
              <a href="https://www.linkedin.com/company/pick-your-ai/">LinkedIn</a>
              <a href="https://www.instagram.com/pickyour.ai/">Instagram</a>
              <a href="https://www.youtube.com/@Pick-Your-AI">YouTube</a>
              <a href="https://x.com/Pick_Your_AI">X</a>
              <a href="https://www.threads.com/@pickyour.ai">Threads</a>
              <a href="https://discord.gg/pick-your-ai">Discord</a>
              <a href="https://bsky.app/profile/pickyour.ai">Bluesky</a>
              <a href="https://huggingface.co/Pick-Your-AI">Hugging Face</a>
              <a href="https://www.reddit.com/r/PickYourAI/">Reddit</a>
            </nav>
          </div>
          <div className="footer-column">
            <h2>Explore</h2>
            <Link to="/builder">Stack builder</Link>
            <Link to="/catalog">Component catalog</Link>
            <Link to="/templates">Starter stacks</Link>
            <a href={LEADERBOARD_URL}>Contributor leaderboard</a>
          </div>
          <div className="footer-column">
            <h2>Learn</h2>
            <Link to="/methodology#compatibility">Compatibility rules</Link>
            <Link to="/methodology">How it works</Link>
            <Link to="/about">About the concept</Link>
            <Link to="/team">Team</Link>
            <Link to="/legal">Privacy &amp; terms</Link>
          </div>
          <div className="footer-column">
            <h2>Demo controls</h2>
            <Link to="/builds">Saved builds</Link>
            <Link to="/compare">Comparison lab</Link>
            <a href={RESEARCH_REPO}>Research repository</a>
            <a href={SITE_REPO}>Source on GitHub</a>
          </div>
        </div>
        <div className="footer-bottom">
          <span>© 2026 Pick Your AI · Interactive website design concept</span>
          <span>
            BUILD <span data-testid="build-sha">{shortSha(buildVersion.commit)}</span> · DATA{' '}
            <span data-testid="data-mode">{buildVersion.dataMode}</span> · CONTRACT v
            {CONTRACT_PROVENANCE.contractVersion} @{shortSha(CONTRACT_PROVENANCE.sourceSha)}
          </span>
          <span>DEMONSTRATION ONLY. NO LIVE CATALOG, BENCHMARKS OR PRICES.</span>
        </div>
      </div>
    </footer>
  );
}

/** Frames (about 160 ms) during which a route change holds its scroll position. */
const ROUTE_SCROLL_HOLD_FRAMES = 10;

/**
 * Makes the router's scroll reset on a route change instant. Render it before
 * `<ScrollRestoration />`: sibling layout effects run in order, so this runs first.
 *
 * `html { scroll-behavior: smooth }` is for in-page links, but it also turned `ScrollRestoration`'s
 * `window.scrollTo` into a ~0.5 s animation. Lazy page content that loads during that animation
 * changes the page height, and in a phone-size rehearsal the builder once opened part-way down the
 * page (website #359).
 */
export function InstantRouteScroll() {
  const location = useLocation();
  useLayoutEffect(() => {
    const root = document.documentElement;
    root.style.scrollBehavior = 'auto';
    // Chromium reads scroll-behavior from the last computed style, so apply the change now.
    void getComputedStyle(root).scrollBehavior;
  }, [location]);
  return null;
}

/**
 * Holds the position that `<ScrollRestoration />` chose for a few frames, then gives smooth
 * scrolling back to in-page links. Render it after `<ScrollRestoration />`.
 *
 * A smooth scroll that started on the previous page (for example, focus moving to the button that
 * was activated) keeps running after the route changes and moves the new page away from the top.
 * Any visitor input during the hold ends it, so it never fights a visitor who scrolls at once.
 */
export function HoldRouteScroll() {
  const location = useLocation();
  useLayoutEffect(() => {
    const root = document.documentElement;
    const target = window.scrollY;
    const inputs = ['wheel', 'touchstart', 'keydown', 'pointerdown'] as const;
    let frames = 0;
    let frame = 0;
    const stop = () => {
      cancelAnimationFrame(frame);
      for (const type of inputs) window.removeEventListener(type, stop, true);
      root.style.scrollBehavior = '';
    };
    const hold = () => {
      if (window.scrollY !== target) window.scrollTo(0, target);
      frames += 1;
      if (frames < ROUTE_SCROLL_HOLD_FRAMES) frame = requestAnimationFrame(hold);
      else stop();
    };
    for (const type of inputs)
      window.addEventListener(type, stop, { capture: true, passive: true });
    frame = requestAnimationFrame(hold);
    return stop;
  }, [location]);
  return null;
}

/** Moves focus to the main heading after client-side navigation (screen-reader friendly). */
export function RouteFocus() {
  const location = useLocation();
  useEffect(() => {
    let heading: HTMLElement | null = null;
    let ownsFocus = true;
    const focusHeading = () => {
      if (!ownsFocus || (heading && heading.isConnected)) return;
      const next = document.querySelector<HTMLElement>('main h1');
      if (!next) return;
      heading = next;
      heading.setAttribute('tabindex', '-1');
      heading.focus({ preventScroll: true });
    };
    const onFocus = (event: FocusEvent) => {
      if (event.target !== heading) ownsFocus = false;
    };
    const onPointer = () => {
      ownsFocus = false;
    };
    focusHeading();
    // Lazy route/data boundaries can replace the heading without changing the pathname.
    const observer = new MutationObserver(focusHeading);
    observer.observe(document.querySelector('main') ?? document.body, {
      childList: true,
      subtree: true,
    });
    document.addEventListener('focusin', onFocus);
    document.addEventListener('pointerdown', onPointer);
    return () => {
      observer.disconnect();
      document.removeEventListener('focusin', onFocus);
      document.removeEventListener('pointerdown', onPointer);
    };
  }, [location.pathname]);
  return null;
}

/** Synchronizes document title, description, canonical, OG/Twitter, and robots metadata on navigation. */
export function RouteMeta() {
  const { pathname } = useLocation();
  // Layout effect ensures route-level defaults run before child detail effects refine item heads.
  useLayoutEffect(() => {
    applyRouteMeta(pathname);
  }, [pathname]);
  return null;
}

export function Layout() {
  return (
    <ToastProvider>
      <IconSprite />
      <a
        href="#main"
        className="sr-only sr-only-focusable"
        onClick={(event) => {
          // A share link keeps the build in the URL fragment, so the fragment must not become #main.
          event.preventDefault();
          const main = document.getElementById('main');
          if (!main) return;
          // Focusable only while it holds this focus: a permanent tabindex would make every click on
          // plain text focus <main>, and the next Tab would restart at the top of the page. A click
          // inside <main> does not blur it, so a press releases it too.
          const release = () => {
            main.removeAttribute('tabindex');
            main.removeEventListener('blur', release);
            main.removeEventListener('mousedown', release);
          };
          main.tabIndex = -1;
          main.addEventListener('blur', release);
          main.addEventListener('mousedown', release);
          main.focus();
        }}
      >
        Skip to content
      </a>
      <DemoBanner />
      <Header />
      <CrmRecognition />
      <main id="main">
        <Outlet />
      </main>
      <Footer />
      <InstantRouteScroll />
      <ScrollRestoration />
      <HoldRouteScroll />
      <RouteFocus />
      <RouteMeta />
    </ToastProvider>
  );
}

/** Page masthead used by secondary pages (mock: `.page-masthead`). */
export function PageHeader({
  eyebrow,
  title,
  children,
  compact = false,
  aside,
  breadcrumb,
}: {
  eyebrow?: string;
  title: React.ReactNode;
  children?: React.ReactNode;
  compact?: boolean;
  aside?: React.ReactNode;
  breadcrumb?: string;
}) {
  return (
    <div className={compact ? 'page-masthead compact' : 'page-masthead'}>
      <div className="container">
        {breadcrumb ? (
          <div className="breadcrumb">
            <Link to="/">PICKYOUR.AI</Link>
            <span>/</span> {breadcrumb}
          </div>
        ) : null}
        <div className={aside ? 'masthead-layout' : undefined}>
          <div>
            {eyebrow ? <div className="eyebrow">{eyebrow}</div> : null}
            <h1>{title}</h1>
            {children ? <p>{children}</p> : null}
          </div>
          {aside}
        </div>
      </div>
    </div>
  );
}
