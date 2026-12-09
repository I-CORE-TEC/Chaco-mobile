// Guarda del caché de Babel en helpers/mobile-runtime.cjs: se cachea solo el texto transpilado.
// Dos setup() del mismo servicio con mocks distintos deben ver cada uno los suyos; si alguien
// cacheara module.exports (o un módulo evaluado), el segundo vería el mock del primero.
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {setup} = require('./helpers/mobile-runtime.cjs');

const mockUbicacion = latitude => ({'expo-location': {getCurrentPositionAsync: async () => ({coords: {latitude}})}});

test('runtime: dos setup() del mismo servicio con mocks distintos ven cada uno los suyos', async () => {
  const a = await setup('android', {mocks: mockUbicacion(1)});
  const b = await setup('android', {mocks: mockUbicacion(2)});
  assert.equal((await a.location.posicionActual()).coords.latitude, 1);
  assert.equal((await b.location.posicionActual()).coords.latitude, 2);
  assert.notEqual(a.location, b.location, 'cada setup() evalúa su propia instancia del módulo');
});

test('runtime: load() repetido en un mismo setup() devuelve la misma instancia; otro setup() no la comparte', async () => {
  const a = await setup('android', {mocks: mockUbicacion(1)});
  assert.equal(a.load('./ubicacion'), a.location);
  const c = await setup('android', {mocks: mockUbicacion(3)});
  assert.equal((await c.location.posicionActual()).coords.latitude, 3);
  assert.equal((await a.location.posicionActual()).coords.latitude, 1, 'el primero no cambia por el segundo');
});
