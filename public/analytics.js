// Google Tag Manager loader (external file so the CSP needs no inline script). GTM is the only sender of
// analytics data. Event plan: docs/ANALYTICS.md. App code reports through src/lib/analytics.ts.
(function () {
  'use strict';
  var CONTAINER_ID = 'GTM-KCX6VT9Q'; // the single configuration value
  if (location.hostname !== 'pickyour.ai') return; // localhost, previews and copies send nothing

  // The 27 EU states, Iceland, Liechtenstein, Norway, the United Kingdom and Switzerland.
  var DENIED_REGIONS =
    'AT BE BG HR CY CZ DK EE FI FR DE GR HU IE IT LV LT LU MT NL PL PT RO SK SI ES SE IS LI NO GB CH';

  function gtag() {
    window.dataLayer.push(arguments);
  }
  function consent(analytics, region) {
    var defaults = {
      ad_storage: 'denied',
      ad_user_data: 'denied',
      ad_personalization: 'denied',
      analytics_storage: analytics,
    };
    if (region) defaults.region = region;
    gtag('consent', 'default', defaults);
  }

  // A share link carries the whole build in its fragment. Nothing loads or is recorded on such a page.
  function isShareLink() {
    return (
      location.hash.indexOf('#b1.') === 0 ||
      (/^\/shared\/?$/i.test(location.pathname) && location.hash.length > 1)
    );
  }

  // Origin and path, plus campaign tags. Search text, build IDs, component lists, CRM click IDs and the
  // fragment are dropped.
  function pageLocation() {
    var kept = new URLSearchParams();
    new URLSearchParams(location.search).forEach(function (value, key) {
      if (/^utm_[a-z_]+$/.test(key)) kept.append(key, value);
    });
    var query = kept.toString();
    return location.origin + location.pathname + (query ? '?' + query : '');
  }

  // Origin and path for this site, origin only for others. Empty, never undefined: with undefined, Google
  // Analytics would read the raw referrer itself.
  function pageReferrer(raw) {
    try {
      var url = new URL(raw);
      if (!/^https?:$/.test(url.protocol)) return '';
      return url.origin === location.origin ? url.origin + url.pathname : url.origin;
    } catch {
      return '';
    }
  }

  // The defaults for everything the GA4 script sends by itself. Without them its own first hit carries the
  // raw address and referrer, because it uses neither the data layer keys nor the container's settings.
  function setDefaults(place) {
    gtag('set', {
      page_location: place.page_location,
      page_referrer: place.page_referrer,
      send_page_view: false,
    });
  }

  var loaded = false;
  function load() {
    if (loaded) return;
    loaded = true;
    window.dataLayer = window.dataLayer || [];
    consent('denied', DENIED_REGIONS.split(' '));
    consent('granted');
    var landing = {
      page_location: pageLocation(),
      page_referrer: pageReferrer(document.referrer),
    };
    setDefaults(landing);
    // Read by the Google tag when it initialises; page_view itself comes from the app, once per route.
    window.dataLayer.push(landing);
    window.dataLayer.push({ 'gtm.start': Date.now(), event: 'gtm.js' });
    var script = document.createElement('script');
    script.async = true;
    script.src = 'https://www.googletagmanager.com/gtm.js?id=' + CONTAINER_ID;
    document.head.appendChild(script);
  }

  var previous = document.referrer;
  window.pyaiAnalytics = {
    // Both take a complete data layer entry from src/lib/analytics.ts.
    pageView: function (entry) {
      if (isShareLink()) return;
      load();
      entry.page_location = pageLocation();
      entry.page_referrer = pageReferrer(previous);
      previous = entry.page_location;
      setDefaults(entry);
      window.dataLayer.push(entry);
    },
    event: function (entry) {
      if (isShareLink()) return;
      load();
      window.dataLayer.push(entry);
    },
  };
  if (!isShareLink()) load();
})();
