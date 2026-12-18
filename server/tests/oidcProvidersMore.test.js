// More of lib/oidcProviders: the small refusals around the state cookie and
// the id_token, Yahoo's userinfo call failing, and the corners of the
// Microsoft, Apple and build() paths the main suite leaves.
const oidc = require('../lib/oidcProviders');

const b64 = obj => Buffer.from(JSON.stringify(obj)).toString('base64url');
const jwt = claims => `${b64({ alg: 'none' })}.${b64(claims)}.sig`;
const NOW = Date.parse('2026-12-01T12:00:00Z');
const inAnHour = Math.floor(NOW / 1000) + 3600;

// ─── The state cookie ────────────────────────────────────────────────────────

describe('CookieStateStore', () => {
  function verifyWith(cookie, state, store = new oidc.CookieStateStore('yahoo')) {
    const cleared = [];
    const req = { headers: cookie === undefined ? {} : { cookie }, res: { clearCookie: (n, o) => cleared.push([n, o]) } };
    return new Promise(resolve => store.verify(req, state, {}, (err, ok, info) => resolve({ err, ok, info, cleared })));
  }

  test('only a secure cross-site store is SameSite=None', () => {
    expect(new oidc.CookieStateStore('apple', { crossSite: true, secure: true }).options.sameSite).toBe('none');
    expect(new oidc.CookieStateStore('apple', { crossSite: true, secure: false }).options.sameSite).toBe('lax');
    expect(new oidc.CookieStateStore('yahoo').options).toMatchObject({ sameSite: 'lax', secure: false, path: '/api/auth' });
  });

  test('a cookie part with no "=" is skipped and the right one still found', async () => {
    const out = await verifyWith('junk; oauth_state_yahoo=abc', 'abc');
    expect(out.ok).toBe(true);
    // Cleared whatever happened, without the max-age.
    expect(out.cleared).toEqual([['oauth_state_yahoo', expect.not.objectContaining({ maxAge: expect.anything() })]]);
  });

  test('a cookie value that will not decode is no state at all', async () => {
    const out = await verifyWith('oauth_state_yahoo=%E0%A4%A', '%E0%A4%A');
    expect(out.ok).toBe(false);
    expect(out.info.message).toMatch(/not started here/);
  });

  test('no cookie header, no state, or a state of another length are refused', async () => {
    expect((await verifyWith(undefined, 'abc')).ok).toBe(false);
    expect((await verifyWith('oauth_state_yahoo=abc', '')).ok).toBe(false);
    expect((await verifyWith('oauth_state_yahoo=abc', 'abcd')).ok).toBe(false);
    expect((await verifyWith('other=abc', 'abc')).ok).toBe(false);
  });
});

// ─── The id_token ────────────────────────────────────────────────────────────

describe('checkedClaims', () => {
  const opts = { issuer: 'https://issuer.example', clientId: 'app-1', now: NOW };

  test('no token at all, or not three parts, is no usable token', () => {
    expect(() => oidc.checkedClaims(null, opts)).toThrow('The provider returned no usable id_token');
    expect(() => oidc.checkedClaims('a.b', opts)).toThrow('The provider returned no usable id_token');
  });

  test('three parts whose middle is not JSON cannot be read', () => {
    expect(() => oidc.checkedClaims('a.!!!notjson.c', opts)).toThrow('The provider returned an id_token that could not be read');
  });

  test('an audience list that includes this app is accepted', () => {
    const claims = oidc.checkedClaims(jwt({ iss: opts.issuer, aud: ['other', 'app-1'], sub: 's', exp: inAnHour }), opts);
    expect(claims.sub).toBe('s');
  });

  test('a token naming nobody is refused', () => {
    expect(() => oidc.checkedClaims(jwt({ iss: opts.issuer, aud: 'app-1', exp: inAnHour }), opts))
      .toThrow('The id_token names nobody');
  });

  test('a token with no expiry, or within the minute of slack, is accepted', () => {
    expect(oidc.checkedClaims(jwt({ iss: opts.issuer, aud: 'app-1', sub: 's' }), opts).sub).toBe('s');
    const justGone = Math.floor(NOW / 1000) - 30;
    expect(oidc.checkedClaims(jwt({ iss: opts.issuer, aud: 'app-1', sub: 's', exp: justGone }), opts).sub).toBe('s');
  });
});

// ─── Yahoo ───────────────────────────────────────────────────────────────────

describe('Yahoo', () => {
  const env = { YAHOO_CLIENT_ID: 'y-app', YAHOO_CLIENT_SECRET: 'y-secret' };

  function profileWith(answer) {
    const built = oidc.build('yahoo', { env, serverUrl: 'https://portal.example', secure: true, verify: () => {} });
    built.strategy._oauth2.get = (url, token, cb) => answer(url, token, cb);
    return new Promise(resolve => built.strategy.userProfile('tok', (err, profile) => resolve({ err, profile })));
  }

  test('userinfo that cannot be reached gives an empty profile, not a failure', async () => {
    expect(await profileWith((u, t, cb) => cb(new Error('down')))).toEqual({ err: null, profile: {} });
  });

  test('userinfo that is not JSON gives an empty profile', async () => {
    expect(await profileWith((u, t, cb) => cb(null, '<html>'))).toEqual({ err: null, profile: {} });
  });

  test('userinfo is asked at Yahoo with the access token, and its answer kept', async () => {
    let asked;
    const out = await profileWith((u, t, cb) => { asked = [u, t]; cb(null, '{"email":"a@yahoo.com"}'); });
    expect(asked).toEqual(['https://api.login.yahoo.com/openid/v1/userinfo', 'tok']);
    expect(out.profile).toEqual({ _json: { email: 'a@yahoo.com' } });
  });

  test('the name falls back to given and family names, then the nickname, then nobody', () => {
    const base = { iss: 'https://api.login.yahoo.com/', aud: 'y-app', sub: 9, exp: inAnHour + 10 ** 9 };
    const id = extra => oidc.yahooIdentity({ params: { id_token: jwt({ ...base, ...extra }) }, clientId: 'y-app' });
    expect(id({ given_name: 'Pat', family_name: 'Lane' }).name).toBe('Pat Lane');
    expect(id({ nickname: 'patl' }).name).toBe('patl');
    expect(id({})).toEqual({ id: '9', email: null, emailVerified: false, name: null, photo: null });
    // An address that is not an address is no address.
    expect(id({ email: 'not-an-address', email_verified: true }).email).toBeNull();
  });
});

