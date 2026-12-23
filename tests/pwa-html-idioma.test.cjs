// La PWA se declara en español y sin traducción automática (#1439).
// Corre scripts/build-pwa.cjs sobre un index.html con la plantilla por defecto de Expo.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const script = path.resolve(__dirname, '..', 'scripts', 'build-pwa.cjs');

function construir(htmlInicial) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'chaco-pwa-idioma-'));
  try {
    fs.writeFileSync(path.join(dir, 'index.html'), htmlInicial);
    execFileSync(process.execPath, [script], { env: { ...process.env, PWA_DIST: dir }, stdio: 'pipe' });
    return fs.readFileSync(path.join(dir, 'index.html'), 'utf8');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}
const plantilla = (tag) => `<!DOCTYPE html>\n${tag}\n<head>\n<meta charset="utf-8" />\n<meta name="viewport" content="width=device-width, initial-scale=1" /></head><body><div id="root"></div></body></html>`;
const etiquetaHtml = (html) => html.match(/<html\b[^>]*>/i)[0];

test('el HTML generado declara lang="es" y translate="no" en <html>', () => {
  const tag = etiquetaHtml(construir(plantilla('<html lang="en">')));
  assert.match(tag, /\blang="es"/);
  assert.match(tag, /\btranslate="no"/);
  assert.doesNotMatch(tag, /lang="en"/);
});

test('el HTML generado trae <meta name="google" content="notranslate"> dentro del <head>', () => {
  const html = construir(plantilla('<html lang="en">'));
  const head = html.slice(html.indexOf('<head>'), html.indexOf('</head>'));
  assert.match(head, /<meta name="google" content="notranslate"\s*\/?>/);
});

test('el parche tolera otros atributos en <html> y no duplica lang ni translate', () => {
  const tag = etiquetaHtml(construir(plantilla('<html class="x" lang="en" dir="ltr" translate="yes">')));
  assert.equal((tag.match(/\blang=/g) || []).length, 1);
  assert.equal((tag.match(/\btranslate=/g) || []).length, 1);
  assert.match(tag, /lang="es"/);
  assert.match(tag, /translate="no"/);
  assert.match(tag, /class="x"/);
  assert.match(tag, /dir="ltr"/);
});

test('el build FALLA si el HTML no tiene una etiqueta <html> que parchear', () => {
  assert.throws(() => construir('<!DOCTYPE html><head></head><body></body>'), /lang="es"/);
});

test('un <html> sin lang también queda en español', () => {
  const tag = etiquetaHtml(construir(plantilla('<html>')));
  assert.match(tag, /lang="es"/);
  assert.match(tag, /translate="no"/);
});
