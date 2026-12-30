/**
 * Isolated DOM/CSS selectors and SPA navigation guard scripts for sanitized social clients.
 * Never pass unsanitized arbitrary strings into injectedJavaScriptObject;
 * CSS overrides are strictly sanitized and serialized via JSON.stringify into style.textContent.
 */

export const CLEAN_INSTAGRAM_START_URL = 'https://www.instagram.com/direct/inbox/';
export const CLEAN_YOUTUBE_START_URL = 'https://m.youtube.com/';

export const INSTAGRAM_BLOCKED_PATH_REGEX = /^\/(reels|explore)(\/|$)/i;
export const YOUTUBE_BLOCKED_PATH_REGEX = /^\/shorts(\/|$)/i;

export const INSTAGRAM_BASE_CSS = `
  /* Hide Home post feed while keeping top Stories tray and Direct Messages intact */
  main[role="main"] article,
  div[role="feed"],
  a[href^="/reels"],
  a[href*="/reels/"],
  a[href^="/explore"],
  a[href*="/explore/"],
  svg[aria-label="Reels"],
  svg[aria-label="Explore"],
  [aria-label="Suggested for you"] {
    display: none !important;
  }
`;

export const YOUTUBE_BASE_CSS = `
  /* Hide Shorts shelves, Shorts nav tab, and related/up-next recommendations below player */
  ytm-reel-shelf-renderer,
  ytm-shorts-lockup-view-model,
  a[href^="/shorts"],
  a[href*="/shorts/"],
  ytm-pivot-bar-item-renderer:has(a[href*="/shorts"]),
  ytm-single-column-watch-next-results-renderer ytm-item-section-renderer[section-identifier="related-items"],
  ytm-single-column-watch-next-results-renderer ytm-rich-grid-renderer,
  ytm-browse[data-content-type="home"] ytm-rich-grid-renderer {
    display: none !important;
  }
`;

