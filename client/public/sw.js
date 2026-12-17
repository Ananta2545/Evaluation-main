const CACHE_NAME = 'vedaz-chat-shell-v2';
const CORE_ASSETS = ['/', '/assets/person.jpg'];

self.addEventListener('install', (event) => {
	event.waitUntil(
		caches
			.open(CACHE_NAME)
			.then((cache) => cache.addAll(CORE_ASSETS).catch(() => {}))
			.then(() => self.skipWaiting())
	);
});

self.addEventListener('activate', (event) => {
	event.waitUntil(
		caches
			.keys()
			.then((keys) => Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))))
			.then(() => self.clients.claim())
	);
});

const shouldCache = (url) =>
	url.origin === self.location.origin &&
	!url.pathname.startsWith('/api/') &&
	!url.pathname.startsWith('/socket.io/');

self.addEventListener('message', (event) => {
	if (event.data?.type !== 'WARM_CACHE' || !Array.isArray(event.data.urls)) return;
	event.waitUntil(
		caches.open(CACHE_NAME).then((cache) =>
			Promise.all(
				event.data.urls.map(async (rawUrl) => {
					try {
						const url = new URL(rawUrl, self.location.origin);
						if (!shouldCache(url)) return;
						if (await cache.match(url.href, { ignoreVary: true })) return;
						const res = await fetch(url.href);
						if (res && res.ok) await cache.put(url.href, res.clone());
					} catch {
						/* ignore individual asset failures */
					}
				})
			)
		)
	);
});

// Network-first with cache fallback: serves fresh assets when online,
// and falls back to CacheStorage (ignoring Vary/query mismatches) when offline.
self.addEventListener('fetch', (event) => {
	const { request } = event;
	if (request.method !== 'GET') return;

	const url = new URL(request.url);
	if (!shouldCache(url)) return;

	event.respondWith(
		fetch(request)
			.then((response) => {
				if (response && response.ok && (response.type === 'basic' || response.type === 'cors')) {
					const copy = response.clone();
					event.waitUntil(caches.open(CACHE_NAME).then((cache) => cache.put(request.url, copy)).catch(() => {}));
				}
				return response;
			})
			.catch(async () => {
				const cache = await caches.open(CACHE_NAME);
				const cached =
					(await cache.match(request.url, { ignoreVary: true })) ||
					(await cache.match(url.pathname, { ignoreSearch: true, ignoreVary: true }));
				if (cached) return cached;
				if (request.mode === 'navigate') {
					const shell = await cache.match('/', { ignoreVary: true });
					if (shell) return shell;
				}
				return new Response('', { status: 503, statusText: 'Offline' });
			})
	);
});