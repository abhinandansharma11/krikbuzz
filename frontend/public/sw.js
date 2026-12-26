const version = "krik-react-4";
self.oninstall = (e) =>
  e.waitUntil(
    caches
      .open(version)
      .then((c) =>
        c.addAll([
          "/",
          "/style.css",
          "/app.js",
          "/mark.svg",
          "/score.woff2",
          "/geist.woff2",
          "/night.png",
          "/intro.js",
          "/arena.png",
          "/manifest.webmanifest",
        ]),
      ),
  );
self.onactivate = (e) =>
  e.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys
        .filter((key) => key.startsWith("krik-react-") && key !== version)
        .map((key) => caches.delete(key))),
    ),
  );
self.onfetch = (e) => {
  let u = new URL(e.request.url);
  if (
    u.origin === location.origin &&
    !u.pathname.startsWith("/api/") &&
    e.request.method === "GET"
  )
    e.respondWith(
      fetch(e.request).catch(() =>
        caches.match(e.request.mode === "navigate" ? "/" : e.request, { cacheName: version }),
      ),
    );
};
self.onpush = (e) =>
  e.waitUntil(
    self.registration.showNotification("Wicket! · Krikbuzz", {
      body: e.data.text(),
      icon: "/mark.svg",
    }),
  );
self.onnotificationclick = (e) => {
  e.notification.close();
  e.waitUntil(clients.openWindow("/#live"));
};
