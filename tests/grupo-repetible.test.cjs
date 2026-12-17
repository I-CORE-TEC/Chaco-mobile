// Grupo repetible (loop) en la app — issue 1499 del back (épica 1491, análisis 1492).
// Cómo se arma la carga (celdas `<loop>::<fila>::<campo>`), qué ve cada fila (RN-L6), qué falta,
// qué viaja (`{<loop>: [{_fila, ...}]}`) y que una carga sin señal se sincroniza después con sus
// filas y el archivo de cada fila asociado a su `fila`.
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {setup, response} = require('./helpers/mobile-runtime.cjs');

const plain = value => JSON.parse(JSON.stringify(value));
const field = (clave, extra = {}) => ({tipo_item: 'campo', clave, tipo: 'STRING', texto: clave, origen: 'pregunta', canal: 'ambos', ...extra});
const FILA_A = '6f1c0d3e-2b44-4f0e-9a51-1b2c3d4e5f60';
const FILA_B = '0a9b8c7d-6e5f-4a3b-8c2d-1e0f9a8b7c6d';
const capturedAt = '2026-10-17T11:00:00-03:00';

const definicion = () => ({
  version: 3,
  acepta_respuestas: true,
  items: [
    {tipo: 'grupo', clave: 'g-datos', titulo: 'Datos', items: [field('cp-hogar', {texto: 'Hogar'})]},
    {tipo: 'grupo', clave: 'g-hogar', titulo: 'Integrantes',
      repetible: {etiqueta_fila: 'Integrante', texto_boton: 'Agregar integrante', maximo: 50},
      items: [
        field('cp-nombre', {texto: 'Nombre', obligatorio: true}),
        field('cp-edad', {texto: 'Edad', tipo: 'INT'}),
        field('cp-escuela', {texto: 'Escuela', obligatorio: true,
          condicion: {modo: 'todas', reglas: [{fuente: 'cp-edad', op: 'lt', valor: 18}]}}),
        field('cp-dni', {texto: 'Foto del DNI', tipo: 'ARCHIVO'}),
      ]},
    {tipo: 'grupo', clave: 'g-cierre', titulo: 'Cierre', items: [
      field('cp-menores', {texto: 'Motivo', condicion: {modo: 'todas',
        reglas: [{fuente: 'cp-edad', op: 'lt', valor: 18, filas: 'alguna'}]}}),
    ]},
  ],
});

const valores = (extra = {}) => ({
  'cp-hogar': 'Casa',
  'g-hogar': [FILA_A, FILA_B],
  [`g-hogar::${FILA_A}::cp-nombre`]: 'Ana',
  [`g-hogar::${FILA_A}::cp-edad`]: '40',
  [`g-hogar::${FILA_A}::cp-escuela`]: 'no se pedía',
  [`g-hogar::${FILA_B}::cp-edad`]: '9',
  ...extra,
});

const evaluar = async (v = valores()) => {
  const {definition: api} = await setup();
  return {api, design: api.evaluarDiseno(definicion(), {valores: v, identidad: {}, contacto: {}, apoderado: {}}, capturedAt)};
};

test('cada fila es una tarjeta con sus celdas y lo que esa fila tiene que ver (RN-L6)', async () => {
  const {design} = await evaluar();
  const loop = design.grupos.find(grupo => grupo.clave === 'g-hogar');
  assert.equal(loop.textoBoton, 'Agregar integrante');
  assert.deepEqual(loop.filas.map(fila => [fila.etiqueta, fila.items.map(item => item.campoClave)]), [
    ['Integrante 1', ['cp-nombre', 'cp-edad', 'cp-dni']],
    ['Integrante 2', ['cp-nombre', 'cp-edad', 'cp-escuela', 'cp-dni']],
  ]);
  assert.equal(loop.filas[1].items[0].clave, `g-hogar::${FILA_B}::cp-nombre`);
  // Los campos del loop no son campos sueltos.
  assert.deepEqual(design.campos.map(campo => campo.clave), ['cp-hogar', 'cp-menores']);
  // Desde afuera: alguna fila es menor.
  assert.ok(design.visibles.has('cp-menores'));
});

test('lo que falta se nombra con su fila y lo oculto en una fila no se exige', async () => {
  const {api, design} = await evaluar();
  assert.deepEqual(plain(api.problemasDeLaCarga(design)), [
    'Nombre (Integrante 2): Este campo es obligatorio.',
    'Escuela (Integrante 2): Este campo es obligatorio.',
  ]);
  const paso = design.grupos.find(grupo => grupo.clave === 'g-hogar');
  assert.equal(api.problemasDeLaCarga(design, [paso]).length, 2);
});

test('viajan las filas en la forma del back, sin lo oculto de cada fila', async () => {
  const {api, design} = await evaluar(valores({[`g-hogar::${FILA_B}::cp-nombre`]: 'Leo', [`g-hogar::${FILA_B}::cp-escuela`]: 'N° 5'}));
  const datos = api.datosDelDiseno(definicion(), design);
  assert.deepEqual(plain(datos.respuestas['g-hogar']), [
    {_fila: FILA_A, 'cp-nombre': 'Ana', 'cp-edad': '40'},
    {_fila: FILA_B, 'cp-nombre': 'Leo', 'cp-edad': '9', 'cp-escuela': 'N° 5'},
  ]);
});

