// ─── Letting a guest onto Capshaw_Members ─────────────────────────────────────
//
// The guest network uses UniFi's "External Portal Server" sign-in: a phone that
// joins Capshaw_Members is sent to this site's welcome page (routes/guestWifi.js)
// with its own MAC address in the `id` query parameter. When the guest taps
// Connect, this module asks the UniFi Network Integration API to let that one
// device on:
//
//   1. GET  {base}/v1/sites/{siteId}/clients?filter=macAddress.eq('<mac>')
//   2. POST {base}/v1/sites/{siteId}/clients/{clientId}/actions
//          { "action": "AUTHORIZE_GUEST_ACCESS", ... }
//
// (UI's article "External Hotspot API for Authorization Clients".)
//
// The API lives on the church's console. This portal runs on a droplet, so the
// usual base URL is UI's Site Manager cloud relay, which forwards to the
// console without opening a port at the church:
//
//   https://api.ui.com/v1/connector/consoles/<console id>/proxy/network/integration
//
// A portal on the church's own network can use the console directly instead:
//
//   https://<console address>/proxy/network/integration
//
// Everything that identifies or unlocks the console comes from the environment
// and never from the code: the repository is public.

const MAC_RE = /^[0-9a-f]{2}([:-]?[0-9a-f]{2}){5}$/i;
const REQUEST_TIMEOUT_MS = 10000;
// How long a guest stays on before the welcome page asks again: 60 days, so
// a regular sees it about every two months. UNIFI_GUEST_MINUTES overrides it.
const DEFAULT_GUEST_MINUTES = 60 * 24 * 60;

class GuestWifiError extends Error {
  constructor(message, { status, code } = {}) {
    super(message);
    this.name = 'GuestWifiError';
    this.status = status;
    this.code = code;
  }
}

function config(env = process.env) {
  const base = (env.UNIFI_API_BASE || '').trim().replace(/\/+$/, '');
  const apiKey = (env.UNIFI_API_KEY || '').trim();
  const siteId = (env.UNIFI_SITE_ID || '').trim();
  const minutes = Number.parseInt(env.UNIFI_GUEST_MINUTES, 10);
  return {
    base,
    apiKey,
    siteId,
    minutes: Number.isInteger(minutes) && minutes >= 1 && minutes <= 1000000 ? minutes : DEFAULT_GUEST_MINUTES,
    configured: Boolean(base && apiKey),
  };
}

// UniFi hands the MAC over as it likes (aa:bb:…, AA-BB-…, aabb…). The API's
// filter wants lower case with colons.
function normaliseMac(value) {
  if (typeof value !== 'string') return null;
  const v = value.trim();
  if (!MAC_RE.test(v)) return null;
  const hex = v.replace(/[:-]/g, '').toLowerCase();
  return hex.match(/../g).join(':');
}

async function call(cfg, method, path, body, fetchImpl) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  let res;
  try {
    res = await fetchImpl(`${cfg.base}${path}`, {
      method,
      headers: {
        'X-API-KEY': cfg.apiKey,
        Accept: 'application/json',
        ...(body ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
      signal: controller.signal,
    });
  } catch (err) {
    throw new GuestWifiError(`UniFi did not answer (${err.name === 'AbortError' ? 'timed out' : err.message})`, { code: 'unreachable' });
  } finally {
    clearTimeout(timer);
  }
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = null; }
  if (!res.ok) {
    throw new GuestWifiError(`UniFi answered ${res.status} to ${method} ${path.split('?')[0]}`, { status: res.status, code: 'api' });
  }
  return data;
}

// Integration API lists come back as { data: [...] }; accept a bare array too.
function listOf(data) {
  if (Array.isArray(data)) return data;
  if (data && Array.isArray(data.data)) return data.data;
  return [];
}

async function resolveSiteId(cfg, fetchImpl) {
  if (cfg.siteId) return cfg.siteId;
  const sites = listOf(await call(cfg, 'GET', '/v1/sites', null, fetchImpl));
  if (sites.length === 1 && sites[0].id) return sites[0].id;
  throw new GuestWifiError(
    sites.length ? 'The console has more than one site; set UNIFI_SITE_ID' : 'The console listed no sites',
    { code: 'site' }
  );
}

async function authorizeGuest(macInput, { env = process.env, fetchImpl = globalThis.fetch } = {}) {
  const cfg = config(env);
  if (!cfg.configured) throw new GuestWifiError('Guest WiFi sign-in is not set up', { code: 'not_configured' });
  const mac = normaliseMac(macInput);
  if (!mac) throw new GuestWifiError('That device address does not look right', { code: 'bad_mac' });

  const siteId = await resolveSiteId(cfg, fetchImpl);
  const filter = encodeURIComponent(`macAddress.eq('${mac}')`);
  const clients = listOf(await call(cfg, 'GET', `/v1/sites/${encodeURIComponent(siteId)}/clients?filter=${filter}`, null, fetchImpl));
  const client = clients.find((c) => normaliseMac(c.macAddress) === mac) || clients[0];
  if (!client || !client.id) {
    throw new GuestWifiError('That device is not connected to the network', { code: 'no_client' });
  }

  const action = { action: 'AUTHORIZE_GUEST_ACCESS', timeLimitMinutes: cfg.minutes };
  await call(cfg, 'POST', `/v1/sites/${encodeURIComponent(siteId)}/clients/${encodeURIComponent(client.id)}/actions`, action, fetchImpl);
  return { mac, clientId: client.id };
}

module.exports = { authorizeGuest, normaliseMac, config, GuestWifiError, DEFAULT_GUEST_MINUTES };
