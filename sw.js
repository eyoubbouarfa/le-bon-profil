// Service worker minimal : permet l'installation comme appli. Pas de cache : toujours la dernière version.
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));
self.addEventListener("fetch", () => {});
