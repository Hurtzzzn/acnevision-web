import { Suspense, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Link, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { ChevronDown, Menu, X } from 'lucide-react';
import { COPY } from '@acnevision/shared';
import { useAuth } from '../store/auth';
import { useScrollLock } from '../lib/useScrollLock';
import { displayNameOf, initialOf } from '../lib/displayName';
import { DEFAULT_AFTER_LOGIN, NEW_ANALYSIS_PATH } from '../lib/redirect';
import { LoginPromptModal } from './LoginPromptModal';
import { Logo, Spinner, Toasts } from './ui';

/** `match` lists the route prefixes that belong to the item (default: its own `to`), so follow-up and child pages keep it active. */
interface NavItem { to: string; label: string; match?: string[] }

/** The single route-to-navbar-item mapping. Prefixes match whole path segments: "/analysis/x" matches "/analysis", "/analyzer" does not. */
export function isNavActive(item: NavItem, pathname: string): boolean {
  return (item.match ?? [item.to]).some((m) => (m === '/' ? pathname === '/' : pathname === m || pathname.startsWith(`${m}/`)));
}

const GUEST_LINKS: NavItem[] = [
  { to: '/', label: COPY.nav.home },
  { to: '/scan', label: COPY.nav.liveDetection, match: ['/scan', '/detect-result'] },
  { to: '/how-it-works', label: COPY.nav.howItWorks },
  { to: '/about', label: COPY.nav.about },
];

const USER_LINKS: NavItem[] = [
  { to: DEFAULT_AFTER_LOGIN, label: COPY.nav.dashboard },
  { to: NEW_ANALYSIS_PATH, label: COPY.nav.newAnalysis, match: [NEW_ANALYSIS_PATH, '/analysis'] },
  { to: '/history', label: COPY.nav.history },
  { to: '/chat', label: COPY.nav.consultation },
];

const desktopLink = (isActive: boolean) =>
  `whitespace-nowrap rounded-btn px-3 py-2 text-label-md transition-colors ${isActive ? 'bg-primary-50 text-primary-600' : 'text-ink-600 hover:bg-tint hover:text-ink-900'}`;

const drawerLink = (isActive: boolean) =>
  `flex min-h-12 items-center rounded-btn px-3 py-3 text-body-lg font-medium transition-colors ${isActive ? 'bg-primary-50 text-primary-600' : 'text-ink-700 hover:bg-tint'}`;

export function Navbar() {
  const { user, logout } = useAuth();
  const [open, setOpen] = useState(false);
  const [closing, setClosing] = useState(false);
  const [menu, setMenu] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const burgerRef = useRef<HTMLButtonElement>(null);
  const wasOpen = useRef(false);
  useScrollLock(open);
  // Return focus to the menu button once the drawer has closed (Escape, backdrop, close button or route change).
  useEffect(() => {
    if (wasOpen.current && !open) burgerRef.current?.focus({ preventScroll: true });
    wasOpen.current = open;
  }, [open]);
  const loc = useLocation();
  const navigate = useNavigate();

  useEffect(() => { setOpen(false); setClosing(false); setMenu(false); }, [loc.pathname]);

  // Close drawer / account menu on Escape; close account menu on outside click.
  useEffect(() => {
    if (!open && !menu) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { setOpen(false); setMenu(false); } };
    const onDown = (e: MouseEvent) => {
      if (menu && menuRef.current && !menuRef.current.contains(e.target as Node)) setMenu(false);
    };
    document.addEventListener('keydown', onKey);
    document.addEventListener('mousedown', onDown);
    return () => { document.removeEventListener('keydown', onKey); document.removeEventListener('mousedown', onDown); };
  }, [open, menu]);

  const links = user ? USER_LINKS : GUEST_LINKS;
  const displayName = user ? displayNameOf(user) : '';
  // Pointer-initiated close plays the exit animation; Escape and route changes close at once.
  const closeDrawer = () => setClosing(true);
  const handleLogout = async () => { await logout(); navigate('/'); };

  return (
    <header className="sticky top-0 z-40 border-b border-border bg-surface/95 backdrop-blur">
      <div className="mx-auto flex h-16 max-w-container items-center justify-between gap-4 px-gutter-sm md:px-margin-md xl:px-margin">
        <Link to="/" aria-label={COPY.nav.homeLabel} className="shrink-0 rounded-btn"><Logo /></Link>

        <nav className="hidden items-center gap-1 lg:flex" aria-label={COPY.nav.main}>
          {links.map((l) => (
            <Link key={l.to + l.label} to={l.to} className={desktopLink(isNavActive(l, loc.pathname))} aria-current={isNavActive(l, loc.pathname) ? 'page' : undefined}>{l.label}</Link>
          ))}
        </nav>

        <div className="hidden items-center gap-2 lg:flex">
          {user ? (
            <div className="relative" ref={menuRef}>
              <button
                className="flex items-center gap-2 rounded-btn px-2 py-1.5 transition-colors hover:bg-tint"
                onClick={() => setMenu((m) => !m)}
                aria-expanded={menu}
                aria-haspopup="menu"
                aria-label={`${COPY.nav.userMenu}: ${displayName}`}
              >
                <span className="flex aspect-square h-8 w-8 shrink-0 items-center justify-center rounded-full bg-primary-600 text-label-md text-white" aria-hidden>
                  {initialOf(displayName)}
                </span>
                <span className="hidden max-w-[10rem] truncate text-label-md text-ink-900 lg:inline">{displayName}</span>
                <ChevronDown className={`h-4 w-4 text-ink-500 transition-transform duration-200 ${menu ? 'rotate-180' : ''}`} aria-hidden />
              </button>
              {menu && (
                <div role="menu" className="menu-pop absolute right-0 mt-2 w-52 overflow-hidden rounded-btn border border-border bg-white py-1 shadow-float">
                  {user.role === 'admin' && <Link role="menuitem" className="block px-4 py-2.5 text-body-md text-ink-900 hover:bg-tint" to="/admin">{COPY.nav.adminDashboard}</Link>}
                  <Link role="menuitem" className="block px-4 py-2.5 text-body-md text-ink-900 hover:bg-tint" to="/profile">{COPY.nav.profile}</Link>
                  <button role="menuitem" className="block w-full px-4 py-2.5 text-left text-body-md text-ink-900 hover:bg-tint" onClick={handleLogout}>
                    {COPY.nav.logout}
                  </button>
                </div>
              )}
            </div>
          ) : (
            <>
              <Link to="/login" className="rounded-btn px-3 py-2 text-label-md text-ink-900 transition-colors hover:bg-tint">{COPY.nav.login}</Link>
              <Link to="/scan" className="btn-primary rounded-full px-5">{COPY.nav.tryDetection}</Link>
            </>
          )}
        </div>

        <button
          className="rounded-btn p-2.5 text-ink-900 transition hover:bg-tint motion-safe:active:scale-95 lg:hidden"
          aria-label={COPY.nav.openMenu}
          aria-expanded={open}
          aria-controls="mobile-drawer"
          ref={burgerRef}
          onClick={() => setOpen(true)}
        >
          <Menu className="h-6 w-6" aria-hidden />
        </button>
      </div>

      {/* Portal: the header's backdrop-filter would otherwise become the containing block of this fixed overlay and clip it to the header bar. */}
      {open && createPortal(
        <div className="fixed inset-0 z-50 lg:hidden">
          <div className={`absolute inset-0 bg-ink-900/40 ${closing ? 'overlay-out' : 'overlay-in'}`} onClick={closeDrawer} aria-hidden />
          <aside
            id="mobile-drawer"
            role="dialog"
            aria-modal="true"
            aria-label={COPY.nav.main}
            className={`absolute right-0 top-0 flex h-dvh w-[min(85%,18rem)] flex-col gap-1 overflow-y-auto overscroll-contain bg-surface px-gutter-sm pb-[max(1rem,env(safe-area-inset-bottom))] shadow-[-8px_0_24px_-12px_rgba(15,23,42,0.18)] ${closing ? 'drawer-out' : 'drawer-in'}`}
            onAnimationEnd={(e) => { if (closing && e.target === e.currentTarget) { setOpen(false); setClosing(false); } }}
          >
            {/* Top row: logo left, close button right, same h-16 as the navbar. */}
            <div className="flex h-16 shrink-0 items-center justify-between">
              <Logo />
              <button className="rounded-btn p-2.5 text-ink-900 transition hover:bg-tint motion-safe:active:scale-95" aria-label={COPY.nav.closeMenu} onClick={closeDrawer} autoFocus>
                <X className="h-6 w-6" aria-hidden />
              </button>
            </div>
            <nav className="flex flex-col gap-1" aria-label={COPY.nav.main}>
              {links.map((l) => (
                <Link key={l.to + l.label} to={l.to} className={drawerLink(isNavActive(l, loc.pathname))} aria-current={isNavActive(l, loc.pathname) ? 'page' : undefined}>{l.label}</Link>
              ))}
            </nav>
            <div className="mt-auto flex flex-col gap-2 border-t border-border pt-4">
              {user ? (
                <>
                  <p className="truncate px-1 text-body-md text-ink-500">{displayName}</p>
                  {user.role === 'admin' && <Link to="/admin" className="btn-outline">{COPY.nav.adminDashboard}</Link>}
                  <Link to="/profile" className="btn-outline">{COPY.nav.profile}</Link>
                  <button className="btn-outline" onClick={handleLogout}>{COPY.nav.logout}</button>
                </>
              ) : (
                <>
                  <Link to="/login" className="btn-outline">{COPY.nav.login}</Link>
                  <Link to="/scan" className="btn-primary rounded-full">{COPY.nav.tryDetection}</Link>
                </>
              )}
            </div>
          </aside>
        </div>
      , document.body)}
    </header>
  );
}

