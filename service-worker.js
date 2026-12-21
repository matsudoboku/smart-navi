const CACHE = "navi-cache-v2";

self.addEventListener("install", event => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    await cache.addAll(["./index.html", "./map.png"]);
    await self.skipWaiting();
  })());
});

self.addEventListener("activate", event => {
  event.waitUntil((async () => {
    await caches.delete("navi-cache-v1");
    await self.clients.claim();
  })());
});

self.addEventListener("fetch", event => {
  const request = event.request;
  const url = new URL(request.url);
  const scope = self.registration.scope;
  if (request.method !== "GET" || !url.href.startsWith(scope)) return;

  // 起動時は最新の画面を取得し、通信できない場合のみ保存版を使う。
  url.search = "";
  if (request.mode === "navigate" &&
      (url.href === scope || url.href === scope + "index.html")) {
    event.respondWith(fetch(request).catch(() =>
      caches.match("./index.html", { cacheName: CACHE })
    ));
  } else if (request.url === scope + "map.png") {
    event.respondWith(caches.match(request, { cacheName: CACHE })
      .then(response => response || fetch(request)));
  }
});