test('agregar hasta el tope, quitar borra las celdas y recuperar arma las celdas de nuevo', async () => {
  const {api} = await evaluar();
  const grupo = api.gruposDelDiseno(definicion()).find(g => g.clave === 'g-hogar');
  const id = api.nuevoIdDeFila();
  assert.match(id, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  const conTres = api.conFilaAgregada(valores(), grupo, id);
  assert.deepEqual(plain(conTres['g-hogar']), [FILA_A, FILA_B, id]);
  const sinA = api.sinFila(conTres, grupo, FILA_A);
  assert.deepEqual(plain(sinA['g-hogar']), [FILA_B, id]);
  assert.equal(Object.keys(sinA).some(clave => clave.includes(FILA_A)), false);
  const llenas = {'g-hogar': Array.from({length: 50}, (_, n) => `f${n}`)};
  assert.equal(api.conFilaAgregada(llenas, grupo, 'otra'), llenas);

  const vuelta = api.respuestasAplanadas(definicion(), {'cp-hogar': 'Casa', 'g-hogar': [
    {_fila: FILA_A, 'cp-nombre': 'Ana', 'cp-dni': {archivo_adjunto: true, nombre: 'dni.jpg'}},
  ]});
  assert.deepEqual(plain(vuelta), {'cp-hogar': 'Casa', 'g-hogar': [FILA_A], [`g-hogar::${FILA_A}::cp-nombre`]: 'Ana'});
  assert.deepEqual(plain(api.clavesVigentes(definicion())), ['cp-hogar', 'cp-menores', 'g-hogar']);
});

test('sin señal: la carga con filas se sincroniza después y el archivo sube con su fila', async () => {
  const r = await setup('android');
  const d = definicion();
  const archivo = {uri: 'file:///dni-leo.jpg', fileName: 'dni-leo.jpg', mimeType: 'image/jpeg', size: 100};
  const v = valores({[`g-hogar::${FILA_B}::cp-nombre`]: 'Leo', [`g-hogar::${FILA_B}::cp-escuela`]: 'N° 5',
    [`g-hogar::${FILA_B}::cp-dni`]: archivo});
  const design = r.definition.evaluarDiseno(d, {valores: v, identidad: {}, contacto: {}, apoderado: {}}, capturedAt);
  r.setOnline(false);
  const saved = await r.service.saveBecasFormulario({relevamiento_id: 1, version_capturada: 3,
    definicion_formulario: d, campos_definicion: r.definition.camposDelDiseno(d),
    respuestas: r.definition.datosDelDiseno(d, design).respuestas});
  const local = JSON.parse(r.sql.prepare('SELECT payload_json FROM outbox_relevamientos WHERE local_id=?').get(saved.record.local_id).payload_json);
  assert.equal(local.adjuntos_formulario.length, 1);
  assert.equal(local.adjuntos_formulario[0].key, `cp-dni#${FILA_B}`);
  assert.equal(local.adjuntos_formulario[0].fila, FILA_B);
  assert.equal(local.adjuntos_formulario[0].label, 'Foto del DNI (Integrante 2)');
  assert.equal(local.respuestas['g-hogar'][1]['cp-dni'].archivo_adjunto, true);

  r.setOnline(true);
  const subidas = [];
  let alta;
  r.setFetch(async (url, options) => {
    if (url.endsWith('/adjuntos/')) subidas.push(Object.fromEntries(options.body.fields.filter(([clave]) => clave !== 'archivo')));
    else alta = JSON.parse(options.body);
    return response(201, {id: 99});
  });
  assert.equal((await r.service.syncPendingOperations()).synced, 1);
  assert.deepEqual(alta.respuestas['g-hogar'].map(fila => fila._fila), [FILA_A, FILA_B]);
  assert.deepEqual(subidas, [{clave: 'cp-dni', fila: FILA_B}]);
});

test('Plazas: el ingreso y el egreso mandan las filas con el mismo criterio por celda', async () => {
  const r = await setup();
  const plazas = r.load('./plazasIngresoApi');
  const v = valores({[`g-hogar::${FILA_B}::cp-nombre`]: 'Leo'});
  const design = r.definition.evaluarDiseno(definicion(), {valores: v, identidad: {}, contacto: {}, apoderado: {}}, capturedAt);
  const respuestas = plazas.respuestasDeIngreso(design.campos, design.efectivas, design.grupos);
  assert.deepEqual(plain(respuestas['g-hogar']), [
    {_fila: FILA_A, 'cp-nombre': 'Ana', 'cp-edad': 40},
    {_fila: FILA_B, 'cp-nombre': 'Leo', 'cp-edad': 9},
  ]);
  assert.deepEqual(plain(plazas.respuestasDeEgreso(design.campos, design.efectivas, design.grupos)['g-hogar']),
    plain(respuestas['g-hogar']));
});
