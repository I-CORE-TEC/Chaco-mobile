// La PWA abre en pantalla completa (Android oculta la barra de navegación) y cae a standalone si el navegador no
// la soporta; la detección de «instalada» tiene que reconocer también el modo fullscreen.
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const {transformSync} = require('@babel/core');

const root = path.join(__dirname, '..');

function loadPure(relative) {
  const {code} = transformSync(fs.readFileSync(path.join(root, relative), 'utf8'), {
    babelrc: false, configFile: false, plugins: ['@babel/plugin-transform-modules-commonjs']});
  const module = {exports: {}};
  vm.runInNewContext('(function(module,exports){' + code + '\n})', {})(module, module.exports);
  return module.exports;
}

test('El manifest pide fullscreen y cae a standalone', () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(root, 'public/manifest.webmanifest'), 'utf8'));
  assert.equal(manifest.display, 'fullscreen');
  assert.deepEqual(manifest.display_override, ['fullscreen', 'standalone']);
});

test('Instalada: display-mode fullscreen, standalone o minimal-ui no muestran la guía de instalación', () => {
  const {getInstallationHelp} = loadPure('src/services/pwaInstallation.js');
  const android = {userAgent: 'Mozilla/5.0 (Linux; Android 14) Chrome/120 Mobile', platform: 'Linux armv8l', maxTouchPoints: 5};
  const modo = (activo) => (query) => ({matches: query === `(display-mode: ${activo})`});
  assert.ok(getInstallationHelp({navigator: android, matchMedia: modo('browser')}), 'en el navegador sí se muestra');
  for (const activo of ['fullscreen', 'standalone', 'minimal-ui']) {
    assert.equal(getInstallationHelp({navigator: android, matchMedia: modo(activo)}), null, activo);
  }
});
