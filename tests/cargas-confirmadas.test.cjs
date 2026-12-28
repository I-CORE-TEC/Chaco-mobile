// Lo que queda en el teléfono después de enviar, las subidas colgadas, la base que no abre y los
// borradores de Becas.
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {setup, response} = require('./helpers/mobile-runtime.cjs');

const UUID = '11111111-1111-4111-a111-111111111111';
const FOTO = `data:image/jpeg;base64,${'A'.repeat(4000)}`;
const adjunto = (key, uri = FOTO) => ({key, clave: key, fileName: `${key}.jpg`, mimeType: 'image/jpeg', uri, size: 3000, scope: 'globales', field_id: key});
const carga = (extra = {}) => ({backend: 'django_becas', _owner_user_id: '7', relevamiento_id: 1, client_uuid: UUID,
  capturado_en: '2026-10-08T12:00:00-03:00', version_capturada: 3, celular: '3624100200', email_contacto: 'qa@example.com',
  observaciones: '12345678', gps_lat: '-27.45', gps_lng: '-58.98', respuestas: {'pg-1': 'dato de salud'},
  datos_identificacion: {dni: '12345678', nombre: 'Ana', apellido: 'Perez', fecha_nacimiento: '1990-01-01', sexo: 'F'}, ...extra});

function insertar(r, id, payload, {type = 'insert_relevamiento', status = 'PENDING'} = {}) {
  const json = JSON.stringify(payload);
  r.sql.prepare(`INSERT INTO local_relevamientos (local_id,client_uuid,created_at,updated_at,payload_json,synced,observaciones)
    VALUES (?,?,'2026-10-08T15:00:00Z','now',?,?,?)`).run(id, payload.client_uuid || null, json, status === 'SYNCED' ? 1 : 0, payload.observaciones || '');
  r.sql.prepare(`INSERT INTO outbox_relevamientos (local_id,op_id,type,payload_json,created_at,updated_at,status)
    VALUES (?,?,?,?,'2026-10-08T15:00:00Z','now',?)`).run(id, id, type, json, status);
}
const outbox = (r, id) => r.sql.prepare('SELECT * FROM outbox_relevamientos WHERE local_id=?').get(id);
const local = (r, id) => r.sql.prepare('SELECT * FROM local_relevamientos WHERE local_id=?').get(id);
const guardado = (r, id) => JSON.stringify([outbox(r, id), local(r, id)]);
const archivosFalsos = (existentes = []) => {
  const borrados = [];
  return {borrados, mock: {documentDirectory: 'file:///test/', getInfoAsync: async () => ({exists: true, size: 100}),
    copyAsync: async () => {}, makeDirectoryAsync: async () => {}, readDirectoryAsync: async () => existentes,
    deleteAsync: async uri => {borrados.push(uri);}, EncodingType: {Base64: 'base64'}, readAsStringAsync: async () => 'aW1hZ2U='}};
};
// Un pedido que no contesta nunca: solo termina si lo cortan.
const colgado = options => new Promise((resolve, reject) => {
  options.signal?.addEventListener('abort', () => reject(Object.assign(new Error('Aborted'), {name: 'AbortError'})));
});
// Los plazos de minutos vencen enseguida; se anotan para revisarlos.
const acelerar = r => {
  const plazos = [];
  r.setGlobal('setTimeout', (fn, ms, ...args) => {plazos.push(ms); return setTimeout(fn, ms > 60000 ? 5 : ms, ...args);});
  return plazos;
};

