# Guest WiFi

[← Back to the README](../README.md) · [All guides](README.md)

The welcome page a guest sees after joining **Capshaw_Members** at the
building, served by the portal for UniFi's **External Portal Server** sign-in.

## The two networks

| Network | Security | Welcome page |
|---|---|---|
| `Capshaw_AV` | WPA2/WPA3 with a password | None. Hotspot Mode stays off |
| `Capshaw_Members` | Open, no password | This page. A device is let on for 60 days, then sees it again |

## What the guest sees

A phone that joins Capshaw_Members opens its sign-in sheet on this page: the
church name, the network it joined, the Philippians 4:8 line ("Whatsoever
things are pure, lovely and of good report, browse on these things"), a box to
agree to use the network kindly and a **Connect** button. Connect lets that one
device on for 60 days (`UNIFI_GUEST_MINUTES` changes it) and the page says
"You're connected." After that the same phone sees the page again.

The page is plain HTML with no script, because a sign-in sheet is a cut-down
browser and the phone is not online yet. It needs no portal account and lives
outside `/api`:

| Address | What it is |
|---|---|
| `/guest/s/<site>/` | Where UniFi sends the phone, with `id` (the device's MAC), `ap`, `ssid` and `url` |
| `/guest` | The same page, for checking how it looks |
| `POST /guest/connect` | The Connect button |

## How a device gets on

`server/lib/guestWifi.js` makes two calls to the UniFi Network Integration API,
as UI's article *External Hotspot API for Authorization Clients* describes:

1. `GET /v1/sites/{siteId}/clients?filter=macAddress.eq('<mac>')` to find the
   device.
2. `POST /v1/sites/{siteId}/clients/{clientId}/actions` with
   `{"action":"AUTHORIZE_GUEST_ACCESS","timeLimitMinutes":86400}`, which is 60
   days. The time limit is sent with each guest, so it wins over the site's
   own default.

That API runs on the church's console, and the portal runs on the droplet. UI's
Site Manager API has a relay that forwards a request to a console, so the
droplet can reach it without opening a port at the church:

```
https://api.ui.com/v1/connector/consoles/<console id>/proxy/network/integration
```

A copy of the portal on the church's own network could call the console
directly instead, at `https://<console address>/proxy/network/integration`.

The relay needs console firmware 5.0.3 or newer and allows 100 requests a
minute per console. Each Connect uses two (three if `UNIFI_SITE_ID` is unset).

## Setting it up

Nothing here changes until these steps are done. The page answers "not switched
on yet" while `UNIFI_API_BASE` or `UNIFI_API_KEY` is empty.

1. **API key.** At unifi.ui.com, make a Site Manager API key. Find the console's
   id with `GET https://api.ui.com/v1/hosts` (header `X-API-Key`).
2. **Environment.** In the droplet's `.env`:

   ```bash
   UNIFI_API_BASE=https://api.ui.com/v1/connector/consoles/<console id>/proxy/network/integration
   UNIFI_API_KEY=<the Site Manager key>
   UNIFI_SITE_ID=          # optional: found automatically when there is one site
   UNIFI_GUEST_MINUTES=    # optional: how long a guest stays on; 86400 (60 days) when empty
   ```

   Check the base before going further: `curl -H "X-API-Key: <key>"
   "$UNIFI_API_BASE/v1/sites"` should list the site. If it does not, try the
   base without `/proxy` in it.
3. **UniFi.** In **Settings › WiFi**:
   - `Capshaw_AV`: security WPA2/WPA3 with its password, and **Hotspot Mode**
     (under Advanced › Connectivity Options) off.
   - `Capshaw_Members`: security **Open**, and **Hotspot Mode** on. UI also
     suggests OWE for an open guest network; leave it off unless a test phone
     still gets the welcome page with it on.

   Then in **Clients › Hotspot › Landing Page** (or **Client Devices**) choose
   **External Portal Server** under **Authentication Methods** and enter the
   droplet's address. Hotspot settings are per site, so only networks with
   Hotspot Mode on use this page.
4. **Let guests reach the page first.** In the hotspot's settings, add the
   droplet's IP address (and `capshaw.jblairkiel.com`) to the addresses a guest
   may reach before signing in. Without it the sign-in sheet cannot load the
   page.
5. **nginx.** Setup guides for other portals enter the external portal as an
   IP address, and UniFi sends the phone to plain HTTP at that address. If
   UniFi will not take the portal's https address, add a server for the bare IP
   that passes only `/guest/` on to the real site:

   ```nginx
   server {
       listen 80 default_server;
       server_name _;
       location /guest/ { return 302 https://capshaw.jblairkiel.com$request_uri; }
       location / { return 444; }
   }
   ```

6. **Test.** On a phone, forget Capshaw_Members, join again, tick the box and
   tap Connect. Then join Capshaw_AV: it should ask only for the password.

## Things to know

- Every guest arrives from the church's one public address, so the Connect
  limit (300 per 15 minutes) is for the whole building, not per person.
- Connect lets on whichever device address the form names, as long as the
  console can see that device. That is the same promise as a click-through
  page; it is not a password.
- The keys are only ever read from the environment: the repository is public.
