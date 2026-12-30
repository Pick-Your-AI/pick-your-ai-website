# DNS, SSL, redirects and caching

State verified on 2026-10-16, except where a later date is given. **Change nothing here without recording the before and after state in this file.**

## Domain and DNS

- Registrar: GoDaddy.com, LLC (RDAP). Registered 2026-10-16, expires 2028-10-16. The domain is **not** in the GoDaddy account that holds the hosting. It is registered elsewhere at GoDaddy.
- Nameservers: Cloudflare (`arya.ns.cloudflare.com`, `bart.ns.cloudflare.com`; verified 2026-12-10). The zone `pickyour.ai` is on the Free plan and lives in the domain owner's Cloudflare account (account name kept out of this public repo).
- Web records:

| Name | Type | Content | Proxy |
|---|---|---|---|
| `pickyour.ai` | A | GoDaddy origin (address kept out of this public repo; see `GODADDY_HOST` in [environment-variables.md](environment-variables.md)) | Proxied |
| `www.pickyour.ai` | CNAME | `pickyour.ai` | Proxied |
| `bridge.pickyour.ai` | Worker custom domain | Discord-GitHub bridge Worker ([`pick-your-ai-worker-discord-bridge`](https://github.com/Pick-Your-AI/pick-your-ai-worker-discord-bridge), a private repository) | Proxied |
| `_dmarc.pickyour.ai` | TXT | `v=DMARC1; p=quarantine; …` | DNS only |

`bridge.pickyour.ai`, changed 2026-12-14:

- **Before:** no `bridge` record. The bridge was reachable only at its `workers.dev` address (`pick-your-ai-discord-bridge.completedottech.workers.dev`), which the CSP allowed from 2026-12-10 ([#403](https://github.com/Pick-Your-AI/pick-your-ai-website/pull/403)).
- **After:** a Cloudflare Worker custom domain in the `pickyour.ai` zone serves the bridge. Cloudflare creates and manages the record for the Worker, so edit it from the Worker's settings rather than as a plain DNS record. The site reads the Team page list from `https://bridge.pickyour.ai/team.json` (`VITE_TEAM_API_URL`, see [environment-variables.md](environment-variables.md)).
- **Why:** the bridge moved to the Pick Your AI Cloudflare account under the project's own domain. The site switched to it in [#433](https://github.com/Pick-Your-AI/pick-your-ai-website/pull/433).
- **Source:** issue [#436](https://github.com/Pick-Your-AI/pick-your-ai-website/issues/436) and PR [#433](https://github.com/Pick-Your-AI/pick-your-ai-website/pull/433). Recorded 2026-12-16 without re-reading the Cloudflare dashboard, so confirm the record type there at the next DNS check.

The zone also holds mail records (MX, SPF, DKIM, DMARC and `mail.pickyour.ai`; seen 2026-12-10). Leave those alone in any web change.

## TLS

| Hop | Certificate | Notes |
|---|---|---|
| Browser → Cloudflare | Cloudflare Universal SSL, `*.pickyour.ai, pickyour.ai` (Let's Encrypt), expires 2027-01-14, auto-renews | Minimum TLS 1.2, TLS 1.3 on |
| Cloudflare → origin | cPanel AutoSSL (Let's Encrypt), `pickyour.ai, www.pickyour.ai`, expires 2027-01-14, auto-renews | Zone SSL mode is **Full** (read 2026-12-17; also read as **Full** on 2026-12-09, vs **Full (strict)** recorded on 2026-10-16). **Full** encrypts to the origin without validating the certificate, so an expired AutoSSL certificate will not trigger a 526 at the edge. |

The table above predates the `bridge` record (2026-12-14) and is out of date. Automated review of [#461](https://github.com/Pick-Your-AI/pick-your-ai-website/pull/461) reported on 2026-12-16 that `pickyour.ai` and `bridge.pickyour.ai` now get a Google Trust Services certificate (`pickyour.ai, bridge.pickyour.ai, *.bridge.pickyour.ai`, expires 2027-02-12) and `www.pickyour.ai` gets the Let's Encrypt `*.pickyour.ai` wildcard (expires 2027-03-07). Those values were not re-read for this file, so replace the browser row with one row per hostname group from a fresh probe: `openssl s_client -connect <host>:443 -servername <host> </dev/null | openssl x509 -noout -issuer -dates -ext subjectAltName`.

AutoSSL renews through `/.well-known/` in the docroot. The `.htaccess` never rewrites or redirects `/.well-known/`, and deploys never modify it.

## Redirects

| Request | Handled by | Result |
|---|---|---|
| `http://…` | Cloudflare "Always Use HTTPS" (on) | 301 → `https://…` |
| `https://www.pickyour.ai/…` | origin `.htaccess` | 301 → `https://pickyour.ai/…` (path and query kept) |
| anything that reaches the origin without Cloudflare | origin `.htaccess` origin lock | 403 (`/.well-known/` and `/cgi-bin/` exempt) |

The `pickyour.ai` zone has no Redirect Rules. The alias domains do: see below.

## Alias domains: `pickyour.si` and `pickyoursi.com`

Added 2026-12-10. Both domains send visitors to the matching page on `pickyour.ai`, which stays the only canonical host.

| Request (the same for `pickyoursi.com`) | Result |
|---|---|
| `pickyour.si/…`, `www.pickyour.si/…` | 301 → `https://pickyour.ai/…` (path and query kept) |
| `<name>.pickyour.si/…` | 301 → `https://<name>.pickyour.ai/…` (path and query kept) |

- **Before:** registered at GoDaddy on 2026-12-09, parked on GoDaddy nameservers, no working HTTPS.
- **After:** each domain is its own Cloudflare zone in the same account as `pickyour.ai`, on `arya.ns.cloudflare.com` and `bart.ns.cloudflare.com`. Universal SSL covers the apex and one level of subdomain.
- **Why redirect:** serving the site on three hosts would split saved builds (kept in each host's `localStorage`) and search ranking.
- **DNS:** the apex and `*` point at placeholder addresses (`192.0.2.1`, `100::`) and `www` is a CNAME to the apex, all proxied. There is no origin behind these zones: a Redirect Rule answers at the edge. Turning the proxy off breaks the domain, and nothing needs adding to cPanel or `public/.htaccess`.
- **New subdomains:** a subdomain added to `pickyour.ai` works on both alias domains with no extra change. Deeper names (`a.b.pickyour.si`) get no certificate.
- **Email:** MX is `mail.pickyour.ai`. Both domains are domain aliases in SmarterMail, so `name@` either domain reaches the `name@pickyour.ai` mailbox (`pickyoursi.com` since 2026-12-10, `pickyour.si` since 2026-12-13). Receive only: SPF (`-all`) and DMARC (`p=reject`) tell other servers to reject mail sent from these domains, so send from `@pickyour.ai`.

Check it: `curl -sI 'https://www.pickyour.si/catalog?a=1'` should return 301 with `location: https://pickyour.ai/catalog?a=1`.

## Origin lock (Cloudflare only)

Changed 2026-12-04.

- **Before:** the origin served the site to any client. A `curl --resolve` request straight to the origin IP was answered by the origin itself, so anyone who knew the IP could skip Cloudflare's WAF, rate limiting and caching.
- **After:** `public/.htaccess` returns 403 unless the TCP peer (`CONN_REMOTE_ADDR`) is inside one of Cloudflare's published ranges. Matching on the peer rather than `REMOTE_ADDR` keeps it working if the host ever restores visitor IPs from `CF-Connecting-IP`, and means a forged header cannot pass. `/.well-known/` and `/cgi-bin/` are exempt, so AutoSSL renewal is unchanged.
- **Why not the host firewall:** Web Hosting Ultimate is shared hosting. The host runs a server-level firewall, but there is no root, iptables, CSF, or host-firewall configuration access, and cPanel's IP Blocker can only deny addresses, not allow a list.
- **Limits:** the origin still accepts the connection and completes TLS before refusing, so this does not absorb a volumetric attack on the IP. The list must follow https://www.cloudflare.com/ips/; the comment above the rules records the API etag it was taken from. If Cloudflare adds a range and the list lags, visitors served through that range get 403.
- **Debugging the origin:** direct requests are refused by design. Go through Cloudflare with a cache-busting query string, or use SSH.

## Caching

- Origin headers (from `public/.htaccess`):
  - `/assets/*`: `public, max-age=31536000, immutable` (content-hashed names)
  - everything else (HTML, SPA routes, `version.json`, `favicon.svg`, `theme-init.js`): `no-cache, must-revalidate`
- Cloudflare: Caching Level Standard, Browser Cache TTL 4 hours, **no Cache Rules**. HTML and JSON are not edge-cached by default (`cf-cache-status: DYNAMIC`), and `no-cache` passes through unchanged. Verified by `verify-live.sh` on every deploy.
- Result: a new deploy is visible on the next page load, and old hashed chunks stay valid until the next deploy deletes them.
- Purging: not needed and not automated. The deploy has no Cloudflare API token. If a stale object is ever served, use Cloudflare → Caching → Configuration → Custom Purge (URL) with the account owner, and record it here.

## Security headers (origin)

The CSP, as deployed from `public/.htaccess` on `main` (last deployed change: [#433](https://github.com/Pick-Your-AI/pick-your-ai-website/pull/433), 2026-12-15; the Google hosts apply once [#569](https://github.com/Pick-Your-AI/pick-your-ai-website/pull/569) is merged and deployed):

| Directive | Value |
|---|---|
| `default-src` | `'self'` |
| `script-src` | `'self' https://crm.pickyour.ai https://www.googletagmanager.com` |
| `style-src` | `'self'` |
| `img-src` | `'self' data: https://bridge.pickyour.ai https://crm.pickyour.ai https://www.googletagmanager.com https://*.google-analytics.com` |
| `font-src` | `'self'` |
| `connect-src` | `'self' https://bridge.pickyour.ai https://crm.pickyour.ai https://www.googletagmanager.com https://*.google-analytics.com https://*.google.com` |
| `manifest-src` | `'self'` |
| `worker-src` | `'self'` |
| `object-src` | `'none'` |
| `base-uri` | `'self'` |
| `frame-ancestors` | `'none'` |
| `form-action` | `'self'` |
| `upgrade-insecure-requests` | (no value) |

`public/.htaccess` is the source of truth. If this table and the file disagree, the file wins and this table is stale. To read the live header: `curl -sI https://pickyour.ai/ | grep -i content-security-policy`.

CSP changes:

- **Changed 2026-12-10 ([#403](https://github.com/Pick-Your-AI/pick-your-ai-website/pull/403)):** added the bridge's `workers.dev` address to `img-src` and `connect-src` for the Team page.
- **Changed 2026-12-14 ([#435](https://github.com/Pick-Your-AI/pick-your-ai-website/pull/435)):** added `https://crm.pickyour.ai` to `script-src`, `img-src` and `connect-src` for opt-in CRM recognition.
- **Changed 2026-12-15 ([#433](https://github.com/Pick-Your-AI/pick-your-ai-website/pull/433)), operations record for issue [#436](https://github.com/Pick-Your-AI/pick-your-ai-website/issues/436):**
  - **Before:** `img-src` and `connect-src` allowed `https://pick-your-ai-discord-bridge.completedottech.workers.dev`.
  - **After:** they allow `https://bridge.pickyour.ai` instead. Photo URLs in `/team.json` come from the bridge's own origin, so only the new host is needed.
  - **Why:** the bridge moved to `bridge.pickyour.ai` (see Domain and DNS above).
  - **Deployed:** merged 2026-12-15 20:41 UTC; [Deploy production run 49642385795](https://github.com/Pick-Your-AI/pick-your-ai-website/actions/runs/49642385795) succeeded.
- **Changed (opened 2026-12-30, [#569](https://github.com/Pick-Your-AI/pick-your-ai-website/pull/569)):** added `https://www.googletagmanager.com` to `script-src`, `img-src` and `connect-src`, `https://*.google-analytics.com` to `img-src` and `connect-src`, and `https://*.google.com` to `connect-src`, for Google Tag Manager and Google Analytics 4 without advertising features.

The other headers:

- `X-Content-Type-Options: nosniff`
- `X-Frame-Options: DENY`
- `Referrer-Policy: strict-origin-when-cross-origin`
- a restrictive `Permissions-Policy`
- `Cross-Origin-Opener-Policy` and `Cross-Origin-Resource-Policy: same-origin`
- `Strict-Transport-Security: max-age=31536000`. There is no `includeSubDomains` or `preload`, because other subdomains (cPanel, mail) are outside this project.

To request or make a CSP change, follow [Changing a security header or the CSP](release-procedure.md#changing-a-security-header-or-the-csp).

### Platform-injected scripts

- GoDaddy appends a "traffic-assets" monitoring script to HTML responses at the origin: an inline `<script>` plus `img1.wsimg.com/traffic-assets/js/tccl.min.js`.
- Cloudflare may inject its Web Analytics beacon (`static.cloudflareinsights.com`).

The CSP blocks both, which is intended (no third-party trackers), but they show up as console errors and cost a few Lighthouse "Best Practices" points. To remove them at the source, the account owner can:

- ask GoDaddy hosting support to opt the account out of the traffic monitoring script
- disable automatic Web Analytics for the zone in Cloudflare

## Apache capabilities (verified)

- mod_rewrite, mod_headers and mod_expires all work from `.htaccess` in the addon docroot (tested with a probe directory, since removed).
- PHP 8.3, python3, rsync 3.1.3 and git are present. Node is not. Login shell is bash. Quota is 75 GB / 250k inodes.

## Companion subdomain: `leaderboard.pickyour.ai`

Owned by [`Pick-Your-AI/pick-your-ai-leaderboard`](https://github.com/Pick-Your-AI/pick-your-ai-leaderboard) (runbook: `docs/DEPLOYMENT.md`; topology and 32 KiB vs. 48 KiB URI capacity ADR: `docs/hosting-architecture.md`).

- **DNS change record (live, applied 2026-12-09 in the active `pickyour.ai` Cloudflare zone, nameservers `arya.ns.cloudflare.com`, `bart.ns.cloudflare.com`):**

| State | Name | Type | Content | Proxy | Record ID / Verification |
| --- | --- | --- | --- | --- | --- |
| Before (verified 2026-12-08 / 2026-12-09) | `leaderboard.pickyour.ai` | _(absent)_ | _(none)_ | _(none)_ | `dig leaderboard.pickyour.ai` → `NXDOMAIN` |
| After (live, created 2026-12-09T06:50:47Z) | `leaderboard.pickyour.ai` | `A` | GoDaddy origin (address kept out of this public repo; see `GODADDY_HOST` in [environment-variables.md](environment-variables.md)) | Proxied | `44f452129b5b9dfb044ee4130e8e05d3`; `dig leaderboard.pickyour.ai` returned two Cloudflare edge addresses (TTL 300) |

- **Origin (static SPA):** GoDaddy cPanel subdomain docroot `~/public_html/leaderboard.pickyour.ai` (isolated releases in `~/leaderboard-releases/`; never touches `~/public_html/pickyour.ai`, `~/pickyour-releases/`, `~/public_html/voicedemo.pickyour.ai`, or `~/voicedemo-releases/`). Live HTTPS probe on 2026-12-09 returned `HTTP/2 403` through Cloudflare (`server: cloudflare`, `cf-cache-status: DYNAMIC`) before the cPanel docroot was set up and the first static release was activated. Those headers do not show whether Cloudflare or the origin produced the 403.
- **TLS (edge verified 2026-12-09):** Cloudflare Universal SSL (`*.pickyour.ai, pickyour.ai`, Let's Encrypt `YE2`, valid `2026-12-07` through `2027-03-07`) covers the edge over HTTP/2 and HTTP/3. On 2026-12-09 the `pickyour.ai` zone's `ssl` setting read `full` and `always_use_https` read `off`.
  - **SSL mode:** the API value `full` is the dashboard mode **Full**. Cloudflare encrypts to the origin but does not validate the origin certificate. It is not **Full (strict)**, whose API value is `strict`. The [TLS table](#tls) and [README](README.md) record **Full (strict)** from 2026-10-16, so the two readings disagree, and this repo does not show which mode the zone uses now.
  - **Always Use HTTPS:** the 2026-12-09 reading (`off`) also disagrees with the [Redirects table](#redirects), which records it as on.
  - **Before launch:** read both settings in the Cloudflare dashboard and record them here. Run cPanel AutoSSL for `leaderboard.pickyour.ai`, then set the mode to **Full (strict)** and turn on **Always Use HTTPS**. Both settings apply to the whole zone, so first check that every proxied hostname has a valid origin certificate. A proxied hostname without one returns 526 under **Full (strict)**.
- **Edge Proxy Worker (ready in `edge-proxy/`, `cf deploy --dry-run` verified; live deploy pending backend origin provisioning and secrets):** Cloudflare Worker `pickyour-leaderboard-edge` (`workersDev: false`, `previewUrls: false`) mounted on `leaderboard.pickyour.ai/api/v1*`, `leaderboard.pickyour.ai/controls/*`, and `leaderboard.pickyour.ai/webhooks/github`, forwarding to private `BACKEND_ORIGIN` with `X-Edge-Origin-Secret`. Note: proxying through Cloudflare enforces Cloudflare's 32 KiB (32,768-byte) URI ceiling vs. `apps/service`'s 48 KiB request-target contract; see the ADR in `pick-your-ai-leaderboard/docs/hosting-architecture.md` before final production cutover.
