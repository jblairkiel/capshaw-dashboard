import { useConnection, retry, dismiss } from '../lib/connection';

// The one message for weak or no signal (lib/connection.js says when it shows).
// It sits along the bottom of the screen, where a thumb reaches Try again,
// and over the page rather than in it, so nothing on the page jumps when it
// comes and goes.
export default function ConnectionBanner() {
  const { offline, failed, slow } = useConnection();


  let message = null;
  let canDismiss = false;
  if (offline) {
    message = 'You’re offline. This page will load again when your signal comes back.';
  } else if (failed) {
    message = 'Part of this page didn’t load. Your signal may be weak.';
    canDismiss = true;
  } else if (slow > 0) {
    message = 'Still loading. Your signal may be weak.';
  }
  if (!message) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      data-testid="connection-banner"
      className="fixed inset-x-0 bottom-0 z-[60] bg-church-navy text-white shadow-[0_-4px_12px_rgba(0,0,0,0.2)] pb-[env(safe-area-inset-bottom)]"
    >
      <div className="max-w-6xl mx-auto px-4 py-2 flex items-center gap-3">
        <svg className="w-5 h-5 shrink-0 text-church-gold" fill="none" viewBox="0 0 24 24" stroke="currentColor" aria-hidden="true">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
            d="M8.111 16.404a5.5 5.5 0 017.778 0M12 20h.01m-7.08-7.071c3.904-3.905 10.236-3.905 14.141 0M1.394 9.393c5.857-5.857 15.355-5.857 21.213 0" />
        </svg>
        <span className="flex-1 min-w-0 text-base leading-snug">{message}</span>
        <button
          type="button"
          onClick={retry}
          className="shrink-0 min-h-[44px] px-4 rounded-md bg-church-gold text-church-navy font-semibold text-base"
        >
          Try again
        </button>
        {canDismiss && (
          <button
            type="button"
            onClick={dismiss}
            aria-label="Hide this message"
            className="shrink-0 min-h-[44px] min-w-[44px] flex items-center justify-center rounded-md text-white"
          >
            <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" aria-hidden="true">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        )}
      </div>
    </div>
  );
}
