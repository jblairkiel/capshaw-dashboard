import { useState } from 'react';
import { PROVIDER_ORDER, PROVIDER_NAMES, namesOf } from '../lib/signInProviders';
import ProviderIcon from './ProviderIcon';
import { inAppBrowser, isAndroid, openInChromeHref } from '../lib/inAppBrowser';

const AUTH_ERROR_MESSAGES = {
  google:   'Google sign-in failed. Please try again.',
  facebook: 'Facebook sign-in failed. Please try again.',
  yahoo:    'Yahoo sign-in failed. Please try again.',
  microsoft: 'Microsoft sign-in failed. Please try again.',
  apple:    'Apple sign-in failed. Please try again.',
  // A Google, Facebook, Yahoo, Microsoft or Apple sign-in whose address an account here already has.
  // It is joined to that account only once an admin confirms it is the same
  // person, so nothing went wrong — it is waiting.
  link_pending:
    'You already have an account with this email address. To keep it safe, an admin will confirm this sign-in is you before it can be used — we have emailed you about it. Until then, please sign in the way you did before.',
  link_declined:
    'This sign-in was not joined to the account with its email address. Please sign in the way you did before, or contact the church office.',
};

const AUTH_ERROR_TONES = { link_pending: 'warn' };

// Where the confirmation link in the email lands. The API redirects back here
// carrying the outcome, so this is the one place that explains it.
const VERIFY_MESSAGES = {
  '1':       'Your email address is confirmed and your account is ready. Please sign in.',
  // A Google or Facebook account that came without an address, adding one.
  'added':   'Your email address is confirmed and added to your account. Please sign in.',
  'pending': 'Thank you — your email address is confirmed. An admin still has to approve your account, and you will get an email from us the moment they do. You can sign in now to see who to contact if you would like it sooner.',
};

const VERIFY_ERROR_MESSAGES = {
  taken:   'That email address now belongs to another account here, so it was not added. Please sign in and try a different one, or contact the church office.',
  missing: 'That confirmation link was incomplete. Please open the link in the email again, or ask for a new one below.',
  invalid: 'That confirmation link is no longer valid. It may already have been used — try signing in, or ask for a new link below.',
  expired: 'That confirmation link has expired. Ask for a new one below and we will send another.',
};

const MIN_PASSWORD_LENGTH = 10;

// ─── Small shared pieces ──────────────────────────────────────────────────────

function Banner({ tone, children }) {
  const tones = {
    error:   'bg-red-50 border-red-200 text-red-700',
    warn:    'bg-amber-50 border-amber-200 text-amber-800',
    success: 'bg-green-50 border-green-200 text-green-800',
  };
  return (
    <div role="status" className={`mb-4 rounded-xl border px-4 py-3 text-sm text-center ${tones[tone]}`}>
      {children}
    </div>
  );
}

function Field({ id, label, hint, ...props }) {
  return (
    <div>
      <label htmlFor={id} className="block text-xs font-medium text-gray-600 mb-1">{label}</label>
      <input
        id={id}
        name={id}
        className="w-full px-3 py-2.5 rounded-xl border border-gray-200 text-sm text-gray-800 focus:outline-none focus:ring-1 focus:ring-church-gold focus:border-church-gold"
        {...props}
      />
      {hint && <p className="text-xs text-gray-400 mt-1">{hint}</p>}
    </div>
  );
}

// Only the providers the server has credentials for: a button for one that is
// not set up would lead nowhere.
function ProviderButtons({ providers }) {
  return (
    <div className="space-y-3">
      {providers.map(provider => (
        <a
          key={provider}
          href={`/api/auth/${provider}`}
          className="flex items-center justify-center gap-3 w-full px-4 py-3 rounded-xl border border-gray-200 bg-white hover:bg-gray-50 transition-colors text-gray-700 font-medium text-sm shadow-sm"
        >
          <ProviderIcon provider={provider} />
          Sign in with {PROVIDER_NAMES[provider]}
        </a>
      ))}
    </div>
  );
}

function Divider({ children }) {
  return (
    <div className="flex items-center gap-3 my-5">
      <span className="h-px bg-gray-200 flex-1" />
      <span className="text-xs text-gray-400 uppercase tracking-wide">{children}</span>
      <span className="h-px bg-gray-200 flex-1" />
    </div>
  );
}