// ─── Microsoft ───────────────────────────────────────────────────────────────

describe('Microsoft', () => {
  test('a work account with no email claim has no address, whatever preferred_username says', () => {
    const tid = 'contoso-tenant';
    const token = jwt({
      iss: `https://login.microsoftonline.com/${tid}/v2.0`, tid, aud: 'm-app', sub: 'w1',
      preferred_username: 'boss@contoso.example', exp: inAnHour + 10 ** 9,
    });
    expect(oidc.microsoftIdentity({ params: { id_token: token }, clientId: 'm-app' }))
      .toEqual({ id: 'w1', email: null, emailVerified: false, name: null, photo: null });
  });

  test('xms_edov given as 1 counts as the organization owning its domain', () => {
    const tid = 'contoso-tenant';
    const token = jwt({
      iss: `https://login.microsoftonline.com/${tid}/v2.0`, tid, aud: 'm-app', sub: 'w2',
      email: 'jo@contoso.example', xms_edov: 1, name: 'Jo', exp: inAnHour + 10 ** 9,
    });
    expect(oidc.microsoftIdentity({ params: { id_token: token }, clientId: 'm-app' }))
      .toMatchObject({ email: 'jo@contoso.example', emailVerified: true, name: 'Jo' });
  });

  test('a token with no tenant is refused', () => {
    const token = jwt({ iss: 'https://login.microsoftonline.com/undefined/v2.0', aud: 'm-app', sub: 'x' });
    expect(() => oidc.microsoftIdentity({ params: { id_token: token }, clientId: 'm-app' }))
      .toThrow('Unexpected id_token issuer');
  });

  test('always offers the account picker', () => {
    const built = oidc.build('microsoft', {
      env: { MICROSOFT_CLIENT_ID: 'm', MICROSOFT_CLIENT_SECRET: 's' }, serverUrl: 'https://p.example', secure: false, verify: () => {},
    });
    expect(built.strategy.name).toBe('microsoft');
    expect(built.strategy.authorizationParams()).toEqual({ prompt: 'select_account' });
  });
});

// ─── Apple ───────────────────────────────────────────────────────────────────

describe('Apple', () => {
  test('no key at all cannot be read', () => {
    expect(() => oidc.readApplePrivateKey(undefined)).toThrow();
  });

  test('a name with only blank parts, or no name object, is no name', () => {
    expect(oidc.appleNameFrom({ user: { name: { firstName: '  ', lastName: 7 } } })).toBeNull();
    expect(oidc.appleNameFrom({ user: JSON.stringify({ name: 'Pat' }) })).toBeNull();
    expect(oidc.appleNameFrom({ user: { email: 'x@y' } })).toBeNull();
    expect(oidc.appleNameFrom(undefined)).toBeNull();
  });

  test('a long name is cut to 200 characters, and parts are trimmed', () => {
    expect(oidc.appleNameFrom({ user: { name: { firstName: ' Pat ', lastName: 'Lane ' } } })).toBe('Pat Lane');
    expect(oidc.appleNameFrom({ user: { name: { firstName: 'x'.repeat(300) } } })).toHaveLength(200);
  });

  test('an identity with no request body has no name', () => {
    const token = jwt({ iss: 'https://appleid.apple.com', aud: 'a-app', sub: 'apl', email: 'p@q.example', email_verified: 'true', is_private_email: false });
    expect(oidc.appleIdentity({ params: { id_token: token }, clientId: 'a-app' }))
      .toEqual({ id: 'apl', email: 'p@q.example', emailVerified: true, privateRelay: false, name: null, photo: null });
  });
});

// ─── build ───────────────────────────────────────────────────────────────────

describe('build', () => {
  test('a provider it does not know builds nothing', () => {
    expect(oidc.build('myspace', { env: {}, serverUrl: 'https://p.example', secure: true, verify: () => {} })).toBeNull();
  });

  test('configured() reads process.env when given nothing', () => {
    const saved = { ...process.env };
    try {
      for (const k of Object.keys(process.env)) if (/^(YAHOO|MICROSOFT|APPLE)_/.test(k)) delete process.env[k];
      process.env.YAHOO_CLIENT_ID = 'y';
      process.env.YAHOO_CLIENT_SECRET = 's';
      expect(oidc.configured()).toEqual(['yahoo']);
    } finally {
      for (const k of Object.keys(process.env)) if (!(k in saved)) delete process.env[k];
      Object.assign(process.env, saved);
    }
  });
});
