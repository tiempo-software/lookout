import type { Settings } from '../settings.js';
import type { AuthUser } from '../auth.js';

export function esc(s: unknown): string {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** Embed JSON for client scripts without it being executed (safe under CSP). */
export function jsonScript(id: string, data: unknown): string {
  return `<script type="application/json" id="${esc(id)}">${JSON.stringify(data).replace(/</g, '\\u003c')}</script>`;
}

export interface NavItem {
  href: string;
  label: string;
  active?: boolean;
}

export function navFor(settings: Settings, user: AuthUser | undefined, current: string): NavItem[] {
  if (!user) return [{ href: '/help', label: 'Help', active: current.startsWith('/help') }];
  const items: NavItem[] =
    settings.mode === 'baby'
      ? [
          { href: '/monitor', label: 'Monitor' },
          { href: '/cameras', label: 'Cameras' },
        ]
      : [
          { href: '/cameras', label: 'Cameras' },
          { href: '/recordings', label: 'Recordings' },
        ];
  if (user.role === 'admin') {
    items.push({ href: '/settings', label: 'Settings' }, { href: '/logs', label: 'Logs' });
  }
  items.push({ href: '/help', label: 'Help' });
  return items.map((i) => ({ ...i, active: current.startsWith(i.href) }));
}

export interface LayoutOptions {
  title: string;
  settings: Settings;
  user?: AuthUser;
  current: string;
  body: string;
  /** 'page' (default): centered column. 'fill': the rest of the viewport under the header (the player). */
  mainClass?: 'page' | 'fill';
  scripts?: string[];
  bodyClass?: string;
}

export function layout(o: LayoutOptions): string {
  const nav = navFor(o.settings, o.user, o.current);
  const scripts = ['/js/client-log.js', ...(o.scripts ?? [])]
    .map((s) => `<script src="${esc(s)}" defer></script>`)
    .join('\n');
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover, user-scalable=no">
<meta name="theme-color" content="#0b0d12">
<meta name="apple-mobile-web-app-capable" content="yes">
<meta name="mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-status-bar-style" content="black-translucent">
<meta name="apple-mobile-web-app-title" content="${esc(o.settings.siteName)}">
<link rel="manifest" href="/manifest.webmanifest">
<link rel="apple-touch-icon" href="/icons/icon-180.png">
<link rel="icon" href="/icons/icon.svg" type="image/svg+xml">
<link rel="stylesheet" href="/css/app.css">
<title>${esc(o.title)} · ${esc(o.settings.siteName)}</title>
</head>
<body class="${esc(o.bodyClass ?? '')}" data-mode="${esc(o.settings.mode)}">
<header class="topbar">
  <a class="brand" href="/">${esc(o.settings.siteName)}</a>
  <nav>${nav.map((n) => `<a href="${esc(n.href)}"${n.active ? ' class="active"' : ''}>${esc(n.label)}</a>`).join('')}
  ${o.user ? `<form method="post" action="/logout" class="inline"><button class="link" type="submit">Log out (${esc(o.user.username)})</button></form>` : ''}</nav>
</header>
<main class="${o.mainClass ?? 'page'}">
${o.body}
</main>
${scripts}
</body>
</html>`;
}