export function sanitizeCssOverride(rawCss?: string): string {
  if (!rawCss) return '';
  if (/[<>`]|javascript:|expression\(|@import/i.test(rawCss)) {
    return '';
  }
  return rawCss;
}

export function buildInstagramSanitizerScript(extraCss?: string): string {
  const combinedCss = `${INSTAGRAM_BASE_CSS}\n${sanitizeCssOverride(extraCss)}`;
  return buildSanitizerBootstrap({
    css: combinedCss,
    blockedRegexSource: INSTAGRAM_BLOCKED_PATH_REGEX.source,
    fallbackUrl: CLEAN_INSTAGRAM_START_URL,
    siteKey: 'instagram',
  });
}

export function buildYouTubeSanitizerScript(extraCss?: string): string {
  const combinedCss = `${YOUTUBE_BASE_CSS}\n${sanitizeCssOverride(extraCss)}`;
  return buildSanitizerBootstrap({
    css: combinedCss,
    blockedRegexSource: YOUTUBE_BLOCKED_PATH_REGEX.source,
    fallbackUrl: CLEAN_YOUTUBE_START_URL,
    siteKey: 'youtube',
  });
}

function buildSanitizerBootstrap(opts: {
  css: string;
  blockedRegexSource: string;
  fallbackUrl: string;
  siteKey: 'instagram' | 'youtube';
}): string {
  const serializedCss = JSON.stringify(opts.css);
  const serializedFallback = JSON.stringify(opts.fallbackUrl);
  const serializedRegex = JSON.stringify(opts.blockedRegexSource);
  const serializedSite = JSON.stringify(opts.siteKey);

  return `
(function () {
  if (window.__soberSanitizerInstalled) return;
  window.__soberSanitizerInstalled = true;

  var BLOCKED_RE = new RegExp(${serializedRegex}, 'i');
  var FALLBACK_URL = ${serializedFallback};
  var SITE_KEY = ${serializedSite};
  var CSS_TEXT = ${serializedCss};

  function postEvent(payload) {
    try {
      if (window.ReactNativeWebView && window.ReactNativeWebView.postMessage) {
        window.ReactNativeWebView.postMessage(JSON.stringify(payload));
      }
    } catch (_) {}
  }

  function ensureStyle() {
    var head = document.head || document.documentElement;
    if (!head) return;
    var style = document.getElementById('__sober_clean_css');
    if (!style) {
      style = document.createElement('style');
      style.id = '__sober_clean_css';
      style.type = 'text/css';
      head.appendChild(style);
    }
    if (style.textContent !== CSS_TEXT) {
      style.textContent = CSS_TEXT;
    }
  }

  function enforcePathGuard() {
    try {
      var pathname = window.location.pathname || '/';
      if (BLOCKED_RE.test(pathname)) {
        postEvent({ type: 'blocked_route', site: SITE_KEY, path: pathname });
        window.location.replace(FALLBACK_URL);
        return true;
      }
      // On Instagram home "/", keep Stories visible but suppress feed posts;
      // on YouTube, notify RN of title/query transitions for optional Drift Guard.
      postEvent({
        type: 'route_change',
        site: SITE_KEY,
        href: window.location.href,
        title: document.title || ''
      });
    } catch (_) {}
    return false;
  }

  function hideDynamicNodes() {
    try {
      if (SITE_KEY === 'youtube') {
        var path = window.location.pathname || '/';
        // On YouTube home ("/"), hide recommendation grid; keep "/results" search results visible.
        if (path === '/' || path === '') {
          var grids = document.querySelectorAll('ytm-rich-grid-renderer, ytm-section-list-renderer');
          for (var i = 0; i < grids.length; i++) {
            grids[i].style.setProperty('display', 'none', 'important');
          }
        }
        // Hide Shorts pivot tab by label if :has() is unsupported on older WebView
        var pivots = document.querySelectorAll('ytm-pivot-bar-item-renderer');
        for (var j = 0; j < pivots.length; j++) {
          var txt = (pivots[j].textContent || '').trim().toLowerCase();
          if (txt === 'shorts') {
            pivots[j].style.setProperty('display', 'none', 'important');
          }
        }
      } else if (SITE_KEY === 'instagram') {
        // Hide home feed items if user navigates to "/" while preserving header & stories tray
        var igPath = window.location.pathname || '/';
        if (igPath === '/' || igPath === '') {
          var articles = document.querySelectorAll('article');
          for (var k = 0; k < articles.length; k++) {
            articles[k].style.setProperty('display', 'none', 'important');
          }
        }
      }
    } catch (_) {}
  }

  // Wrap SPA history methods (fixes react-native-webview #2667 pushState blindspot on Android)
  var origPushState = window.history.pushState;
  var origReplaceState = window.history.replaceState;

  window.history.pushState = function () {
    var res = origPushState.apply(this, arguments);
    if (!enforcePathGuard()) {
      ensureStyle();
      hideDynamicNodes();
    }
    return res;
  };

  window.history.replaceState = function () {
    var res = origReplaceState.apply(this, arguments);
    if (!enforcePathGuard()) {
      ensureStyle();
      hideDynamicNodes();
    }
    return res;
  };

  window.addEventListener('popstate', function () {
    if (!enforcePathGuard()) {
      ensureStyle();
      hideDynamicNodes();
    }
  });

  // Structural-only skeleton extractor for optional Phase 5 Self-Healing Sanitizer
  window.__soberDumpStructure = function () {
    var nodes = document.querySelectorAll('main, nav, header, section, ytm-browse, ytm-pivot-bar-renderer, ytm-reel-shelf-renderer, a[href]');
    var lines = [];
    for (var i = 0; i < Math.min(nodes.length, 60); i++) {
      var el = nodes[i];
      var tag = el.tagName ? el.tagName.toLowerCase() : 'el';
      var role = el.getAttribute('role') || '';
      var aria = el.getAttribute('aria-label') || '';
      var href = el.getAttribute('href') || '';
      if (href.indexOf('?') !== -1) href = href.split('?')[0];
      lines.push(tag + (role ? '[role=' + role + ']' : '') + (aria ? '[aria=' + aria + ']' : '') + (href ? '[href=' + href + ']' : ''));
    }
    postEvent({ type: 'structure_dump', site: SITE_KEY, skeleton: lines.join('\\n') });
  };

  var scheduled = false;
  var observer = new MutationObserver(function () {
    if (scheduled) return;
    scheduled = true;
    var raf = window.requestAnimationFrame || function (cb) { return setTimeout(cb, 16); };
    raf(function () {
      scheduled = false;
      ensureStyle();
      hideDynamicNodes();
    });
  });

  function startObserver() {
    ensureStyle();
    enforcePathGuard();
    hideDynamicNodes();
    if (document.documentElement) {
      observer.observe(document.documentElement, { childList: true, subtree: true });
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', startObserver);
  } else {
    startObserver();
  }
})();
true;
`;
}
