// Navegación de Becas: aviso al cerrar sesión con algo sin enviar y Atrás con un relevamiento abierto.
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const React = require('react');
const renderer = require('react-test-renderer');
const {transformSync} = require('@babel/core');
global.IS_REACT_ACT_ENVIRONMENT = true;

async function montar({pendientes = 0, borrador = false} = {}) {
  const captura = {alertas: [], salidas: 0};
  const pantalla = nombre => ({__esModule: true, default: props => {
    captura[nombre] = props;
    return props.children || null;
  }});
  const avisos = {noLeidos: 0, avisos: [], alSincronizar() {}, alRefrescarRelevamientos() {}};
  const mocks = {
    react: React, 'react-native': {View: 'View'},
    '../services/conectividad': {escucharReconexion: () => () => {}},
    '../services/sincronizacionPeriodica': {repetirMientrasActiva: () => () => {}},
    '../context/AuthContext': {useAuth: () => ({user: {id: 7, nombre: 'Ana'}, logout: () => {captura.salidas += 1;}})},
    '../context/ToastContext': {useToast: () => ({showToast() {}, showAlert: (...args) => captura.alertas.push(args)})},
    '../hooks/useBotonAtras': {__esModule: true, default: opciones => {captura.atras = opciones;}},
    '../hooks/useAvisos': {__esModule: true, default: () => avisos},
    '../services/relevamientoService': {__esModule: true, default: {
      syncPendingOperations: async () => ({}), getPendingCount: async () => pendientes, getRelevamientos: async () => ({records: []}),
    }},
    '../services/becasBorrador': {hayBorradoresBecas: async () => borrador},
    '../utils/syncManual': {resumenSyncManual: () => ({})},
    '../screens/HomeScreen': pantalla('inicio'), '../screens/RelevamientosScreen': pantalla('lista'),
    '../screens/RelevamientoDetailScreen': pantalla('detalle'), '../screens/CuentaScreen': pantalla('cuenta'),
    '../components/Banner': pantalla('banner'), '../components/BottomNav': pantalla('barra'),
    '../components/AvisosBandeja': pantalla('bandeja'), '../components/PageTransition': pantalla('transicion'),
  };
  const filename = path.join(__dirname, '../src/navigation/BecasApp.js');
  const {code} = transformSync(fs.readFileSync(filename, 'utf8'), {filename, babelrc: false, configFile: false,
    plugins: ['@babel/plugin-transform-react-jsx', '@babel/plugin-transform-modules-commonjs']});
  const module = {exports: {}};
  vm.runInNewContext('(function(require,module,exports){' + code + '\n})', {console, setTimeout, clearTimeout})(name => {
    assert.ok(mocks[name], 'Missing mock: ' + name);
    return mocks[name];
  }, module, module.exports);
  let tree;
  await renderer.act(async () => {tree = renderer.create(React.createElement(module.exports.default));});
  const act = fn => renderer.act(async () => {await fn();});
  return {captura, act, close: () => act(() => tree.unmount())};
}

test('cerrar sesión sin nada pendiente sale directo', async () => {
  const ui = await montar();
  try {
    await ui.act(() => ui.captura.barra.onTabPress('Cuenta'));
    await ui.act(() => ui.captura.cuenta.onLogout());
    assert.equal(ui.captura.alertas.length, 0); assert.equal(ui.captura.salidas, 1);
  } finally {await ui.close();}
});

for (const [caso, opciones, texto] of [
  ['un envío sin sincronizar', {pendientes: 1}, /^Tenés 1 envío sin sincronizar; queda en este teléfono/],
  ['varios envíos y un borrador', {pendientes: 3, borrador: true}, /^Tenés 3 envíos sin sincronizar[^]*a medio cargar/],
  ['solo un borrador', {borrador: true}, /^Hay una persona a medio cargar/],
]) test(`cerrar sesión con ${caso} avisa y sale solo si se confirma`, async () => {
  const ui = await montar(opciones);
  try {
    await ui.act(() => ui.captura.barra.onTabPress('Cuenta'));
    await ui.act(() => ui.captura.cuenta.onLogout());
    assert.equal(ui.captura.salidas, 0);
    const [titulo, mensaje, botones] = ui.captura.alertas[0];
    assert.equal(titulo, 'Cerrar sesión'); assert.match(mensaje, texto);
    assert.deepEqual([...botones].map(boton => boton.text), ['Cancelar', 'Salir']);
    await ui.act(() => botones[1].onPress());
    assert.equal(ui.captura.salidas, 1);
  } finally {await ui.close();}
});

test('Atrás con un relevamiento abierto lo decide su pantalla; al cerrarla vuelve a la lista y después a Inicio', async () => {
  const ui = await montar();
  try {
    assert.equal(ui.captura.atras.activo, false);
    await ui.act(() => ui.captura.barra.onTabPress('Relevamientos'));
    await ui.act(() => ui.captura.lista.onOpenRelevamiento(1));
    assert.equal(ui.captura.atras.activo, true);
    let pedidos = 0;
    ui.captura.detalle.atrasRef.current = () => {pedidos += 1;};
    await ui.act(() => ui.captura.atras.alAtras());
    assert.equal(pedidos, 1);
    await ui.act(() => ui.captura.detalle.onClose());
    assert.equal(ui.captura.barra.activeTab, 'Relevamientos');
    await ui.act(() => ui.captura.atras.alAtras());
    assert.equal(ui.captura.barra.activeTab, 'Inicio'); assert.equal(ui.captura.atras.activo, false);
  } finally {await ui.close();}
});
