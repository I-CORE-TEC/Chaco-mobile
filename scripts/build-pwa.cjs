const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const root = path.resolve(__dirname, '..', process.env.PWA_DIST || 'dist');
const files = dir => fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
  const name = path.join(dir, entry.name);
  return entry.isDirectory() ? files(name) : [name];
});
let html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
// The Expo template declares lang="en"; Chrome then offers to translate (and translates names).
// Declare Spanish and opt out of automatic translation, whatever other attributes <html> carries.
html = html.replace(/<html\b([^>]*)>/i, (_tag, attrs) => {
  const rest = attrs.replace(/\s+(lang|translate)\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '').replace(/\s*\/$/, '');
  return `<html lang="es" translate="no"${rest}>`;
});
html = html.replace('</head>', '<meta name="google" content="notranslate" /></head>');
if (!/<html\b[^>]*\blang="es"/i.test(html) || !/<html\b[^>]*\btranslate="no"/i.test(html)
  || !/<meta name="google" content="notranslate"/.test(html)) {
  throw new Error('build-pwa: index.html must declare lang="es", translate="no" and the notranslate meta');
}
// Keep the layout inside the available screen when the on-screen keyboard opens.
// The field app keeps a fixed scale; scrolling is still available on both axes.
html = html.replace(/(<meta name="viewport" content=")[^"]*("\s*\/?>)/,
  '$1width=device-width, initial-scale=1, shrink-to-fit=no, maximum-scale=1, user-scalable=no, interactive-widget=resizes-content$2');
// Load runtime settings before Expo executes the application bundle.
html = html.replace('<head>', '<head><script src="/runtime-config.js"></script><script src="/pwa-gestures.js"></script><style>html,body,#root{touch-action:pan-x pan-y}</style>');
html = html.replace('</head>', `<link rel="manifest" href="/manifest.webmanifest" />
<meta name="theme-color" content="#F9FAFB" />
<link rel="apple-touch-icon" href="/icons/icon-192.png" /></head>`);
fs.writeFileSync(path.join(root, 'index.html'), html);
const assets = files(root).filter(file => !/\.(map)$/.test(file) && !['sw.js', '_headers'].includes(path.basename(file)));
const revision = crypto.createHash('sha256');
for (const file of assets.sort()) revision.update(fs.readFileSync(file));
const cache = 'datanach-shell-' + revision.digest('hex').slice(0, 16);
const urls = assets.map(file => '/' + path.relative(root, file).split(path.sep).join('/'));
fs.writeFileSync(path.join(root, 'sw.js'), `
const CACHE = ${JSON.stringify(cache)};
const ASSETS = ${JSON.stringify(urls)};
const SIGUIENTE = '/__shell-siguiente';
// Una pagina es de esta version solo si todos los bundles que pide estan precargados aca.
const esDeEstaVersion = html => {
  const bundles = html.match(/\\/_expo\\/static\\/[^"'\\s>]+/g) || [];
  return bundles.length > 0 && bundles.every(bundle => ASSETS.includes(bundle));
};
// La ultima pagina que el service worker anterior bajo de la red ya era de esta version.
const yaSeAbrioEstaVersion = async () => {
  for (const key of await caches.keys()) {
    if (!key.startsWith('datanach-shell-') || key === CACHE) continue;
    const cache = await caches.open(key);
    // '/index.html' cubre a los service workers que pisaban su propio shell con la pagina nueva.
    for (const ruta of [SIGUIENTE, '/index.html']) {
      const pagina = await cache.match(ruta);
      if (pagina && esDeEstaVersion(await pagina.text())) return true;
    }
  }
  return false;
};
self.addEventListener('install', event => {
  event.waitUntil((async () => {
    // Atomic install. A partial download never replaces a usable offline shell.
    await (await caches.open(CACHE)).addAll(ASSETS);
    // Por defecto se espera a que se cierren las ventanas. Si la unica abierta ya corre esta
    // version, se activa ahora: esperar la dejaria sin sus archivos al recargar sin red.
    // Activar no recarga la pagina, asi que no interrumpe una captura.
    const ventanas = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    if (ventanas.length <= 1 && await yaSeAbrioEstaVersion()) await self.skipWaiting();
  })());
});
self.addEventListener('activate', event => {
  event.waitUntil(caches.keys().then(keys => Promise.all(keys
    .filter(key => key.startsWith('datanach-shell-') && key !== CACHE)
    .map(key => caches.delete(key)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', event => {
  const url = new URL(event.request.url);
  // Never cache API responses, tokens, uploads or arbitrary remote documents.
  if (event.request.method !== 'GET' || url.origin !== self.location.origin
    || url.pathname.startsWith('/api/')) return;
  if (url.pathname === '/runtime-config.js') {
    // Network first for environment changes; preserve the last configuration
    // offline together with the shell. No API/token response is cached.
    event.respondWith(caches.open(CACHE).then(async cache => {
      try {
        const response = await fetch(event.request, { cache: 'no-store' });
        if (!response.ok) throw new Error('Runtime configuration unavailable');
        await cache.put('/runtime-config.js', response.clone());
        return response;
      } catch {
        return cache.match('/runtime-config.js');
      }
    }));
  } else if (event.request.mode === 'navigate') {
    // Red primero. El shell cacheado conserva los headers que tenia al guardarse, CSP
    // incluida, y el nombre del cache solo cambia si cambian los bytes de los archivos:
    // servirlo sin revalidar dejaba al dispositivo clavado con una politica vieja para
    // siempre, sin forma de actualizarlo salvo borrar los datos del sitio a mano.
    event.respondWith(caches.open(CACHE).then(async cache => {
      try {
        const response = await fetch(event.request);
        // Un 5xx del servidor no vale mas que el shell que ya funciona.
        if (response.ok) {
          // La pagina de otra version pide bundles que este cache no tiene: guardarla como
          // shell dejaba la app en blanco al recargar sin red. Se anota aparte para el
          // service worker nuevo. Un portal cautivo tampoco reemplaza el shell.
          const html = await response.clone().text();
          const propia = esDeEstaVersion(html);
          if (propia || html.includes('/_expo/static/')) {
            await cache.put(propia ? '/index.html' : SIGUIENTE, response.clone());
          }
          return response;
        }
      } catch {}
      // Sin red seguimos sirviendo el shell: la captura en campo no se interrumpe.
      return cache.match('/index.html');
    }));
  } else if (ASSETS.includes(url.pathname)) {
    event.respondWith(caches.open(CACHE).then(async cache =>
      (await cache.match(url.pathname)) || fetch(event.request)));
  }
});
`);
console.log('PWA:', cache, urls.length, 'archivos precargados');