// ─── Opened inside Facebook, Instagram and the like ───────────────────────────

function InAppBrowserNotice({ app }) {
  const [copied, setCopied] = useState(false);
  const android = isAndroid();
  async function copy() {
    try {
      await navigator.clipboard.writeText(window.location.href);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  }
  return (
    <div role="status" className="mb-4 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
      <p className="font-semibold">Open this page in {android ? 'Chrome' : 'Safari'} to sign in</p>
      <p className="mt-1">
        You opened it inside {app}. Google sign-in doesn&rsquo;t work here, and any sign-in here stays
        inside {app}. {android
          ? <>Tap Open in Chrome below, or the &#8942; menu at the top and choose Open in browser.</>
          : <>Tap the &bull;&bull;&bull; or share button in {app} and choose Open in browser or Open in Safari.</>}
      </p>
      <div className="mt-3 flex flex-wrap gap-2">
        {android && (
          <a href={openInChromeHref(window.location.href)} className="btn-primary text-sm px-4 py-2.5">Open in Chrome</a>
        )}
        <button type="button" onClick={copy} className="rounded-lg border border-amber-300 bg-white px-4 py-2.5 text-sm font-medium text-amber-900">
          {copied ? 'Link copied' : 'Copy link'}
        </button>
      </div>
    </div>
  );
}

// ─── Sign in with an email address and password ───────────────────────────────

function SignInForm({ onSignedIn, onForgot }) {
  const [email, setEmail]       = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy]         = useState(false);
  const [error, setError]       = useState('');
  // 'email_unverified' means the confirmation link has not been answered, so
  // offer to send it again rather than leaving them stuck.
  const [code, setCode]         = useState('');
  const [resent, setResent]     = useState('');

  async function submit(e) {
    e.preventDefault();
    setBusy(true);
    setError('');
    setCode('');
    setResent('');

    try {
      const res  = await fetch('/api/auth/login', {
        method:      'POST',
        headers:     { 'Content-Type': 'application/json' },
        credentials: 'include',
        body:        JSON.stringify({ email, password }),
      });
      const json = await res.json().catch(() => ({}));

      if (json.success && json.user) return onSignedIn(json.user);
      setCode(json.code || '');
      setError(json.error || 'Sign-in failed. Please try again.');
    } catch {
      setError('We could not reach the portal just now. Please try again.');
    } finally {
      setBusy(false);
    }
  }

  async function resend() {
    setResent('');
    const res  = await fetch('/api/auth/resend-verification', {
      method:  'POST',
      headers: { 'Content-Type': 'application/json' },
      body:    JSON.stringify({ email }),
    }).catch(() => null);
    const json = await res?.json().catch(() => ({})) ?? {};
    setResent(json.message || 'If we can use that address, another confirmation email is on its way.');
  }

  return (
    <form onSubmit={submit} className="space-y-4" noValidate>
      {error && (
        <div role="alert" className="rounded-xl bg-red-50 border border-red-200 px-4 py-3 text-sm text-red-700">
          {error}
          {code === 'email_unverified' && (
            <button
              type="button"
              onClick={resend}
              className="block mt-2 underline text-red-800 hover:text-red-900"
            >
              Send the confirmation email again
            </button>
          )}
        </div>
      )}
      {resent && <Banner tone="success">{resent}</Banner>}

      <Field
        id="signin-email"
        label="Email address"
        type="email"
        autoComplete="username"
        required
        value={email}
        onChange={e => setEmail(e.target.value)}
      />
      <Field
        id="signin-password"
        label="Password"
        type="password"
        autoComplete="current-password"
        required
        value={password}
        onChange={e => setPassword(e.target.value)}
      />
      <div className="-mt-2 text-right">
        <button type="button" onClick={() => onForgot(email)} className="text-xs text-church-gold hover:text-church-navy">
          Forgot your password?
        </button>
      </div>

      <button type="submit" disabled={busy} className="btn-primary w-full text-sm py-2.5 disabled:opacity-60">
        {busy ? 'Signing in…' : 'Sign in'}
      </button>
    </form>
  );
}

// ─── Forgot your password ─────────────────────────────────────────────────────

async function post(url, body) {
  try {
    const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    return await res.json().catch(() => ({}));
  } catch {
    return { error: 'We could not reach the portal just now. Please try again.' };
  }
}

