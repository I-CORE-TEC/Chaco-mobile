// Sectores organizados en piezas (Cambio 711 de Chaco-Back): normalización, contadores, bloques por pieza,
// camas bloqueadas y qué pasa contra un servidor que todavía no manda esos campos.
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {setup} = require('./helpers/mobile-runtime.cjs');

const plano = valor => JSON.parse(JSON.stringify(valor ?? null));
const servicio = async () => (await setup()).load('./plazasApi');
const cama = (id, codigo, extra = {}) => ({id, codigo, tipo: 'CAMA', estado: 'disponible', persona: null, acciones: [], ...extra});
const RESUMEN = {total: 5, libres: 1, ocupadas: 1, reservadas: 3, prestadas: 0, fuera_servicio: 0, bloqueadas: 2};
const MAPA = {
  dispositivo: {id: 3}, edificio: {id: 9}, resumen: RESUMEN, puede: {},
  sectores: [{id: 1, nombre: 'Familias', resumen: RESUMEN,
    piezas: [{id: 8, numero: 2, compartida: true}, {id: 7, numero: 1, compartida: false}],
    plazas: [
      cama(10, '1-01', {pieza_id: 7, estado: 'ocupada', persona: {nombre: 'Gómez, Walter', dni: null}}),
      cama(11, '1-02', {pieza_id: 7, estado: 'reservada', bloqueada: true, ingreso_familiar: true, acciones: ['fuera_servicio']}),
      cama(12, '1-03', {pieza_id: 7, estado: 'reservada', bloqueada: true, ingreso_familiar: false}),
      cama(13, '2-01', {pieza_id: 8}),
      cama(14, 'S-01', {pieza_id: null, estado: 'reservada'}),
    ]}],
};

test('contadores: las bloqueadas salen de las reservadas y tienen su propio chip', async () => {
  const p = await servicio();
  assert.deepEqual(plano(p.chipsDeResumen(RESUMEN).map(c => c.texto)), ['1 libre', '1 ocupada', '1 reservada', '2 bloqueadas']);
  const bloqueadas = p.chipsDeResumen(RESUMEN).find(c => c.clave === 'bloqueadas');
  assert.equal(bloqueadas.abrev, 'Bloqueadas');
  assert.equal(bloqueadas.tono, 'gray');
  // El mapa guardado se vuelve a normalizar después de una acción: no se resta dos veces.
  assert.equal(p.normalizarMapa(p.normalizarMapa(MAPA)).sectores[0].resumen.reservadas, 3);
  assert.equal(p.chipsDeResumen(p.normalizarResumen(RESUMEN)).find(c => c.clave === 'reservadas').cantidad, 1);
  assert.equal(p.chipsDeResumen({total: 2, reservadas: 0, bloqueadas: 2}, {todos: true}).find(c => c.clave === 'reservadas').cantidad, 0, 'nunca negativo');
});

test('bloques: uno por pieza en orden, con su título, y las camas sin pieza al final', async () => {
  const p = await servicio();
  const [sector] = p.normalizarMapa(MAPA).sectores;
  const bloques = p.bloquesDeSector(sector);
  assert.deepEqual(plano(bloques.map(b => b.titulo)), ['Pieza 1 · 3 camas · No se comparte', 'Pieza 2 · 1 cama · Se comparte', 'Sin pieza']);
  assert.deepEqual(plano(bloques.map(b => b.plazas.map(x => x.id))), [[10, 11, 12], [13], [14]]);
});

test('buscador: oculta las piezas sin resultados y el título conserva el total de camas de la pieza', async () => {
  const p = await servicio();
  const [sector] = p.filtrarMapa(p.normalizarMapa(MAPA), 'gomez');
  const bloques = p.bloquesDeSector(sector);
  assert.deepEqual(plano(bloques.map(b => [b.titulo, b.plazas.length])), [['Pieza 1 · 3 camas · No se comparte', 1]]);
});

test('cama bloqueada: estado, texto, etiqueta, motivo y el botón «Es de la misma familia» solo con ingreso_familiar', async () => {
  const p = await servicio();
  const [, conPermiso, sinPermiso, libre, reservada] = p.normalizarMapa(MAPA).sectores[0].plazas;
  assert.equal(p.estadoDeCama(conPermiso).titulo, 'Bloqueada');
  assert.equal(p.estadoDeCama(conPermiso).tono, 'gray');
  assert.equal(p.estadoDeCama(reservada).titulo, 'Reservada');
  assert.equal(p.textoDeCama(conPermiso), 'Bloqueada');
  assert.equal(p.etiquetaDeCama(conPermiso), 'Cama 1-02, bloqueada');
  assert.equal(p.motivoDeBloqueada(conPermiso), 'La pieza no se comparte y la está usando otra familia.');
  assert.equal(p.motivoDeBloqueada(libre), '');
  assert.deepEqual(plano(p.accionesDePlaza(conPermiso)), [
    {accion: 'ingresar_familiar', titulo: 'Es de la misma familia'}, {accion: 'fuera_servicio', titulo: 'Sacar de servicio'}]);
  assert.deepEqual(plano(p.accionesDePlaza(sinPermiso)), []);
  assert.deepEqual(plano(p.accionesDePlaza({acciones: ['ingresar_familiar']})), [], 'el servidor no la manda como acción');
});

test('servidor sin piezas: sectores, contadores y camas quedan como hoy', async () => {
  const p = await servicio();
  const viejo = p.normalizarMapa({sectores: [{id: 1, nombre: 'Aula', resumen: {total: 1, reservadas: 1}, plazas: [cama(1, 'A-1', {estado: 'reservada'})]}]});
  const [sector] = viejo.sectores;
  assert.deepEqual(plano(sector.piezas), []);
  assert.equal(p.bloquesDeSector(sector), null);
  assert.equal(sector.plazas[0].bloqueada, false);
  assert.equal(sector.plazas[0].ingreso_familiar, false);
  assert.equal(p.textoDeCama(sector.plazas[0]), 'Reserv.');
  assert.deepEqual(plano(p.chipsDeResumen(sector.resumen).map(c => c.texto)), ['1 reservada']);
});

test('vínculo familiar: la acción aparece solo en una cama ocupada con puede_vincular; sin el campo, como antes', async () => {
  const p = await servicio();
  const ocupada = cama(10, '1-01', {estado: 'ocupada', estadia_id: 900, acciones: ['egresar', 'reubicar']});
  const acciones = (plaza) => plano(p.accionesDePlaza(plaza).map(a => a.accion));
  assert.deepEqual(acciones({...ocupada, puede_vincular: true}), ['vincular', 'egresar', 'reubicar']);
  assert.deepEqual(acciones(ocupada), ['egresar', 'reubicar']);
  assert.deepEqual(acciones({...ocupada, puede_vincular: true, estadia_id: null}), ['egresar', 'reubicar']);
  assert.deepEqual(acciones(cama(11, '1-02', {puede_vincular: true, acciones: ['ingresar']})), ['ingresar']);
  assert.equal(p.normalizarMapa(MAPA).puede.vincular, false);
  assert.equal(p.normalizarMapa({...MAPA, puede: {vincular: true}}).puede.vincular, true);
  assert.equal(p.normalizarMapa(MAPA).sectores[0].plazas[0].puede_vincular, false);
});
