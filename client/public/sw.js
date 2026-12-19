// ─── Phone notifications ──────────────────────────────────────────────────────
//
// The portal's service worker. It does one job: show a push the server sent
// (server/lib/push.js) and open the right page when it is tapped. It caches
// nothing, so the portal behaves exactly as it does without it.
//
// A push carries { title, url, unread }: the one-line title only (details
// stay in the portal, behind the tap), the page to open, and the bell's
// unread count for the badge on the Home Screen icon.

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', event => event.waitUntil(self.clients.claim()));

self.addEventListener('push', event => {
  let data;
  try { data = event.data ? event.data.json() : {}; } catch { data = {}; }
  const title = typeof data.title === 'string' && data.title ? data.title : 'Capshaw';
  // Only a path on this site, never somewhere else.
  const url = typeof data.url === 'string' && data.url.startsWith('/') && !data.url.startsWith('//') ? data.url : '/';

  const jobs = [
    self.registration.showNotification(title, {
      icon:  '/icons/icon-192.png',
      badge: '/icons/icon-192.png',
      data:  { url },
    }),
  ];
  if (Number.isInteger(data.unread) && self.navigator?.setAppBadge) {
    jobs.push(data.unread > 0 ? self.navigator.setAppBadge(data.unread) : self.navigator.clearAppBadge());
  }
  event.waitUntil(Promise.all(jobs).catch(() => {}));
});

self.addEventListener('notificationclick', event => {
  event.notification.close();
  const path = event.notification.data?.url || '/';
  const target = new URL(path, self.location.origin).href;

  event.waitUntil((async () => {
    const open = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const portal = open.find(c => new URL(c.url).origin === self.location.origin);
    if (portal) {
      await portal.focus();
      if ('navigate' in portal) return portal.navigate(target).catch(() => {});
      return undefined;
    }
    return self.clients.openWindow(target);
  })());
});