test('Becas: al confirmarse se borran respuestas, contacto, ubicación y fotos; queda la identidad hasta que el servidor la liste', async () => {
  const r = await setup('web');
  insertar(r, 'c1', carga({adjuntos_formulario: [adjunto('foto')]}));
  let lista = [];
  r.setFetch(async (url, options) => {
    if (options?.method === 'POST') return url.endsWith('/adjuntos/') ? response(201, {id: 5}) : response(201, {id: 99});
    return response(200, lista);
  });
  const result = await r.service.syncPendingOperations();
  assert.equal(result.synced, 1);
  for (const dato of ['base64', 'dato de salud', '3624100200', 'qa@example.com', '-27.45', '1990-01-01']) {
    assert.ok(!guardado(r, 'c1').includes(dato), `quedó ${dato}`);
  }
  assert.ok(!JSON.stringify(outbox(r, 'c1')).includes('12345678'));
  // La lista del servidor todavía no trae el caso: el DNI repetido se detecta igual.
  assert.equal((await r.service.evaluarDniDuplicado(1, '12345678')).bloquear, true);
  lista = [{id: 99, client_uuid: UUID, ciudadano_dni: '12345678', ciudadano_nombre: 'Ana', ciudadano_apellido: 'Perez', estado: 'ENVIADO'}];
  await r.service.getBecasFormularios(1);
  assert.ok(!guardado(r, 'c1').includes('12345678'));
  r.setOnline(false);
  const {records} = await r.service.getBecasFormularios(1);
  assert.equal(records.length, 1); assert.equal(records[0].ciudadano_dni, '12345678');
  assert.equal((await r.service.evaluarDniDuplicado(1, '12345678')).bloquear, true);
});

test('Becas: volver a leer el detalle no borra la lista guardada de personas', async () => {
  const r = await setup('web');
  insertar(r, 'c1', carga());
  const lista = [{id: 99, client_uuid: UUID, ciudadano_dni: '12345678', ciudadano_nombre: 'Ana', ciudadano_apellido: 'Perez', estado: 'ENVIADO'}];
  r.setFetch(async (url, options) => {
    if (options?.method === 'POST') return response(201, {id: 99});
    return response(200, url.endsWith('/formularios/') ? lista : {id: 1, estado: 'EN_CURSO', definicion_formulario: {version: 1, items: []}});
  });
  await r.service.syncPendingOperations();
  await r.service.getRelevamientoDetail(1);
  await r.service.getBecasFormularios(1);
  assert.ok((await r.service.getRelevamientoDetail(1)).success); // abrir «Agregar persona»
  const {records} = await r.service.getBecasFormularios(1, {refreshFromRemote: false}); // volver a la lista
  assert.equal(records.map(item => `${item.ciudadano_dni} ${item.ciudadano_apellido}`).join(), '12345678 Perez');
  r.setOnline(false);
  assert.equal((await r.service.evaluarDniDuplicado(1, '12345678')).bloquear, true);
});

test('Becas: lo que no se confirmó no se toca', async () => {
  const r = await setup('web');
  insertar(r, 'c1', carga({adjuntos_formulario: [adjunto('foto')]}));
  r.setFetch(async url => (url.endsWith('/adjuntos/') ? response(500, {}) : response(201, {id: 99})));
  await r.service.syncPendingOperations();
  assert.equal(outbox(r, 'c1').status, 'PENDING');
  assert.ok(outbox(r, 'c1').payload_json.includes(FOTO)); assert.ok(outbox(r, 'c1').payload_json.includes('dato de salud'));
});

test('Becas: al abrir se depuran una vez las cargas enviadas por versiones anteriores, y no las pendientes ni descartadas', async () => {
  const fs = archivosFalsos();
  const r = await setup('android', {mocks: {'expo-file-system/legacy': fs.mock}});
  r.sql.exec("DELETE FROM sync_metadata WHERE key='cargas_confirmadas_depuradas_v1'");
  const propio = 'file:///test/attachments/foto.jpg';
  insertar(r, 'vieja', carga({adjuntos_formulario: [adjunto('a', propio), adjunto('b', 'file:///otra/carpeta.jpg')]}), {status: 'SYNCED'});
  insertar(r, 'pendiente', carga({client_uuid: UUID.replace(/1/g, '2')}));
  insertar(r, 'descartada', carga({client_uuid: UUID.replace(/1/g, '3')}), {status: 'DISCARDED'});
  await r.reload('./relevamientoService').default.getPendingCount();
  assert.ok(!guardado(r, 'vieja').includes('dato de salud'));
  assert.deepEqual(fs.borrados, [propio]);
  for (const id of ['pendiente', 'descartada']) assert.ok(outbox(r, id).payload_json.includes('dato de salud'));
});

