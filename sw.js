const CACHE_NAME = "lop-hoc-cong-giao-v35";
const APP_SHELL = ["/", "/index.html", "/style.css", "/script.js", "/manifest.json"];

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE_NAME).then((cache) => cache.addAll(APP_SHELL)).catch(() => undefined));
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key)))).then(() => self.clients.claim()));
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET" || new URL(req.url).origin !== self.location.origin) return;

  // Trang điều hướng: ưu tiên mạng để nhận bản mới, có cache dự phòng
  if (req.mode === "navigate") {
    event.respondWith(
      fetch(req).then((response) => {
        if (response && response.ok) {
          const copy = response.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(req, copy));
        }
        return response;
      }).catch(() => caches.match(req).then((cached) => cached || caches.match("/index.html") || caches.match("/")))
    );
    return;
  }

  // Tài nguyên tĩnh: trả cache ngay (nhanh), cập nhật ngầm bản mới
  event.respondWith(
    caches.match(req).then((cached) => {
      const fresh = fetch(req).then((response) => {
        if (response && response.ok) {
          const copy = response.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(req, copy));
        }
        return response;
      }).catch(() => cached || Response.error());
      return cached || fresh;
    })
  );
});
