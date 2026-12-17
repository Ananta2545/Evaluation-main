// Only handle chat navigations. Never cache API responses, tokens or private messages.
self.addEventListener('install', (event) => event.waitUntil(self.skipWaiting()));
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));
self.addEventListener('fetch', (event) => {
	const { request } = event;
	if (request.mode !== 'navigate' || !/^\/chats(?:\/|$)/.test(new URL(request.url).pathname)) return;
	event.respondWith((self.navigator.onLine ? fetch(request, { cache: 'no-store' }) : Promise.reject()).catch(() => new Response(`<!doctype html>
<html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Offline · Vedaz Chat</title>
<body style="font:16px system-ui;max-width:30rem;margin:15vh auto;padding:1rem;color:#641368">
<h1>You're offline</h1><p>Pending texts stay on this device. Chat will reopen when the connection returns.</p>
<button onclick="location.reload()">Try again</button>
<script>window.addEventListener('online',()=>location.reload())</script></body></html>`,
		{ headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } })));
});
