# Security policy

## Reporting a vulnerability

Report vulnerabilities privately through [GitHub security advisories](https://github.com/Pick-Your-AI/pick-your-ai-website/security/advisories/new). Do not open a public issue. We aim to acknowledge reports within five business days.

## Scope

- The static website served at https://pickyour.ai and its build pipeline in this repository.
- Research data and contracts are maintained in `Pick-Your-AI/pick-your-ai-research`; report issues there through its own security policy.

## Practices

- The site is fully static. It has no server-side code or accounts, sets no cookies of its own, and stores builds only in the visitor's browser (`localStorage`).
- No trackers or analytics are loaded by default, and by default the site contacts no origin but its own. There are two exceptions, both described on `/legal`:
  - **Opt-in CRM recognition** (`https://crm.pickyour.ai`). Off unless the visitor turns it on. When allowed, the CRM's script is loaded from that origin; it sets cookies and records the pages visited on this site.
  - **The Team page** (`https://bridge.pickyour.ai`). Opening `/team` fetches approved member profiles and photos from that origin. The request sends no cookies, builds or preferences, and no other page contacts it.
- The production Content-Security-Policy allows those two origins and no others.
- All data from providers (fixtures today, the contract API later) is validated against the JSON Schemas at runtime before use; imported build files are validated the same way and rendered as text, never as HTML.
- Deployment credentials live only in the GitHub `production` environment. They are never exposed to the client bundle, committed, or logged.
- GitHub Actions use least-privilege `permissions` and are pinned to full commit SHAs. Dependabot monitors npm and Actions dependencies; CI runs `npm audit` and dependency review.
- Security headers and the Content Security Policy are served from `public/.htaccess` (owned by operations).