test('Becas: una foto colgada vence y la siguiente carga sale en la misma pasada', async () => {
  const r = await setup('web');
  const plazos = acelerar(r);
  insertar(r, 'c1', carga({adjuntos_formulario: [adjunto('foto1'), adjunto('foto2')]}));
  insertar(r, 'c2', carga({client_uuid: UUID.replace(/1/g, '2')}));
  let subidas = 0; let altas = 0;
  r.setFetch(async (url, options) => {
    if (url.endsWith('/adjuntos/')) {subidas += 1; return colgado(options);}
    altas += 1; return response(201, {id: 90 + altas});
  });
  await r.service.syncPendingOperations();
  assert.ok(plazos.some(ms => ms >= 90000 && ms <= 240000));
  assert.equal(subidas, 1, 'vencida una, no insiste con las otras del mismo caso');
  assert.equal(outbox(r, 'c1').status, 'PENDING'); assert.ok(outbox(r, 'c1').payload_json.includes(FOTO));
  assert.equal(outbox(r, 'c2').status, 'SYNCED');
});

test('Becas: finalizar no espera las cargas ni el inicio de otro usuario del teléfono, pero sí los propios', async () => {
  const r = await setup();
  insertar(r, 'ajena', carga({_owner_user_id: '8'}));
  insertar(r, 'inicio_ajeno', {backend: 'django_becas', _owner_user_id: '8', relevamiento_id: 1}, {type: 'iniciar_relevamiento'});
  insertar(r, 'propia', carga({client_uuid: UUID.replace(/1/g, '2')}));
  insertar(r, 'fin', {backend: 'django_becas', _owner_user_id: '7', relevamiento_id: 1}, {type: 'finalizar_relevamiento'});
  let falla = true; const pedidos = [];
  r.setFetch(async url => {
    pedidos.push(url);
    if (url.endsWith('/finalizar/')) return response(200, {id: 1, estado: 'FINALIZADO'});
    return falla ? response(500, {}) : response(201, {id: 99});
  });
  await r.service.syncPendingOperations();
  assert.equal(outbox(r, 'fin').status, 'PENDING', 'la propia sigue pendiente');
  assert.equal(pedidos.length, 1, 'el inicio ajeno no frenó el alta propia');
  falla = false;
  await r.service.retryFailedOperations(); await r.service.syncPendingOperations();
  assert.equal(outbox(r, 'fin').status, 'SYNCED');
  assert.equal(outbox(r, 'ajena').status, 'PENDING'); assert.ok(outbox(r, 'ajena').payload_json.includes('dato de salud'));
});

for (const [modulo, contar] of [['./relevamientoService', m => m.default.getPendingCount()], ['./dispositivosService', m => m.getPendingCount()]]) {
  test(`${modulo}: si la base no abre una vez, el próximo uso vuelve a intentar`, async () => {
    const r = await setup();
    r.setAperturasFallidas(1);
    const servicio = r.reload(modulo);
    await assert.rejects(contar(servicio), /disk I\/O error/);
    assert.equal(await contar(servicio), 0);
  });
}

test('Dispositivos: al confirmarse se borran respuestas y archivos de la fila; una subida colgada vence y no los pierde', async () => {
  const r = await setup('web');
  r.setOnline(false);
  const d = r.load('./dispositivosService');
  await d.enviarResultado(5, {criticidad: 'ALTA', observaciones: 'texto privado', respuestas: {a: 'respuesta privada'},
    fotos: [{uri: FOTO, fileName: 'f.jpg', mimeType: 'image/jpeg', size: 3000}], versionCapturada: 2});
  const fila = () => r.sql.prepare('SELECT * FROM outbox_dispositivos').get();
  const plazos = acelerar(r);
  r.setOnline(true);
  let cuelga = true;
  r.setFetch(async (url, options) => {
    if (url.endsWith('/fotos/')) return cuelga ? colgado(options) : response(201, {id: 1});
    return response(200, {id: 5, avisos: ['Falta una foto']});
  });
  await d.syncPendientes();
  assert.ok(plazos.some(ms => ms >= 90000 && ms <= 240000));
  assert.equal(fila().status, 'PENDING'); assert.ok(fila().payload_json.includes(FOTO));
  cuelga = false;
  r.sql.exec('UPDATE outbox_dispositivos SET next_retry_at = NULL');
  await d.syncPendientes();
  assert.equal(fila().status, 'DONE');
  for (const dato of ['base64', 'texto privado', 'respuesta privada']) assert.ok(!fila().payload_json.includes(dato));
  const envio = await d.getEstadoEnvio(5);
  assert.equal(envio.estado, 'enviado'); assert.equal(envio.version_capturada, 2);
  assert.deepEqual([...envio.avisos], ['Falta una foto']);
  await assert.rejects(d.enviarResultado(5, {criticidad: 'ALTA'}), {code: 'YA_ENVIADO'});
});

