import { Fragment } from 'react';
import { useConnection } from '../lib/connection';
import ConnectionBanner from './ConnectionBanner';

// Try again (or the signal coming back) draws the site afresh, so every page
// on screen loads what it missed. This keeps the page the member was on, since
// the address names it, and unlike reloading the browser it doesn't fetch the
// site's scripts again over a weak line.
export default function ConnectionBoundary({ children }) {
  const { retries } = useConnection();
  return (
    <>
      <Fragment key={retries}>{children}</Fragment>
      <ConnectionBanner />
    </>
  );
}
