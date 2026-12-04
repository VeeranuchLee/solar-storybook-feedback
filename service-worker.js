/* Offline support for Ari & Dot — The Solar System.
 *
 * WHY THIS FILE EXISTS AT ALL, AND WHY IT DID NOT UNTIL NOW.
 *
 * `release/registry.json` has named `service-worker.js` for this app since it was
 * registered, and the file never existed. That is not cosmetic. `onboard-app.py`
 * refuses an app with no worker in as many words -- "the cache version is the
 * release gate; without one this pipeline cannot version the app" -- so Ari & Dot
 * was locked out of its own release pipeline while the registry said otherwise.
 * Every publish of this book has been a person copying files by hand, and on
 * 2026-09-09 that is exactly how the front door came to serve the OS robot voice
 * for twelve days: the copy of Page 1 living in the public repo missed two fixes
 * that reached every other page.
 *
 * So this worker is not primarily an offline feature. It is the thing that lets
 * the book be published the way the other apps are: bump CACHE_NAME, dispatch the
 * release, and the workflow does the rest.
 *
 * NETWORK-FIRST FOR PAGES, DELIBERATELY, AND NOT LIKE math-app.
 *
 * `math-app/service-worker.js` is cache-first for everything, which means a freshly
 * published change is invisible until the launch *after* the one that downloads it.
 * The owner hit precisely that on 2026-08-16 and reasonably concluded the publish
 * had failed. `site/children-apps/service-worker.js` learned from it and this one
 * copies that lesson: a page is always fetched from the network when there is one,
 * and the cache is the fallback rather than the default. A republished book shows
 * up on the very next load.
 *
 * WHAT IS PRECACHED, AND WHY IT IS THREE FILES.
 *
 * The book ships 64 MB -- 53 MB of art and 10 MB of narration across 1,246 files.
 * Precaching that would make the first visit download the whole book before the
 * first page appeared, on a child's iPad, to serve pages most children will not
 * open in that sitting. So the shell is the front door and Page 1; everything else
 * is cached on the way past, the first time it is actually needed.
 *
 * `addAll` is atomic: one 404 fails the install and the app ships with no worker at
 * all. Every entry below must therefore be in `.publish-manifest [ship]`, and the
 * shell is kept to three files partly so that stays easy to verify by eye.
 *
 * BUMP CACHE_NAME ON EVERY PUBLISH. It is the release gate -- `publish-app.sh`
 * stage 5 refuses a release whose cache version is not strictly greater than the
 * one live is serving -- and it is also what evicts a stale copy from a device.
 *
 *   v1  2026-09-09  first version. Written so the book can join the release
 *                   pipeline; the twenty pages carry the narration retry, and a
 *                   page that is not downloaded yet says so instead of silently
 *                   showing Page 1.
 *   v2  2026-09-14  Page 10's asteroid deep dive becomes a ten-body roster.
 *                   This only arms a candidate; publishing remains separately
 *                   approval-gated.
 *   v3  2026-09-16  The asteroid roster and story-page nameplates receive the
 *                   same rendered body art.
 *   v4  2026-09-20  Release candidate combining the approved Uranus nameplate
 *                   cut with Page 10's completed asteroid destinations and
 *                   read-aloud controls. Publication remains approval-gated.
 */
// v5 2026-09-22: zoom-trap fix -- the global gesturestart pinch blocker is
//        gone estate-wide (INTERACTION-DIRECTION.md); this bump carries it.
// v10 2026-10-06: Explorer bodies without recorded names expose no audio
//        affordance or silent playback path; the written pronunciation stays.
// v19 2026-11-01: ./safe-storage.js on the eleven Moon Explorer pages -- with
//        Safari's "Block All Cookies" on, moon-explorer.js read localStorage while
//        loading and the explorer layer died. The helper is cached on first use like
//        the pages themselves; this bump replaces their cached copies.
const CACHE_NAME = "solar-storybook-v19";

/* The front door and the first page: enough to open the book with no network.
   `./` and `./index.html` are the same document; both are listed because a child
   arrives at the bare directory from the hub, and a cache is keyed by URL. */
const SHELL = [
  "./",
  "./index.html",
  "./cg-back.css",
  "./cg-update.js",
  "./tap-zoom-guard.js",
  "./audio-wake.js",
  "./page-01.html",
  "./offline.html",
  /* Dot's picture on the offline card. Precached rather than left to fill on the
     way past, because the one moment that card is shown is the one moment the
     network is gone -- an offline page whose art 404s is its own small joke. */
  "./assets-runtime/standard/page-02/dot-neutral.webp",
];

/* Page 12's Jupiter-moon deep dive deliberately is not added to SHELL: its
   five new WebPs are covered by the cache-on-first-use fetch handler below.
   Keeping that runtime list out of the install-time precache preserves the
   book's small offline shell and, per the task guardrail, needs no cache-name
   change. */

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(SHELL)).then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      /* Evict only this book's own versions. Every app on this account is a sibling
         path on veeranuchlee.github.io and ships its own worker and cache, so
         "delete every cache that is not mine" would evict the hub's and every
         game's. Foreign cache names are not ours to touch -- the hub's worker
         header records this going wrong in the other direction. */
      .then((keys) =>
        Promise.all(
          keys
            .filter((k) => /^solar-storybook-v/.test(k) && k !== CACHE_NAME)
            .map((k) => caches.delete(k))
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (!url.pathname.startsWith(new URL("./", self.location).pathname)) return;

  if (request.mode === "navigate") {
    /* Network-first, so a publish is visible on the next load. */
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response && response.ok && response.type === "basic") {
            const copy = response.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(request, copy));
          }
          return response;
        })
        /* The cached copy of the page actually asked for, or an honest card
           saying it is not downloaded yet. NOT a fallback to Page 1: that showed
           a child the wrong page with the counter reading 1 / 20 and no way to
           tell anything had gone wrong. */
        .catch(() => caches.match(request).then((c) => c || caches.match("./offline.html")))
    );
    return;
  }

  /* Art and narration: cache-first, filling the cache on the way past. These are
     content-addressed by name and only change when CACHE_NAME changes, so serving
     them from disk is what makes a page turn instant -- and what lets the book
     work with no network once a child has read it.

     A narration retry arrives as `<clip>.m4a?retry=1`; that is a deliberate
     cache bypass, so it must not be answered from here and must not be stored
     under a second key. */
  if (url.searchParams.has("retry")) return;

  event.respondWith(
    caches.match(request).then((cached) => {
      if (cached) return cached;
      return fetch(request).then((response) => {
        if (response && response.ok && response.type === "basic") {
          const copy = response.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(request, copy));
        }
        return response;
      });
    })
  );
});
