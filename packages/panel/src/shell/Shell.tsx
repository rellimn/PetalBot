import { Outlet, useLocation, useRouter } from '@tanstack/react-router';
import { useEffect, useRef, useState } from 'react';
import { useConnectionStatus } from '@petalbot/ui-sdk';
import { FocusContext } from './focus.ts';
import { panelHref } from './links.ts';
import { useNarrow } from './narrow.ts';
import { ReconnectBanner } from './ReconnectBanner.tsx';
import { RouteLeaveGuard } from './RouteLeaveGuard.tsx';
import { SessionNotice } from './SessionNotice.tsx';
import styles from './Shell.module.css';
import { Sidebar } from './Sidebar.tsx';
import { TopBar } from './TopBar.tsx';

export function Shell() {
  const router = useRouter();
  const pathname = useLocation({ select: (location) => location.pathname });
  const status = useConnectionStatus();
  const [focusRequested, setFocused] = useState(false);
  const [drawer, setDrawer] = useState(false);
  const menuRef = useRef<HTMLButtonElement>(null);
  // Whether the navigation in progress started from a link in the open drawer.
  const fromDrawer = useRef(false);
  const narrow = useNarrow();
  // Leaving the phone layout closes the drawer, so it doesn't pop up open on the way back.
  const [lastNarrow, setLastNarrow] = useState(narrow);
  if (lastNarrow !== narrow) {
    setLastNarrow(narrow);
    if (!narrow) setDrawer(false);
  }
  // The drawer is modal on phones: the page behind it is out of reach while it is open.
  const drawerOpen = drawer && narrow;
  // Focus belongs to the dashboard and is never restored: any navigation ends it.
  const focused = focusRequested && pathname === '/';

  useEffect(
    () =>
      router.subscribe('onBeforeNavigate', () => {
        fromDrawer.current = false;
        setFocused(false);
        setDrawer(false);
      }),
    [router],
  );

  // Plain links (plugin pages, hints) navigate through the router like `Link` does.
  useEffect(() => {
    const onClick = (event: MouseEvent): void => {
      const href = panelHref(event, window.location.origin);
      if (href === undefined) return;
      event.preventDefault();
      void router.navigate({ href });
    };
    document.addEventListener('click', onClick);
    return () => {
      document.removeEventListener('click', onClick);
    };
  }, [router]);

  const closeDrawer = () => {
    setDrawer(false);
    menuRef.current?.focus();
  };

  useEffect(() => {
    if (!drawerOpen) return undefined;
    const onKey = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      setDrawer(false);
      menuRef.current?.focus();
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
    };
  }, [drawerOpen]);

  useEffect(() => {
    if (!focused) return undefined;
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') setFocused(false);
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
    };
  }, [focused]);

  return (
    <FocusContext value={{ focused, setFocused }}>
      <RouteLeaveGuard
        onStay={() => {
          // A link in the drawer started it and the drawer closed: focus goes back to Menu once
          // the dialog has put it back where it was (the hidden link).
          if (!fromDrawer.current) return;
          fromDrawer.current = false;
          setTimeout(() => {
            menuRef.current?.focus();
          }, 0);
        }}
      />
      <div className={styles.shell} data-focus={focused || undefined}>
        {focused ? null : (
          <TopBar
            menuRef={menuRef}
            menuOpen={drawer}
            onMenu={() => {
              setDrawer((open) => !open);
            }}
          />
        )}
        {focused ? null : (
          <Sidebar
            open={drawer}
            onClose={() => {
              fromDrawer.current = drawerOpen;
              setDrawer(false);
            }}
          />
        )}
        {drawer && !focused ? (
          <button
            type="button"
            className={styles.backdrop}
            aria-label="Close menu"
            onClick={closeDrawer}
          />
        ) : null}
        <main className={styles.main} inert={drawerOpen}>
          {focused ? null : <ReconnectBanner />}
          <SessionNotice />
          <div className={styles.content} data-stale={status === 'reconnecting' || undefined}>
            <Outlet />
          </div>
        </main>
      </div>
    </FocusContext>
  );
}