function ForgotForm({ initialEmail, onBack }) {
  const [email, setEmail] = useState(initialEmail || '');
  const [busy, setBusy]   = useState(false);
  const [error, setError] = useState('');
  const [sent, setSent]   = useState('');

  async function submit(e) {
    e.preventDefault();
    setBusy(true); setError('');
    const json = await post('/api/auth/forgot-password', { email });
    setBusy(false);
    if (json.success) setSent(json.message);
    else setError(json.error || 'Something went wrong. Please try again.');
  }

  if (sent) {
    return (
      <div className="text-center space-y-4">
        <h2 className="font-semibold text-church-navy">Check your email</h2>
        <p className="text-sm text-gray-600">{sent}</p>
        <p className="text-xs text-gray-500">The link works once, for an hour. If you sign in with Google or Facebook, the email says so instead — there is no password to reset.</p>
        <button type="button" onClick={onBack} className="text-sm text-church-gold hover:text-church-navy">Back to sign in</button>
      </div>
    );
  }

  return (
    <form onSubmit={submit} className="space-y-4" noValidate>
      <p className="text-sm text-gray-600 text-center">
        Type the email address you sign in with and we will send you a link to choose a new password.
      </p>
      {error && <div role="alert" className="rounded-xl bg-red-50 border border-red-200 px-4 py-3 text-sm text-red-700">{error}</div>}
      <Field id="forgot-email" label="Email address" type="email" autoComplete="username" required
        value={email} onChange={e => setEmail(e.target.value)} />
      <button type="submit" disabled={busy || !email.trim()} className="btn-primary w-full text-sm py-2.5 disabled:opacity-60">
        {busy ? 'Sending…' : 'Email me a link'}
      </button>
      <p className="text-center text-sm">
        <button type="button" onClick={onBack} className="text-church-gold hover:text-church-navy">Back to sign in</button>
      </p>
    </form>
  );
}

// ─── Choose a new password (from the emailed link) ────────────────────────────

function ResetForm({ token, onDone, onAskAgain }) {
  const [form, setForm]   = useState({ password: '', confirm: '' });
  const [busy, setBusy]   = useState(false);
  const [error, setError] = useState('');
  const [dead, setDead]   = useState(false);

  async function submit(e) {
    e.preventDefault();
    setError('');
    if (form.password !== form.confirm) return setError('Those two passwords are not the same.');
    if (form.password.length < MIN_PASSWORD_LENGTH) {
      return setError(`Please use a password of at least ${MIN_PASSWORD_LENGTH} characters.`);
    }
    setBusy(true);
    const json = await post('/api/auth/reset-password', { token, password: form.password });
    setBusy(false);
    if (json.success) return onDone(json.message);
    setDead(json.code === 'reset_invalid');
    setError(json.error || 'Something went wrong. Please try again.');
  }

  return (
    <form onSubmit={submit} className="space-y-4" noValidate>
      <h2 className="font-semibold text-church-navy text-center">Choose a new password</h2>
      {error && (
        <div role="alert" className="rounded-xl bg-red-50 border border-red-200 px-4 py-3 text-sm text-red-700">
          {error}
          {dead && (
            <button type="button" onClick={onAskAgain} className="block mt-2 underline text-red-800 hover:text-red-900">
              Send me a new link
            </button>
          )}
        </div>
      )}
      <Field id="reset-password" label="New password" type="password" autoComplete="new-password" required
        value={form.password} onChange={e => setForm(f => ({ ...f, password: e.target.value }))}
        hint={`At least ${MIN_PASSWORD_LENGTH} characters. A few ordinary words together make a good one.`} />
      <Field id="reset-confirm" label="New password again" type="password" autoComplete="new-password" required
        value={form.confirm} onChange={e => setForm(f => ({ ...f, confirm: e.target.value }))} />
      <button type="submit" disabled={busy} className="btn-primary w-full text-sm py-2.5 disabled:opacity-60">
        {busy ? 'Saving…' : 'Save my new password'}
      </button>
    </form>
  );
}

// ─── Create an account ────────────────────────────────────────────────────────