export function Footer() {
  const { user } = useAuth();
  const navLinks = user ? USER_LINKS : GUEST_LINKS;
  const linkCls = 'inline-flex min-h-11 items-center text-body-md text-ink-600 transition-colors hover:text-primary-600 md:min-h-0';
  return (
    <footer className="mt-16 border-t border-border bg-tint">
      <div className="mx-auto max-w-container px-gutter-sm py-10 md:px-margin-md xl:px-margin">
        <div className="grid gap-8 md:grid-cols-[2fr_1fr_1fr]">
          <div>
            <Logo />
            <p className="mt-3 max-w-sm text-body-md text-ink-600">{COPY.footer.tagline}</p>
          </div>
          <nav aria-label={COPY.footer.navTitle}>
            <h2 className="text-label-md text-ink-900">{COPY.footer.navTitle}</h2>
            <ul className="mt-1 md:mt-3 md:space-y-2">
              {navLinks.map((l) => <li key={l.to + l.label}><Link to={l.to} className={linkCls}>{l.label}</Link></li>)}
            </ul>
          </nav>
          <nav aria-label={COPY.footer.accessTitle}>
            <h2 className="text-label-md text-ink-900">{COPY.footer.accessTitle}</h2>
            <ul className="mt-1 md:mt-3 md:space-y-2">
              {user ? (
                <li><Link to="/profile" className={linkCls}>{COPY.nav.profile}</Link></li>
              ) : (
                <>
                  <li><Link to="/login" className={linkCls}>{COPY.nav.login}</Link></li>
                  <li><Link to="/register" className={linkCls}>{COPY.footer.register}</Link></li>
                </>
              )}
            </ul>
          </nav>
        </div>
        <div className="mt-8 border-t border-border pt-5 text-body-sm text-ink-500">
          <p>© {new Date().getFullYear()} {COPY.appName}</p>
        </div>
      </div>
    </footer>
  );
}

export function Layout() {
  const { pathname } = useLocation();
  // Layout effect, not a passive one: the new page must never be painted at the old page's scroll offset (the photo would jump).
  useLayoutEffect(() => { window.scrollTo(0, 0); }, [pathname]);
  return (
    <div className="flex min-h-screen flex-col">
      <Navbar />
      <main className="mx-auto w-full max-w-container flex-1 px-gutter-sm py-8 md:px-margin-md xl:px-margin">
        {/* Here, not around the whole app: while a page chunk loads, the navbar and footer stay put. The fallback is tall enough
            to keep the footer below the fold, so the page arriving does not push it down in view. */}
        <Suspense fallback={<div className="min-h-[70vh] p-12 text-center"><Spinner label={COPY.common.loading} /></div>}><Outlet /></Suspense>
      </main>
      <Footer />
      <LoginPromptModal />
      <Toasts />
    </div>
  );
}
