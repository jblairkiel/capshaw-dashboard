import { render, screen, fireEvent } from '@testing-library/react';
import { describe, test, expect, vi, afterEach } from 'vitest';
import LoginPage from '../components/LoginPage';
import { inAppBrowser, isAndroid, openInChromeHref } from '../lib/inAppBrowser';

const UA = {
  facebookIos:   'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 [FBAN/FBIOS;FBAV/460.0.0.36.106;FBBV/600000000;FBDV/iPhone15,2;FBMD/iPhone;FBSN/iOS;FBSV/17.4;FBSS/3;FBID/phone;FBLC/en_US;FBOP/5]',
  facebookAndroid: 'Mozilla/5.0 (Linux; Android 14; Pixel 8 Build/AP1A; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/124.0.0.0 Mobile Safari/537.36 [FB_IAB/FB4A;FBAV/460.0.0.48.109;]',
  messengerIos:  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 LightSpeed [FBAN/MessengerLiteForiOS;FBAV/460.0.0.20.107;FBBV/1;FBDV/iPhone15,2;FBMD/iPhone;FBSN/iOS;FBSV/17.4;FBSS/3;FBCR/;FBID/phone;FBLC/en_US;FBOP/0]',
  messengerAndroid: 'Mozilla/5.0 (Linux; Android 14; Pixel 8; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/124.0.0.0 Mobile Safari/537.36 [FB_IAB/Orca-Android;FBAV/460.0.0.12.110;]',
  instagram:     'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Instagram 330.0.3.12.235 (iPhone15,2; iOS 17_4; en_US; en; scale=3.00; 1179x2556; 600000000)',
  tiktok:        'Mozilla/5.0 (Linux; Android 14; Pixel 8; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/124.0.0.0 Mobile Safari/537.36 trill_340000 JsSdk/1.0 NetType/WIFI Channel/googleplay AppName/musical_ly app_version/34.0.0 ByteLocale/en BytedanceWebview/d8a21c6',
  safari:        'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1',
  chromeAndroid: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Mobile Safari/537.36',
  desktop:       'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
};

describe('inAppBrowser', () => {
  test.each([
    ['facebookIos', 'Facebook'],
    ['facebookAndroid', 'Facebook'],
    ['messengerIos', 'Messenger'],
    ['messengerAndroid', 'Messenger'],
    ['instagram', 'Instagram'],
    ['tiktok', 'TikTok'],
  ])('recognises %s', (key, name) => {
    expect(inAppBrowser(UA[key])).toBe(name);
  });

  test.each(['safari', 'chromeAndroid', 'desktop'])('leaves %s alone', key => {
    expect(inAppBrowser(UA[key])).toBeNull();
  });

  test('copes with no user agent', () => {
    expect(inAppBrowser('')).toBeNull();
    expect(inAppBrowser(undefined)).toBeNull();
  });

  test('tells Android from iPhone', () => {
    expect(isAndroid(UA.facebookAndroid)).toBe(true);
    expect(isAndroid(UA.facebookIos)).toBe(false);
  });

  test('builds an address that opens the same page in Chrome', () => {
    expect(openInChromeHref('https://members.capshaw.org/login?x=1'))
      .toBe('intent://members.capshaw.org/login?x=1#Intent;scheme=https;package=com.android.chrome;end');
  });
});

describe('sign-in page inside an app', () => {
  const realUA = navigator.userAgent;
  function as(ua) {
    Object.defineProperty(window.navigator, 'userAgent', { value: ua, configurable: true });
  }
  afterEach(() => {
    as(realUA);
    vi.restoreAllMocks();
  });

  test('in an ordinary browser shows no notice and keeps Google', () => {
    as(UA.safari);
    render(<LoginPage providers={['google', 'facebook']} />);
    expect(screen.queryByText(/to sign in$/)).toBeNull();
    expect(screen.getByRole('link', { name: /Google/ })).toBeInTheDocument();
  });

  test('inside Facebook on an iPhone explains Safari and leaves out Google', () => {
    as(UA.facebookIos);
    render(<LoginPage providers={['google', 'facebook']} />);
    expect(screen.getByText('Open this page in Safari to sign in')).toBeInTheDocument();
    expect(screen.getAllByText(/inside Facebook/).length).toBeGreaterThan(0);
    expect(screen.queryByRole('link', { name: /Google/ })).toBeNull();
    expect(screen.getByRole('link', { name: /Facebook/ })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Open in Chrome' })).toBeNull();
  });

  test('inside Instagram on Android offers Chrome', () => {
    as(UA.facebookAndroid.replace('FB_IAB/FB4A;FBAV/460.0.0.48.109;', 'Instagram 330.0'));
    render(<LoginPage providers={['google']} />);
    expect(screen.getByText('Open this page in Chrome to sign in')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Open in Chrome' }).getAttribute('href')).toMatch(/^intent:\/\/.*package=com\.android\.chrome;end$/);
    expect(screen.queryByRole('link', { name: /Google/ })).toBeNull();
  });

  test('Copy link copies the page address', async () => {
    as(UA.instagram);
    const writeText = vi.fn().mockResolvedValue();
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    render(<LoginPage providers={['google']} />);
    fireEvent.click(screen.getByRole('button', { name: 'Copy link' }));
    expect(writeText).toHaveBeenCalledWith(window.location.href);
    expect(await screen.findByRole('button', { name: 'Link copied' })).toBeInTheDocument();
  });

  test('Copy link stays put when the app blocks copying', async () => {
    as(UA.instagram);
    const writeText = vi.fn().mockRejectedValue(new Error('denied'));
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    render(<LoginPage providers={['google']} />);
    fireEvent.click(screen.getByRole('button', { name: 'Copy link' }));
    await Promise.resolve();
    expect(screen.getByRole('button', { name: 'Copy link' })).toBeInTheDocument();
  });

  test('email and password sign-in stays available', () => {
    as(UA.facebookIos);
    render(<LoginPage providers={['google']} />);
    expect(screen.getByLabelText(/email/i, { selector: 'input' })).toBeInTheDocument();
  });
});
