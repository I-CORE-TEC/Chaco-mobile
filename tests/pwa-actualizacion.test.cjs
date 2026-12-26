// El shell offline nunca mezcla la página de una versión con los archivos de otra: corre el
// sw.js que genera scripts/build-pwa.cjs con caches, red y ventanas simuladas.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { execFileSync } = require('node:child_process');
const script = path.resolve(__dirname, '..', 'scripts', 'build-pwa.cjs');
const ORIGEN = 'https://app.test';

function construir(version) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'chaco-pwa-sw-'));
  const bundle = `/_expo/static/js/web/index-${version}.js`;
  try {
    fs.mkdirSync(path.join(dir, path.dirname(bundle)), { recursive: true });
    fs.writeFileSync(path.join(dir, bundle), `// ${version}`);
    fs.writeFileSync(path.join(dir, 'runtime-config.js'), '');
    fs.writeFileSync(path.join(dir, 'index.html'), `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8" /></head><body><script src="${bundle}" defer></script></body></html>`);
    execFileSync(process.execPath, [script], { env: { ...process.env, PWA_DIST: dir }, stdio: 'pipe' });
    const leer = (nombre) => fs.readFileSync(path.join(dir, nombre), 'utf8');
    return { bundle, sw: leer('sw.js'), archivos: { '/index.html': leer('index.html'), '/runtime-config.js': '', [bundle]: leer(bundle) } };
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

function navegador() {
  const guardados = new Map();
  const nav = { red: {}, ventanas: 1, guardados };
  const rutaDe = (pedido) => new URL(typeof pedido === 'string' ? pedido : pedido.url, ORIGEN).pathname;
  const fetch = async (pedido) => {
    if (!nav.red) throw new TypeError('Failed to fetch');
    const cuerpo = nav.red[rutaDe(pedido) === '/' ? '/index.html' : rutaDe(pedido)];
    return new Response(cuerpo ?? 'no', { status: cuerpo === undefined ? 404 : 200 });
  };
  const caches = {
    keys: async () => [...guardados.keys()],
    delete: async (nombre) => guardados.delete(nombre),
    open: async (nombre) => {
      if (!guardados.has(nombre)) guardados.set(nombre, new Map());
      const entradas = guardados.get(nombre);
      return {
        match: async (pedido) => entradas.get(rutaDe(pedido))?.clone(),
        put: async (pedido, respuesta) => { entradas.set(rutaDe(pedido), respuesta); },
        addAll: async (rutas) => {
          for (const ruta of rutas) {
            const respuesta = await fetch(ruta);
            if (!respuesta.ok) throw new TypeError(ruta);
            entradas.set(ruta, respuesta);
          }
        },
      };
    },
  };
  nav.serviceWorker = (codigo) => {
    const oyentes = {};
    const worker = { activadoSinEsperar: false };
    const self = {
      location: { origin: ORIGEN },
      addEventListener: (tipo, fn) => { oyentes[tipo] = fn; },
      skipWaiting: async () => { worker.activadoSinEsperar = true; },
      clients: { claim: async () => {}, matchAll: async () => Array(nav.ventanas).fill({}) },
    };
    vm.runInNewContext(codigo, { self, caches, fetch, URL, console });
    const disparar = async (tipo) => { let espera; oyentes[tipo]({ waitUntil: (p) => { espera = p; } }); await espera; };
    worker.instalar = () => disparar('install');
    worker.activar = () => disparar('activate');
    worker.pedir = async (ruta, mode = 'no-cors') => {
      let respuesta;
      oyentes.fetch({ request: { method: 'GET', mode, url: ORIGEN + ruta }, respondWith: (p) => { respuesta = p; } });
      return respuesta;
    };
    worker.abrir = async () => (await worker.pedir('/', 'navigate')).text();
    return worker;
  };
  return nav;
}

async function conVersionInstalada(version) {
  const nav = navegador();
  nav.red = version.archivos;
  const sw = nav.serviceWorker(version.sw);
  await sw.instalar(); await sw.activar();
  return { nav, sw };
}
const v1 = construir('aaa');
const v2 = construir('bbb');

test('sin red después de publicar otra versión se sirve la página anterior con su propio bundle', async () => {
  const { nav, sw } = await conVersionInstalada(v1);
  nav.red = v2.archivos;
  assert.ok((await sw.abrir()).includes(v2.bundle), 'con red abre la versión nueva');
  nav.red = null;
  assert.ok((await sw.abrir()).includes(v1.bundle));
  assert.equal(await (await sw.pedir(v1.bundle)).text(), '// aaa');
});

test('la versión nueva se activa sola si la única ventana ya la está usando, y funciona sin red', async () => {
  const { nav, sw } = await conVersionInstalada(v1);
  nav.red = v2.archivos;
  await sw.abrir();
  const nuevo = nav.serviceWorker(v2.sw);
  await nuevo.instalar();
  assert.equal(nuevo.activadoSinEsperar, true);
  await nuevo.activar();
  nav.red = null;
  assert.ok((await nuevo.abrir()).includes(v2.bundle));
  assert.equal(await (await nuevo.pedir(v2.bundle)).text(), '// bbb');
  assert.equal(nav.guardados.size, 1, 'no quedan archivos de la versión anterior');
});

test('repara los teléfonos donde el service worker anterior ya pisó su shell con la página nueva', async () => {
  const { nav } = await conVersionInstalada(v1);
  const [viejo] = nav.guardados.values();
  viejo.set('/index.html', new Response(v2.archivos['/index.html']));
  nav.red = v2.archivos;
  const nuevo = nav.serviceWorker(v2.sw);
  await nuevo.instalar();
  assert.equal(nuevo.activadoSinEsperar, true);
});

test('espera si la ventana sigue en la versión anterior o si hay más de una abierta', async () => {
  const { nav, sw } = await conVersionInstalada(v1);
  nav.red = v2.archivos;
  const enVieja = nav.serviceWorker(v2.sw);
  await enVieja.instalar();
  assert.equal(enVieja.activadoSinEsperar, false);
  await sw.abrir();
  nav.ventanas = 2;
  const conDos = nav.serviceWorker(v2.sw);
  await conDos.instalar();
  assert.equal(conDos.activadoSinEsperar, false);
});

test('la misma versión refresca el shell guardado y un portal cautivo no lo reemplaza', async () => {
  const { nav, sw } = await conVersionInstalada(v1);
  nav.red = { ...v1.archivos, '/index.html': v1.archivos['/index.html'] + '<!-- cabeceras nuevas -->' };
  await sw.abrir();
  nav.red = { '/index.html': '<html>Iniciá sesión en la red WiFi</html>' };
  await sw.abrir();
  nav.red = null;
  const html = await sw.abrir();
  assert.ok(html.includes(v1.bundle) && html.includes('cabeceras nuevas'));
});