test('Dispositivos: al abrir se depuran los enviados por versiones anteriores y se conserva lo que falta decidir', async () => {
  const r = await setup('web');
  const d = r.load('./dispositivosService'); await d.getPendingCount();
  const poner = (op, inspeccion, status, stamp, error = null) => r.sql.prepare(`INSERT INTO outbox_dispositivos
    (op_id,owner_user_id,inspeccion_id,status,payload_json,created_at,updated_at,last_error_json) VALUES (?,'7',?,?,?,?,?,?)`)
    .run(op, inspeccion, status, JSON.stringify({_owner_user_id: '7', inspeccion_id: inspeccion, observaciones: 'texto privado'}), stamp, stamp, error);
  poner('reemplazado', '1', 'DISCARDED', '2026-01-01'); poner('enviado', '1', 'DONE', '2026-01-02');
  poner('conservado', '2', 'DISCARDED', '2026-01-01', '{"conservada":true}'); poner('error', '3', 'FAILED_PERMANENT', '2026-01-01');
  poner('suelto', '4', 'DISCARDED', '2026-01-01');
  await r.reload('./dispositivosService').getPendingCount();
  const con = r.sql.prepare('SELECT op_id FROM outbox_dispositivos WHERE payload_json LIKE ? ORDER BY op_id').all('%privado%').map(x => x.op_id);
  assert.deepEqual(con, ['conservado', 'error', 'suelto']);
});

test('Borrador de Becas: es por usuario, vence a las 48 h y se depura con sus archivos', async () => {
  const dir = 'file:///test/dynamic-question-images';
  const fs = archivosFalsos(['usada.jpg', 'huerfana.jpg']);
  const r = await setup('android', {mocks: {'expo-file-system/legacy': fs.mock}});
  const b = r.load('./becasBorrador');
  r.setNow('2026-12-24T10:00:00Z');
  const datos = {identidad: {dni_numero: '1'}, valores: {foto: {uri: `${dir}/usada.jpg`, dataUri: FOTO}, texto: 'x'}};
  assert.equal(await b.guardarBorradorBecas(1, datos), true);
  assert.ok(![...r.legacy.values()].join('').includes('base64'), 'sin la vista previa');
  assert.equal((await b.leerBorradorBecas(1)).valores.texto, 'x');
  await b.depurarBorradoresBecas(7);
  assert.deepEqual(fs.borrados, [`${dir}/huerfana.jpg`]);
  assert.equal(await b.hayBorradoresBecas(), true);
  r.values.set('user_data', JSON.stringify({id: 8}));
  assert.equal(await b.leerBorradorBecas(1), null); assert.equal(await b.hayBorradoresBecas(), false);
  r.values.set('user_data', JSON.stringify({id: 7}));
  r.setNow('2026-12-26T10:00:01Z');
  assert.equal(await b.leerBorradorBecas(1), null, 'vencido');
  await b.depurarBorradoresBecas(7);
  assert.ok(fs.borrados.includes(`${dir}/usada.jpg`));
  assert.ok(![...r.legacy.keys()].some(clave => clave.startsWith('becas:borrador:')));
});

test('Borrador de Becas en la web: guarda la firma y avisa que faltan las fotos elegidas', async () => {
  const r = await setup('web');
  const b = r.load('./becasBorrador');
  await b.guardarBorradorBecas(1, {valores: {firma: {uri: FOTO}, foto: {uri: 'blob:https://x/1'}}});
  const leido = await b.leerBorradorBecas(1);
  assert.deepEqual(Object.keys(leido.valores), ['firma']); assert.equal(leido.sinArchivos, true);
});
