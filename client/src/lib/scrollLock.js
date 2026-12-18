import { useEffect } from 'react';

// While a pop-up is open the page behind it stays still: on a phone a swipe
// inside a pop-up otherwise scrolls the page underneath once the pop-up
// reaches its end. Pop-ups can open over one another (a photo cropper over
// the member editor), so the page is only let go when the last one closes.
let open = 0;
let saved = null;

export function lockScroll() {
  if (open === 0) {
    const html = document.documentElement;
    saved = { html: html.style.overflow, body: document.body.style.overflow };
    html.style.overflow = 'hidden';
    document.body.style.overflow = 'hidden';
  }
  open += 1;
  let released = false;
  return () => {
    if (released) return;
    released = true;
    open -= 1;
    if (open === 0 && saved) {
      document.documentElement.style.overflow = saved.html;
      document.body.style.overflow = saved.body;
      saved = null;
    }
  };
}

export function useScrollLock() {
  useEffect(() => lockScroll(), []);
}

// The same, as an element to drop inside a pop-up's markup.
export function ScrollLock() {
  useScrollLock();
  return null;
}