function RegisterForm({ onRegistered }) {
  const [form, setForm]   = useState({ name: '', email: '', password: '', confirm: '' });
  const [busy, setBusy]   = useState(false);
  const [error, setError] = useState('');

  const set = field => e => setForm(f => ({ ...f, [field]: e.target.value }));

  async function submit(e) {
    e.preventDefault();
    setError('');

    // Checked here purely so the mistake is caught before a round trip; the
    // API decides what a password has to be.
    if (form.password !== form.confirm) {
      return setError('Those two passwords are not the same.');
    }
    if (form.password.length < MIN_PASSWORD_LENGTH) {
      return setError(`Please use a password of at least ${MIN_PASSWORD_LENGTH} characters.`);
    }

    setBusy(true);
    try {
      const res  = await fetch('/api/auth/register', {
        method:  'POST',
        headers: { 'Content-Type': 'application/json' },
        body:    JSON.stringify({ name: form.name, email: form.email, password: form.password }),
      });
      const json = await res.json().catch(() => ({}));

      if (json.success) return onRegistered(json.message);
      setError(json.error || 'We could not create that account. Please try again.');
    } catch {
      setError('We could not reach the portal just now. Please try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="space-y-4" noValidate>
      {error && (
        <div role="alert" className="rounded-xl bg-red-50 border border-red-200 px-4 py-3 text-sm text-red-700">
          {error}
        </div>
      )}

      <Field
        id="register-name"
        label="Your name"
        type="text"
        autoComplete="name"
        required
        value={form.name}
        onChange={set('name')}
        hint="The name our church family would know you by."
      />
      <Field
        id="register-email"
        label="Email address"
        type="email"
        autoComplete="username"
        required
        value={form.email}
        onChange={set('email')}
      />
      <Field
        id="register-password"
        label="Password"
        type="password"
        autoComplete="new-password"
        required
        value={form.password}
        onChange={set('password')}
        hint={`At least ${MIN_PASSWORD_LENGTH} characters. A few ordinary words together make a good one.`}
      />
      <Field
        id="register-confirm"
        label="Password again"
        type="password"
        autoComplete="new-password"
        required
        value={form.confirm}
        onChange={set('confirm')}
      />

      <p className="text-xs text-gray-500 leading-relaxed">
        Two things happen after this. You confirm your email address by opening the link we
        send you, and then someone in the church office approves your account and connects it
        to your entry in the member directory. You will not be able to sign in until both are
        done — we will email you when they are.
      </p>

      <button type="submit" disabled={busy} className="btn-primary w-full text-sm py-2.5 disabled:opacity-60">
        {busy ? 'Creating your account…' : 'Create my account'}
      </button>
    </form>
  );
}

// ─── The page ─────────────────────────────────────────────────────────────────

export default function LoginPage({ authError, verified, verifyError, resetToken, providers: configured = [], onSignedIn = () => {} }) {
  // The ones this page has a button for, in the order it shows them.
  // Inside Facebook, Instagram and the like Google refuses to sign anybody
  // in, so its button is left out there (InAppBrowserNotice explains).
  const inApp = inAppBrowser();
  const providers = PROVIDER_ORDER.filter(p => configured.includes(p) && !(inApp && p === 'google'));
  // 'signin' | 'register' | 'forgot' | 'reset'
  const [mode, setMode]         = useState(resetToken ? 'reset' : 'signin');
  const [registered, setRegistered] = useState('');
  const [forgotEmail, setForgotEmail] = useState('');
  const [passwordChanged, setPasswordChanged] = useState('');

  // Once the link has been used, take the token out of the address bar so it
  // is not left in the browser's history.
  function leaveReset(next, message = '') {
    if (resetToken) window.history.replaceState(null, '', window.location.pathname);
    setPasswordChanged(message);
    setMode(next);
  }

  return (
    <div className="min-h-screen bg-church-cream flex flex-col items-center justify-center px-4 py-10">
      <div className="w-full max-w-sm">

        {/* Logo / header */}
        <div className="text-center mb-8">
          <div className="w-16 h-16 bg-church-navy rounded-2xl flex items-center justify-center mx-auto mb-4">
            <svg className="w-9 h-9 text-church-gold" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5}
                d="M12 2L2 7l10 5 10-5-10-5zM2 17l10 5 10-5M2 12l10 5 10-5" />
            </svg>
          </div>
          <h1 className="text-2xl font-bold text-church-navy" style={{ fontFamily: 'Georgia, serif' }}>
            Capshaw Church of Christ
          </h1>
          <p className="text-gray-500 text-sm mt-1">Member Portal</p>
        </div>

        {inApp && <InAppBrowserNotice app={inApp} />}

        {authError && (
          <Banner tone={Object.hasOwn(AUTH_ERROR_TONES, authError) ? AUTH_ERROR_TONES[authError] : 'error'}>
            {Object.hasOwn(AUTH_ERROR_MESSAGES, authError) ? AUTH_ERROR_MESSAGES[authError] : 'Sign-in failed. Please try again.'}
          </Banner>
        )}
        {verified && VERIFY_MESSAGES[verified] && (
          <Banner tone="success">{VERIFY_MESSAGES[verified]}</Banner>
        )}
        {verifyError && (
          <Banner tone="warn">
            {VERIFY_ERROR_MESSAGES[verifyError] ?? 'That confirmation link did not work. Please ask for a new one below.'}
          </Banner>
        )}

        {passwordChanged && <Banner tone="success">{passwordChanged}</Banner>}

        <div className="bg-white rounded-2xl shadow-lg border border-gray-100 p-8">
          {mode === 'reset' ? (
            <ResetForm token={resetToken} onDone={msg => leaveReset('signin', msg)} onAskAgain={() => leaveReset('forgot')} />
          ) : mode === 'forgot' ? (
            <ForgotForm initialEmail={forgotEmail} onBack={() => setMode('signin')} />
          ) : registered ? (
            <div className="text-center space-y-4">
              <h2 className="font-semibold text-church-navy">Check your email</h2>
              <p className="text-sm text-gray-600">{registered}</p>
              <p className="text-xs text-gray-500">
                Once you have opened that link, the church office is told you are waiting. They
                will approve your account and connect it to the member directory, and we will
                email you when you can sign in.
              </p>
              <button
                type="button"
                onClick={() => { setRegistered(''); setMode('signin'); }}
                className="text-sm text-church-gold hover:text-church-navy"
              >
                Back to sign in
              </button>
            </div>
          ) : (
            <>
              <p className="text-center text-sm text-gray-600 mb-6">
                {mode === 'signin'
                  ? <>Welcome home. Sign in to see this Sunday&rsquo;s service, our calendar, and everything else our church family shares here.</>
                  : <>New here? Create an account and the church office will get you connected.</>
                }
              </p>

              {/* Google, Facebook and the rest come first: they are the way in we recommend. */}
              {providers.length > 0 && (
                <>
                  <ProviderButtons providers={providers} />
                  <p className="text-xs text-gray-500 text-center mt-3 leading-relaxed">
                    Signing in with {namesOf(providers)} is the safer
                    choice: {providers.length > 1 ? 'they check' : 'it checks'} your password, so this
                    site never sees or stores it.
                  </p>

                  <Divider>or use an email address</Divider>
                </>
              )}

              {mode === 'signin'
                ? <SignInForm onSignedIn={onSignedIn} onForgot={email => { setForgotEmail(email); setPasswordChanged(''); setMode('forgot'); }} />
                : <RegisterForm onRegistered={setRegistered} />
              }

              <p className="text-center text-sm text-gray-500 mt-5">
                {mode === 'signin' ? (
                  <>
                    Don&rsquo;t have an account?{' '}
                    <button type="button" onClick={() => setMode('register')} className="text-church-gold hover:text-church-navy font-medium">
                      Create one
                    </button>
                  </>
                ) : (
                  <>
                    Already have an account?{' '}
                    <button type="button" onClick={() => setMode('signin')} className="text-church-gold hover:text-church-navy font-medium">
                      Sign in
                    </button>
                  </>
                )}
              </p>
            </>
          )}
        </div>

        <p className="text-center text-xs text-gray-400 mt-6">
          This portal is for members and friends of Capshaw Church of Christ.<br />
          New to us? Create an account and the church office will confirm you shortly.
        </p>

        <p className="text-center text-xs text-gray-400 mt-4">
          8941 Wall Triana Hwy &bull; Harvest, AL
        </p>
        <p className="text-center text-xs mt-2">
          <a href="/privacy.html" className="text-gray-400 underline hover:text-church-navy">Privacy policy</a>
          <span className="text-gray-400">{' '}&bull;{' '}</span>
          <a href="/terms.html" className="text-gray-400 underline hover:text-church-navy">Terms of service</a>
        </p>
      </div>
    </div>
  );
}
