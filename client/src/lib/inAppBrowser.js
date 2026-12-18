// The browsers built into Facebook, Messenger, Instagram and TikTok. A member
// who taps a link to the portal in one of those apps lands in it rather than
// in Safari or Chrome. Google refuses to sign anybody in there (its
// "disallowed_useragent" error), and whatever sign-in works there stays inside
// that app, so the sign-in page tells them how to open the portal properly.

const APPS = [
  // Messenger first: its marks include Facebook's.
  { name: 'Messenger', test: /FB_IAB\/MESSENGER|FBAN\/Messenger|Orca-Android|\bMessenger\b/ },
  { name: 'Facebook',  test: /\bFBAN\/|\bFBAV\/|\bFB_IAB\/|\bFBIOS\b/ },
  { name: 'Instagram', test: /\bInstagram\b/ },
  { name: 'TikTok',    test: /BytedanceWebview|musical_ly|\bTikTok\b/ },
];

// The app's name, or null in an ordinary browser.
export function inAppBrowser(userAgent = typeof navigator === 'undefined' ? '' : navigator.userAgent) {
  return APPS.find(app => app.test.test(userAgent || ''))?.name ?? null;
}

export function isAndroid(userAgent = typeof navigator === 'undefined' ? '' : navigator.userAgent) {
  return /Android/i.test(userAgent || '');
}

// Android opens this address in Chrome, leaving the app's browser; an iPhone
// has no such address, so there the page explains the app's own menu instead.
export function openInChromeHref(href) {
  const url = new URL(href);
  return `intent://${url.host}${url.pathname}${url.search}#Intent;scheme=${url.protocol.replace(':', '')};package=com.android.chrome;end`;
}
