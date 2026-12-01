/** Paths the server answers itself; links to them stay real page loads (downloads, OAuth). */
const SERVER_PATHS = ['/api', '/auth', '/plugins', '/overlay', '/ws'];

/**
 * The panel path a click on a plain `<a href>` should navigate to without reloading the page, or
 * undefined when the browser should handle it: a click someone else handled, a modified or
 * non-primary click, a link to a new tab, a download, another site or a server path.
 * Plugin pages have no router of their own, so their plain links come through here.
 */
export function panelHref(event: MouseEvent, origin: string): string | undefined {
  if (event.defaultPrevented || event.button !== 0) return undefined;
  if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return undefined;
  // composedPath also finds links inside a shadow root.
  const anchor = event.composedPath().find((node) => node instanceof HTMLAnchorElement);
  if (!anchor?.hasAttribute('href') || anchor.hasAttribute('download')) return undefined;
  if (anchor.target !== '' && anchor.target !== '_self') return undefined;
  const url = new URL(anchor.href);
  if (url.origin !== origin) return undefined;
  const server = SERVER_PATHS.some(
    (path) => url.pathname === path || url.pathname.startsWith(`${path}/`),
  );
  return server ? undefined : `${url.pathname}${url.search}${url.hash}`;
}
