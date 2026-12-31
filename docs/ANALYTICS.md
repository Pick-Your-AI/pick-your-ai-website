# Analytics

Google Tag Manager (GTM) is the only sender of Google Analytics 4 data. `public/analytics.js` loads it and holds the container ID; app code reports through `src/lib/analytics.ts`.

## Rules

- **Production only.** The loader does nothing unless the host is `pickyour.ai`. The container (`GTM-KCX6VT9Q`, shared with `live.pickyour.ai`) has its own host allowlist.
- **Consent Mode defaults.** Advertising signals are denied everywhere. Analytics storage is denied in the EEA, the United Kingdom and Switzerland, and granted elsewhere. There is no consent banner.
- **Share links are never recorded.** The build is in the URL fragment, so the loader neither loads GTM nor pushes anything while a share link is open. Importing a build from a share link is therefore deliberately not counted as a `build_start`.
- **Clean addresses.** `page_location` is the origin and path, plus `utm_*` tags. Search text, build IDs and component lists in the query are dropped. `page_referrer` is the origin and path for this site, the origin only for others, and an empty string when there is none. After a share link, the next recorded page keeps the referrer the visitor arrived with, because the share page itself is not recorded; this credits the visit to its real source. The loader also gives both values to the GA4 script with `gtag('set', …)`, together with `send_page_view: false`. Without that call the script sends its own first `page_view` with the raw address and referrer.
- **Never send** build names or IDs, objectives, settings, file names, imported content, full link addresses or text a visitor typed. A search is reported as the matching words of a public catalog name.
- **Every push sets every parameter**, `undefined` where it does not apply, because GTM keeps old values.
- **No `<noscript>` frame.** It would bypass the share-link rule, and the site shows nothing without JavaScript.

## Events

| Event            | Sent when                                                                                                                                              | Parameters                                     |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------- |
| `page_view`      | The path changes, once per route (`RouteAnalytics` in `components/layout.tsx`; a catalog item page reports itself once the item is found or missing)   | `page_location`, `page_referrer`, `page_title` |
| `build_start`    | A new build is created, including a copy or an imported file                                                                                           | `method`, `starter_id`                         |
| `component_add`  | A component is added or replaces another                                                                                                               | `method`, `component_kind`, `component_id`     |
| `search`         | Text typed in the catalog search is unchanged for 1.5 seconds (three characters or more). A search restored by Back, a reload or a link is not counted | `search_term`: catalog words, or `(no match)`  |
| `share`          | A share link is copied                                                                                                                                 | `method`, `content_type`                       |
| `build_export`   | A build is downloaded, including a recovery copy                                                                                                       | `file_format`                                  |
| `outbound_click` | A link to another host is followed                                                                                                                     | `link_domain`: host name only                  |

## Enhanced measurement

**All enhanced measurement options must be off** for the GA4 stream (`G-LPMWZSTHGK`, stream ID `16659319658`), including page changes based on browser history events and site search. The served `gtag/js` showed them on, and then off, on 2026-12-30: check again before deploying, where no `__ccd_em_` tag may appear. If they are on, Google Analytics counts route changes twice and records the visitor's own search text from `?q=`. This is a setting in Google Analytics, so nothing in this repository can enforce it.
