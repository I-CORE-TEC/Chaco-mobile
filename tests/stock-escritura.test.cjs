// Stock · escritura (§17.1 del contrato): clasificarError de cada code nuevo, armado de los cuatro cuerpos, `uuid_cliente`
// conservado entre reintentos y regenerado solo con UUID_EN_USO, y las cuatro pantallas con el cliente real sobre un fetch
// simulado (SALDO_INSUFICIENTE y SALDO_CAMBIO conservan lo cargado; los botones salen solo con `puede.*`).
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const React = require('react');
const renderer = require('react-test-renderer');
const {transformSync} = require('@babel/core');
const {setup, response} = require('./helpers/mobile-runtime.cjs');
global.IS_REACT_ACT_ENVIRONMENT = true;

const src = path.join(__dirname, '..', 'src');
// Lo que sale del runtime (vm) tiene otros prototipos: se compara por contenido, de los dos lados.
const igual = (actual, esperado) => assert.deepEqual(JSON.parse(JSON.stringify(actual)), JSON.parse(JSON.stringify(esperado)));
const esperar = (ms = 0) => new Promise(resolve => setTimeout(resolve, ms));

async function preparar() {
  const r = await setup();
  r.setFetch(async () => response(200, {token: 'tok', user_id: 7, username: 'stock', modulos: ['emergencia']}));
  await r.api.loginBecas({username: 'stock', password: 'x'});
  return {r, s: r.load('./stockApi')};
}
// Un fetch que contesta por guion: `GET` por ruta y los `POST` en orden. Guarda lo que se mandó.
function servidor(r, {get = {}, posts = []} = {}) {
  const enviados = [];
  const cola = [...posts];
  r.setFetch(async (url, init = {}) => {
    const ruta = String(url).replace('https://example.test', '');
    if ((init.method || 'GET') === 'POST') {
      const cuerpo = JSON.parse(init.body);
      enviados.push({ruta, cuerpo});
      const siguiente = cola.length > 1 ? cola.shift() : cola[0];
      return typeof siguiente === 'function' ? siguiente(cuerpo) : siguiente;
    }
    // Con el DNI completo la pantalla busca sola (#1435): sin otro guion, la persona está en el legajo.
    if (ruta.startsWith(RUTA_SALDO + 'persona/') && !Object.keys(get).some(k => k.startsWith(RUTA_SALDO + 'persona/'))) {
      return response(200, PERSONA_DE(new URL('https://x' + ruta).searchParams.get('dni')));
    }
    const clave = Object.keys(get).find(k => ruta.startsWith(k));
    if (!clave) return response(404, {detail: 'No encontrado.'});
    return response(200, get[clave]);
  });
  return enviados;
}
const rechazo = (status, payload, headers) => () => response(status, payload, headers);
const OPERACION = (extra = {}) => ({id: 91, tipo: 'ENTREGA_PERSONA', uuid_cliente: 'u', ya_existia: false, creado_en: '2026-11-26T10:00:00-03:00',
  movimientos: [{item_id: 12, nombre: 'Colchón', unidad: 'unidad', cantidad: -2, saldo_posterior: 16}], ...extra});

// ---------------------------------------------------------------------------------------------------------------------
// clasificarError
// ---------------------------------------------------------------------------------------------------------------------
test('clasificarError: cada code nuevo de la escritura se clasifica por status y code, nunca por el texto', async () => {
  const {s} = await preparar();
  const c = (status, payload, extra = {}) => JSON.parse(JSON.stringify(s.clasificarError({status, payload, ...extra})));
  igual(c(409, {detail: 'No alcanza el stock de: Colchón', code: 'SALDO_INSUFICIENTE',
    saldos: [{item_id: 12, nombre: 'Colchón', unidad: 'unidad', cantidad: 1, alcanza: false}, {item_id: 15, nombre: 'Frazada', unidad: 'unidad', cantidad: 9, alcanza: true}]}),
  {tipo: 'saldo_insuficiente', mensaje: 'No alcanza el stock de: Colchón', saldos: [
    {item_id: 12, nombre: 'Colchón', unidad: 'unidad', cantidad: 1, alcanza: false}, {item_id: 15, nombre: 'Frazada', unidad: 'unidad', cantidad: 9, alcanza: true}]});
  igual(c(409, {code: 'SALDO_INSUFICIENTE'}), {tipo: 'saldo_insuficiente', mensaje: s.TEXTO_SALDO_INSUFICIENTE, saldos: []});
  igual(c(409, {detail: 'El saldo cambió: ahora hay 7 y habías visto 10.', code: 'SALDO_CAMBIO', saldo_actual: 7, saldo_visto: 10}),
    {tipo: 'saldo_cambio', mensaje: 'El saldo cambió: ahora hay 7 y habías visto 10.', saldoActual: 7});
  igual(c(409, {detail: 'otro texto', code: 'UUID_EN_USO'}), {tipo: 'uuid_en_uso', mensaje: s.TEXTO_UUID_EN_USO});
  igual(c(409, {detail: 'La institución no está activa.', code: 'STOCK_NO_HABILITADO'}), {tipo: 'no_habilitado', mensaje: s.TEXTO_NO_HABILITADO});
  assert.match(s.TEXTO_NO_HABILITADO, /no se movió nada/i);
  igual(c(400, {detail: 'La persona no está en el legajo.', code: 'PERSONA_SIN_DATOS', non_field_errors: ['x'], pide_sexo: true, motivo: ''}),
    {tipo: 'persona_sin_datos', mensaje: 'La persona no está en el legajo.', pideSexo: true, motivo: ''});
  assert.equal(c(400, {code: 'PERSONA_SIN_DATOS', pide_sexo: false, motivo: 'FALLECIDA'}).pideSexo, false);
  igual(c(400, {detail: 'Revisá los datos.', code: 'VALIDACION', lineas: ['Mandá lineas.'], destino: ['No es válido.'], non_field_errors: ['x']}),
    {tipo: 'validacion', mensaje: 'Revisá los datos.', errores: {lineas: ['Mandá lineas.'], destino: ['No es válido.'], non_field_errors: ['x']}});
  // Los de siempre no cambian.
  assert.equal(c(429, {}, {retryAfter: 12000}).espera, 12000);
  assert.equal(c(404, {detail: 'No encontrado.'}).tipo, 'no_encontrado');
  assert.equal(c(403, {code: 'SIN_PERMISO', detail: 'No podés.'}).tipo, 'sin_permiso');
  // Un 409 sin code conocido, o de un intermediario con HTML, no es ninguno de los nuevos.
  assert.equal(c(409, {detail: 'x', code: 'OTRA_COSA'}).tipo, 'otro');
  assert.equal(c(409, {code: 'SALDO_CAMBIO'}, {unexpectedHtml: true}).tipo, 'otro');
  assert.equal(c(409, {code: 'UUID_EN_USO'}, {unexpectedHtml: true}).tipo, 'otro');
});

test('clasificarErrorEscritura: sin red, 5xx y 403 hablan de mandar, no de ver', async () => {
  const {s} = await preparar();
  const c = (e) => JSON.parse(JSON.stringify(s.clasificarErrorEscritura(e)));
  assert.equal(c({network: true}).mensaje, s.TEXTO_SIN_RED_ESCRITURA);
  assert.equal(c({status: 503, payload: {}}).mensaje, s.TEXTO_REINTENTAR_ESCRITURA);
  assert.equal(c({status: 403, payload: {code: 'SIN_PERMISO'}}).mensaje, s.TEXTO_SIN_PERMISO_ESCRITURA);
  assert.equal(c({status: 403, payload: {code: 'SIN_PERMISO', detail: 'Texto del back.'}}).mensaje, 'Texto del back.');
});

// ---------------------------------------------------------------------------------------------------------------------
// Armado de los cuerpos
// ---------------------------------------------------------------------------------------------------------------------
test('armado: cada cuerpo lleva solo lo que el contrato pide, sin campos en blanco', async () => {
  const {s} = await preparar();
  const insumos = [{item_id: 12}, {item_id: 15}, {item_id: 18}];
  const lineas = s.armarLineas({12: '2', 15: '', 18: '0', 99: '4'}, insumos);
  igual(lineas, [{item_id: 12, cantidad: 2}]);
  igual(s.armarLineas({12: '03', 15: '1.5', 18: '-1'}, insumos), [{item_id: 12, cantidad: 3}]);

  igual(s.armarEntrega({uuid_cliente: 'u1', dni: '30.111.222', lineas, sexo: '', nombre: ' ', apellido: '', observacion: ''}),
    {uuid_cliente: 'u1', dni: '30111222', lineas});
  igual(s.armarEntrega({uuid_cliente: 'u1', dni: '30111222', lineas, sexo: 'F', nombre: ' Ana ', apellido: 'Paz', observacion: 'Frío'}),
    {uuid_cliente: 'u1', dni: '30111222', lineas, sexo: 'F', nombre: 'Ana', apellido: 'Paz', observacion: 'Frío'});

  igual(s.armarIngreso({uuid_cliente: 'u2', lineas, origen: 'DONACION', origen_detalle: 'se ignora', comprobante: ''}), {uuid_cliente: 'u2', lineas, origen: 'DONACION'});
  igual(s.armarIngreso({uuid_cliente: 'u2', lineas, origen: 'OTRO', origen_detalle: ' Vecinos ', comprobante: 'R-001'}),
    {uuid_cliente: 'u2', lineas, origen: 'OTRO', origen_detalle: 'Vecinos', comprobante: 'R-001'});

  igual(s.armarTraspaso({uuid_cliente: 'u3', destino_dispositivo_id: 8, destino_edificio_id: 5, lineas, observacion: ''}),
    {uuid_cliente: 'u3', destino_dispositivo_id: 8, destino_edificio_id: 5, lineas});
  igual(s.armarTraspaso({uuid_cliente: 'u3', destino_dispositivo_id: 8, destino_edificio_id: 5, lineas, observacion: 'Urgente'}).observacion, 'Urgente');

  igual(s.armarAjuste({uuid_cliente: 'u4', item_id: 12, cantidad_contada: '7', saldo_visto: 10, motivo: 'CONTEO_PERIODICO', detalle: ''}),
    {uuid_cliente: 'u4', item_id: 12, cantidad_contada: 7, saldo_visto: 10, motivo: 'CONTEO_PERIODICO'});
  igual(s.armarAjuste({uuid_cliente: 'u4', item_id: 12, cantidad_contada: '0', saldo_visto: 10, motivo: 'OTRO', detalle: 'Se mojó'}),
    {uuid_cliente: 'u4', item_id: 12, cantidad_contada: 0, saldo_visto: 10, motivo: 'OTRO', detalle: 'Se mojó'});
});

test('los cuatro POST van a la ruta del contrato con su cuerpo, y la persona y los destinos se piden con su query', async () => {
  const {r, s} = await preparar();
  const enviados = servidor(r, {get: {
    '/api/emergencia/dispositivos/7/edificios/3/stock/destinos-traspaso/': [{dispositivo: {id: 8, nombre: 'Escuela 12'}, edificio: {id: 5, nombre: 'Edificio Beta'}, extra: 1}],
    '/api/emergencia/dispositivos/7/edificios/3/stock/persona/': {persona: {dni: '30111222', nombre: 'Ana', apellido: 'Paz'},
      historial: [{creado_en: '2026-11-20T09:00:00-03:00', institucion: 'Otra institución', lineas: [{nombre: 'Colchón', unidad: 'unidad', cantidad: 1}]}]},
  }, posts: [response(201, OPERACION())]});
  assert.equal(s.RUTAS.entregas(7, 3), '/api/emergencia/dispositivos/7/edificios/3/stock/entregas/');
  assert.equal(s.RUTAS.ingresos(7, 3), '/api/emergencia/dispositivos/7/edificios/3/stock/ingresos/');
  assert.equal(s.RUTAS.traspasos(7, 3), '/api/emergencia/dispositivos/7/edificios/3/stock/traspasos/');
  assert.equal(s.RUTAS.ajustes(7, 3), '/api/emergencia/dispositivos/7/edificios/3/stock/ajustes/');
  igual(await s.getDestinosTraspaso(7, 3), [{dispositivo: {id: 8, nombre: 'Escuela 12'}, edificio: {id: 5, nombre: 'Edificio Beta'}}]);
  const persona = await s.getPersona(7, 3, {dni: '30.111.222', sexo: 'F'});
  assert.equal(persona.persona.nombre, 'Ana');
  assert.equal(persona.historial[0].institucion, 'Otra institución');
  assert.equal(s.armarQueryPersona({dni: '30.111.222'}), '?dni=30111222');
  assert.equal(s.armarQueryPersona({dni: '30111222', sexo: 'F'}), '?dni=30111222&sexo=F');
  igual(s.normalizarPersona({persona: null, historial: []}), {persona: null, historial: []});
  const op = await s.postEntrega(7, 3, {uuid_cliente: 'u', dni: '30111222', lineas: [{item_id: 12, cantidad: 2}]});
  assert.equal(op.movimientos[0].saldo_posterior, 16);
  await s.postIngreso(7, 3, {uuid_cliente: 'u', lineas: [], origen: 'DONACION'});
  await s.postTraspaso(7, 3, {uuid_cliente: 'u'});
  await s.postAjuste(7, 3, {uuid_cliente: 'u'});
  assert.deepEqual(enviados.map(e => e.ruta.split('/stock/')[1]), ['entregas/', 'ingresos/', 'traspasos/', 'ajustes/']);
  assert.equal(enviados[0].cuerpo.uuid_cliente, 'u');
});

// ---------------------------------------------------------------------------------------------------------------------
// uuid_cliente
// ---------------------------------------------------------------------------------------------------------------------
test('uuid_cliente: se conserva en los reintentos (sin red, 5xx, saldo, persona, validación, 429) y se regenera solo con UUID_EN_USO', async () => {
  const {r, s} = await preparar();
  let n = 0;
  const generar = () => `uuid-${++n}`;
  const sesion = s.crearSesionEnvio(generar);
  assert.equal(sesion.uuid(), 'uuid-1');
  const enviados = servidor(r, {posts: [
    () => { throw Object.assign(new Error('Network request failed'), {network: true}); },
    rechazo(503, {}),
    rechazo(409, {code: 'SALDO_INSUFICIENTE', detail: 'x', saldos: []}),
    rechazo(400, {code: 'PERSONA_SIN_DATOS', pide_sexo: true}),
    rechazo(400, {code: 'VALIDACION', detail: 'x', lineas: ['x']}),
    rechazo(409, {code: 'STOCK_NO_HABILITADO'}),
    rechazo(429, {}, {'Retry-After': '3'}),
    response(200, OPERACION({ya_existia: true})),
  ]});
  const intento = () => s.enviarOperacion(sesion, (uuid) => s.postEntrega(7, 3, {uuid_cliente: uuid, dni: '30111222', lineas: [{item_id: 12, cantidad: 1}]}));
  const tipos = [];
  for (let i = 0; i < 7; i += 1) tipos.push((await intento()).clasificacion.tipo);
  assert.deepEqual(tipos, ['sin_red', 'otro', 'saldo_insuficiente', 'persona_sin_datos', 'validacion', 'no_habilitado', 'espera']);
  const ultimo = await intento();
  assert.equal(ultimo.ok, true);
  assert.equal(ultimo.operacion.ya_existia, true);
  assert.deepEqual([...new Set(enviados.map(e => e.cuerpo.uuid_cliente))], ['uuid-1'], 'los 8 envíos llevan el mismo uuid');
  assert.equal(n, 1, 'no se generó ningún otro');
});

test('uuid_cliente: UUID_EN_USO genera uno nuevo y los reintentos siguientes conservan ese', async () => {
  const {r, s} = await preparar();
  let n = 0;
  const sesion = s.crearSesionEnvio(() => `uuid-${++n}`);
  const enviados = servidor(r, {posts: [rechazo(409, {code: 'UUID_EN_USO', detail: 'x'}), rechazo(503, {}), response(201, OPERACION())]});
  const intento = () => s.enviarOperacion(sesion, (uuid) => s.postAjuste(7, 3, {uuid_cliente: uuid}));
  assert.equal((await intento()).clasificacion.tipo, 'uuid_en_uso');
  assert.equal((await intento()).clasificacion.tipo, 'otro');
  assert.equal((await intento()).ok, true);
  assert.deepEqual(enviados.map(e => e.cuerpo.uuid_cliente), ['uuid-1', 'uuid-2', 'uuid-2']);
});

test('uuid_cliente: nuevoUuid genera uno distinto por formulario', async () => {
  const {s} = await preparar();
  const a = s.crearSesionEnvio().uuid();
  const b = s.crearSesionEnvio().uuid();
  assert.match(a, /^[0-9a-f-]{36}$/);
  assert.notEqual(a, b);
});

test('validación en el teléfono: DNI, cantidades, origen, destino y ajuste', async () => {
  const {s} = await preparar();
  const insumos = [{item_id: 12}, {item_id: 15}];
  assert.equal(s.validarCantidades({}, insumos).lineas, s.TEXTO_SIN_LINEAS);
  assert.equal(s.validarCantidades({12: '0'}, insumos).lineas, s.TEXTO_SIN_LINEAS);
  assert.equal(s.validarCantidades({12: '1,5'}, insumos).cantidades[12], s.TEXTO_CANTIDAD_INVALIDA);
  assert.equal(s.hayErrores(s.validarCantidades({12: '2'}, insumos)), false);
  const ok = {dni: '30111222', cantidades: {12: '1'}, insumos};
  assert.equal(s.hayErrores(s.validarEntrega(ok)), false);
  assert.ok(s.validarEntrega({...ok, dni: '12'}).dni);
  // #1441: un DNI con letras se rechaza (no se le borran); los guiones se aceptan; 6 y 9 dígitos ya no.
  const MENSAJE = 'Ingresá un DNI de 7 u 8 números (podés escribirlo con o sin puntos).';
  for (const malo of ['9000141A', '3O111222', '1234S678', 'abc', '123456', '123456789']) assert.equal(s.validarEntrega({...ok, dni: malo}).dni, MENSAJE, malo);
  for (const bueno of ['12-345-678', '12.345.678', '12 345 678', '1234567']) assert.equal(s.validarEntrega({...ok, dni: bueno}).dni, undefined, bueno);
  assert.equal(s.dniValido('9000141A'), false);
  assert.equal(s.dniLimpio('12-345-678'), '12345678');
  assert.equal(s.momentoBusquedaDni('9000141A'), null, 'con letras no busca sola');
  assert.equal(s.momentoBusquedaDni('12-345-678'), 'ya');
  assert.ok(s.validarEntrega({...ok, pideSexo: true}).sexo);
  assert.ok(s.validarEntrega({...ok, pideNombre: true, nombre: 'Ana'}).apellido);
  assert.ok(s.validarIngreso({cantidades: {12: '1'}, insumos}).origen);
  assert.ok(s.validarIngreso({cantidades: {12: '1'}, insumos, origen: 'OTRO'}).origen_detalle);
  assert.equal(s.hayErrores(s.validarIngreso({cantidades: {12: '1'}, insumos, origen: 'OTRO', origen_detalle: 'x'})), false);
  assert.ok(s.validarTraspaso({cantidades: {12: '1'}, insumos, destino: null}).destino);
  const ajuste = {item_id: 12, cantidad_contada: '7', saldo_visto: 10, motivo: 'CONTEO_PERIODICO', detalle: ''};
  assert.equal(s.hayErrores(s.validarAjuste(ajuste)), false);
  assert.ok(s.validarAjuste({...ajuste, cantidad_contada: '10'}).cantidad_contada, 'contar lo mismo que hay no ajusta nada');
  assert.ok(s.validarAjuste({...ajuste, cantidad_contada: ''}).cantidad_contada);
  assert.ok(s.validarAjuste({...ajuste, motivo: 'OTRO'}).detalle);
  assert.ok(s.validarAjuste({...ajuste, motivo: 'CORRECCION_CARGA'}).detalle);
  assert.ok(s.validarAjuste({...ajuste, item_id: null}).item_id);
});

test('validación en el teléfono: entregar o traspasar más que el saldo se frena; el rechazo del back manda sobre lo leído al abrir', async () => {
  const {s} = await preparar();
  const insumos = [{item_id: 12, unidad: 'unidad', saldo: 5}];
  const base = {dni: '30111222', insumos, destino: {}};
  for (const validar of [s.validarEntrega, s.validarTraspaso]) {
    assert.equal(s.hayErrores(validar({...base, cantidades: {12: '5'}})), false, 'todo el saldo vale');
    const pasado = validar({...base, cantidades: {12: '6'}});
    assert.equal(pasado.cantidades[12], 'No alcanza: hay 5 · unidad.');
    assert.equal(pasado.lineas, undefined, 'no dice además que falta cargar una cantidad');
    assert.equal(validar({...base, cantidades: {12: '3'}, rechazos: {12: {cantidad: 2}}}).cantidades[12], 'No alcanza: hay 2 · unidad.');
    assert.equal(s.hayErrores(validar({...base, cantidades: {12: '6'}, rechazos: {12: {cantidad: 9}}})), false);
  }
  assert.equal(s.hayErrores(s.validarIngreso({...base, cantidades: {12: '600'}, origen: 'OTRO', origen_detalle: 'x'})), false, 'lo que entra no tiene tope');
});

// ---------------------------------------------------------------------------------------------------------------------
// Pantallas
// ---------------------------------------------------------------------------------------------------------------------
const native = Object.fromEntries(['View', 'Text', 'ScrollView', 'Pressable', 'ActivityIndicator', 'RefreshControl'].map(n => [n, n]));
Object.assign(native, {Platform: {OS: 'android'}, StyleSheet: {create: v => v}});
const colores = new Proxy({}, {get: () => '#5059BC'});
const tono = {bg: '#fff', bd: '#000', tx: '#111'};

function cargarModulo(archivo, mocks, cache = new Map()) {
  const filename = path.resolve(archivo);
  if (cache.has(filename)) return cache.get(filename).exports;
  const {code} = transformSync(fs.readFileSync(filename, 'utf8'), {filename, babelrc: false, configFile: false,
    plugins: ['@babel/plugin-transform-react-jsx', '@babel/plugin-transform-modules-commonjs']});
  const module = {exports: {}};
  cache.set(filename, module);
  const dir = path.dirname(filename);
  const context = vm.createContext({console, setTimeout, clearTimeout, Date, Number, String, Object, Array, JSON, Math, Set, Boolean});
  vm.runInContext('(function(require,module,exports){' + code + '\n})', context)((nombre) => {
    if (!nombre.startsWith('.')) { assert.ok(nombre in mocks, 'Missing mock: ' + nombre); return mocks[nombre]; }
    const absoluto = path.resolve(dir, nombre);
    const clave = path.relative(src, absoluto).replace(/\\/g, '/');
    if (clave in mocks) return mocks[clave];
    return cargarModulo(fs.existsSync(absoluto + '.js') ? absoluto + '.js' : absoluto, mocks, cache);
  }, module, module.exports);
  return module.exports;
}

async function montar(pantalla, props, {r, s}) {
  const alerts = [];
  const toasts = [];
  const mocks = {
    react: React, 'react-native': native, '@expo/vector-icons': {Ionicons: 'Ionicons'},
    'context/ThemeContext': {useTheme: () => ({theme: {colors: colores}, typography: {bold: 'M', medium: 'M', semibold: 'M', regular: 'M'}})},
    'context/ToastContext': {useToast: () => ({showToast: t => toasts.push(t), showAlert: (...a) => alerts.push(a)})},
    'components/FormInput': {__esModule: true, default: 'TextInput'},
    'components/CustomButton': {__esModule: true, default: 'CustomButton'},
    'components/PlazasUi': {ErrorPlazas: 'ErrorPlazas'},
    'theme': {fontSizes: new Proxy({}, {get: () => 14}), radii: new Proxy({}, {get: () => 8})},
    'theme/statusBadges': {statusTones: new Proxy({}, {get: () => tono})},
    'utils/dates': {formatDate: v => String(v).slice(0, 10)},
    'utils/teclado': {keyboardDismissModeFor: () => 'on-drag'},
    'utils/dni': {DNI_MAXLENGTH_TECLEADO: 12},
    'utils/sinDocumento': {esCodigo: (valor) => /^[A-Za-z]{2}\d{2}[A-Za-z]{2}-\d+$/.test(String(valor).trim()), rotuloDocumento: (dni) => `DNI ${dni}`},
    'services/stockApi': s,
  };
  const Pantalla = cargarModulo(path.join(src, 'screens', pantalla + '.js'), mocks).default;
  const eventos = {listo: [], cancelar: 0, noEncontrado: 0, sinModulo: [], enviando: [], cambios: [], accion: []};
  let tree;
  await renderer.act(async () => {
    tree = renderer.create(React.createElement(Pantalla, {
      dispositivoId: 7, edificioId: 3, onListo: o => eventos.listo.push(o), onCancelar: () => { eventos.cancelar += 1; },
      onNoEncontrado: () => { eventos.noEncontrado += 1; }, onSinModulo: m => eventos.sinModulo.push(m), onEnviando: v => eventos.enviando.push(v),
      onCambios: v => eventos.cambios.push(v), onAccion: a => eventos.accion.push(a), ...props}));
    await esperar(5);
  });
  const hacer = async fn => renderer.act(async () => { await fn(); await esperar(5); });
  const aTexto = n => (Array.isArray(n.props.children) ? n.props.children : [n.props.children]).flat(3).filter(x => typeof x === 'string').join('');
  const api = {
    alerts, toasts, eventos, hacer, tree, r,
    textos: () => tree.root.findAll(n => n.type === 'Text').map(aTexto),
    hay: texto => api.textos().some(t => t.includes(texto)) || tree.root.findAll(n => n.props?.mensaje).some(n => String(n.props.mensaje).includes(texto)),
    campo: etiqueta => tree.root.findAll(n => n.type === 'TextInput' && n.props.accessibilityLabel === etiqueta)[0],
    escribir: (etiqueta, valor) => hacer(() => api.campo(etiqueta).props.onChangeText(valor)),
    boton: titulo => tree.root.findAll(n => n.type === 'CustomButton' && n.props.title === titulo)[0],
    botones: () => tree.root.findAll(n => n.type === 'CustomButton').map(n => n.props.title),
    tocar: titulo => hacer(() => api.boton(titulo).props.onPress()),
    radio: etiqueta => tree.root.findAll(n => n.type === 'Pressable' && n.props.accessibilityRole === 'radio' && n.props.accessibilityLabel === etiqueta)[0],
    elegir: etiqueta => hacer(() => api.radio(etiqueta).props.onPress()),
    // Toca el botón y confirma el diálogo (si lo hay), como el usuario.
    confirmar: async titulo => {
      const antes = alerts.length;
      await api.tocar(titulo);
      if (alerts.length > antes) await hacer(() => alerts.at(-1)[2].find(b => b.style !== 'cancel').onPress());
    },
    close: () => renderer.act(async () => tree.unmount()),
  };
  return api;
}

const SALDO = (extra = {}) => ({dispositivo: {id: 7, nombre: 'Sede Central'}, edificio: {id: 3, nombre: 'Edificio Alfa'},
  puede: {entregar: true, ingresar: true, ajustar: true},
  saldos: [{item_id: 12, nombre: 'Colchón', unidad: 'unidad', cantidad: 18, activo: true}, {item_id: 15, nombre: 'Frazada', unidad: 'unidad', cantidad: 2, activo: false}],
  insumos_activos: [{item_id: 12, nombre: 'Colchón', unidad: 'unidad'}, {item_id: 20, nombre: 'Agua', unidad: 'bidón'}], ...extra});
const RUTA_SALDO = '/api/emergencia/dispositivos/7/edificios/3/stock/';
const cuerpoDeEnvio = (enviados, i) => enviados[i].cuerpo;

test('Entregar: SALDO_INSUFICIENTE muestra los saldos de ahora y no pierde lo cargado; el uuid es el mismo en cada reintento', async () => {
  const base = await preparar();
  const enviados = servidor(base.r, {get: {[RUTA_SALDO]: SALDO()}, posts: [
    rechazo(409, {detail: 'No alcanza el stock de: Colchón (hay 1, pediste 2).', code: 'SALDO_INSUFICIENTE',
      saldos: [{item_id: 12, nombre: 'Colchón', unidad: 'unidad', cantidad: 1, alcanza: false}]}),
    rechazo(400, {detail: 'La persona no está en el legajo.', code: 'PERSONA_SIN_DATOS', pide_sexo: true, motivo: ''}),
    rechazo(400, {detail: 'Faltan datos.', code: 'PERSONA_SIN_DATOS', pide_sexo: false, motivo: ''}),
    rechazo(503, {}),
    response(201, OPERACION()),
  ]});
  const ui = await montar('StockEntregaScreen', {}, base);
  try {
    assert.ok(ui.hay('Colchón') && ui.hay('Saldo: 18 · unidad'));
    assert.equal(ui.hay('Frazada'), true, 'un desactivado con saldo se puede entregar');
    assert.equal(ui.hay('Agua'), false, 'sin saldo no se lista');
    await ui.escribir('DNI', '30111222');
    await ui.escribir('Cantidad de Colchón (unidad)', '2');
    await ui.escribir('Cantidad de Frazada (unidad)', '1');
    await ui.escribir('Observación (opcional)', 'Frío');
    assert.equal(ui.eventos.cambios.at(-1), true);

    await ui.confirmar('Entregar');
    assert.match(ui.alerts[0][1], /30111222/);
    assert.match(ui.alerts[0][1], /• Colchón: 2 · unidad\n• Frazada: 1 · unidad/, '#1434: el aviso dice qué se entrega y cuánto, un insumo por renglón');
    assert.doesNotMatch(ui.alerts[0][1], /\d insumos?\b/, '#1434: no cuenta líneas');
    assert.ok(ui.hay('No alcanza el stock de: Colchón'));
    assert.ok(ui.hay('Ahora hay: 1 · unidad'), 'los saldos de ahora');
    assert.equal(ui.campo('DNI').props.value, '30111222');
    assert.equal(ui.campo('Cantidad de Colchón (unidad)').props.value, '2');
    assert.equal(ui.campo('Cantidad de Frazada (unidad)').props.value, '1');
    assert.equal(ui.campo('Observación (opcional)').props.value, 'Frío');
    const uuid = cuerpoDeEnvio(enviados, 0).uuid_cliente;
    igual(cuerpoDeEnvio(enviados, 0), {uuid_cliente: uuid, dni: '30111222', lineas: [{item_id: 12, cantidad: 2}, {item_id: 15, cantidad: 1}], observacion: 'Frío'});

    // Corrige y reintenta: el back pide el sexo.
    await ui.escribir('Cantidad de Colchón (unidad)', '1');
    await ui.confirmar('Entregar');
    assert.equal(ui.hay('Ahora hay: 1 · unidad'), false, 'un envío nuevo limpia el rechazo anterior');
    assert.ok(ui.radio('Sexo: Femenino'), 'PERSONA_SIN_DATOS con pide_sexo muestra el sexo');
    assert.equal(ui.radio('Sexo: Femenino').props.accessibilityState.selected, false);
    await ui.elegir('Sexo: Femenino');
    assert.deepEqual([ui.radio('Sexo: Femenino').props.accessibilityState.selected, ui.radio('Sexo: Femenino').props.accessibilityState.checked], [true, true]);
    await ui.confirmar('Entregar');
    assert.equal(cuerpoDeEnvio(enviados, 2).sexo, 'F');
    assert.ok(ui.campo('Nombre') && ui.campo('Apellido'), 'después del sexo, nombre y apellido si el back lo pide');
    assert.equal(ui.campo('Cantidad de Colchón (unidad)').props.value, '1');
    await ui.confirmar('Entregar');
    assert.equal(ui.hay('Nombre'), true);
    assert.equal(ui.eventos.listo.length, 0, 'faltan nombre y apellido: no se manda otra vez');
    await ui.escribir('Nombre', 'Ana');
    await ui.escribir('Apellido', 'Paz');
    await ui.confirmar('Entregar');
    assert.ok(ui.hay('No se pudo confirmar') && ui.hay('pudo haber llegado'), '503: resultado incierto');
    assert.equal(ui.campo('DNI').props.deshabilitado ?? ui.campo('DNI').props.editable === false, true, '503: el formulario queda congelado');
    assert.deepEqual(ui.botones().filter(t => ['Reintentar', 'Salir', 'Entregar', 'Cancelar'].includes(t)), ['Reintentar', 'Salir']);
    await ui.confirmar('Reintentar');
    assert.equal(ui.eventos.listo.length, 1);
    assert.equal(ui.toasts.at(-1).message, 'Entrega registrada.');
    assert.equal(enviados.length, 5);
    assert.deepEqual([...new Set(enviados.map(e => e.cuerpo.uuid_cliente))], [uuid], 'un solo uuid en los 5 envíos');
    igual(cuerpoDeEnvio(enviados, 4), {uuid_cliente: uuid, dni: '30111222', lineas: [{item_id: 12, cantidad: 1}, {item_id: 15, cantidad: 1}], sexo: 'F', nombre: 'Ana', apellido: 'Paz', observacion: 'Frío'});
  } finally { await ui.close(); }
});

test('textoLineas (#1434): «• nombre: N · unidad» por renglón, de las mismas líneas que se mandan; con muchas, las primeras y «y X más»', async () => {
  const {s} = await preparar();
  const insumos = [1, 2, 3, 4, 5, 6, 7].map(i => ({item_id: i, nombre: 'Insumo ' + i, unidad: i === 2 ? '' : 'unidad'}));
  assert.equal(s.textoLineas([{item_id: 1, cantidad: 2}], insumos), '• Insumo 1: 2 · unidad');
  assert.equal(s.textoLineas([{item_id: 1, cantidad: 2}, {item_id: 2, cantidad: 3}], insumos), '• Insumo 1: 2 · unidad\n• Insumo 2: 3', 'sin unidad, solo el número');
  assert.equal(s.textoLineas([{item_id: 99, cantidad: 1}], insumos), '• Insumo 99: 1');
  const seis = insumos.slice(0, 6).map(i => ({item_id: i.item_id, cantidad: 1}));
  const texto = s.textoLineas(seis, insumos);
  assert.equal(texto.split('\n').length, 6, '5 renglones y el resumen');
  assert.ok(texto.endsWith('y 1 insumo más'));
  assert.ok(s.textoLineas(insumos.map(i => ({item_id: i.item_id, cantidad: 1})), insumos).endsWith('y 2 insumos más'));
  assert.equal(s.textoLineas([], insumos), '');
});

test('Entregar: UUID_EN_USO regenera el uuid y conserva lo cargado; el doble toque no manda dos veces', async () => {
  const base = await preparar();
  let liberar;
  const enviados = servidor(base.r, {get: {[RUTA_SALDO]: SALDO()}, posts: [
    rechazo(409, {code: 'UUID_EN_USO', detail: 'x'}),
    () => new Promise(resolve => { liberar = () => resolve(response(201, OPERACION())); }),
  ]});
  const ui = await montar('StockEntregaScreen', {}, base);
  try {
    await ui.escribir('DNI', '30111222');
    await ui.escribir('Cantidad de Colchón (unidad)', '2');
    await ui.confirmar('Entregar');
    assert.ok(ui.hay('Se generó uno nuevo'));
    assert.equal(ui.campo('Cantidad de Colchón (unidad)').props.value, '2');
    // Segundo envío, colgado: un toque más no manda otro.
    const antes = ui.alerts.length;
    await ui.tocar('Entregar');
    await renderer.act(async () => { ui.alerts[antes][2].find(b => b.style !== 'cancel').onPress(); await esperar(5); });
    await ui.tocar('Entregar');
    assert.equal(ui.alerts.length, antes + 1, 'enviando: el botón no vuelve a abrir el diálogo');
    assert.equal(enviados.length, 2);
    await ui.hacer(() => liberar());
    assert.equal(enviados.length, 2);
    assert.notEqual(enviados[0].cuerpo.uuid_cliente, enviados[1].cuerpo.uuid_cliente);
    assert.equal(ui.eventos.listo.length, 1);
    assert.deepEqual(ui.eventos.enviando, [true, false, true, false]);
  } finally { await ui.close(); }
});

test('Entregar: la persona del legajo muestra su historial; sin legajo pide sexo y después nombre y apellido; 429 espera; sin DNI válido no busca', async () => {
  const base = await preparar();
  const pedidos = [];
  const respuestas = [
    response(200, {persona: null, historial: []}),
    response(200, {persona: null, historial: []}),
    response(429, {detail: 'Demasiadas consultas.'}, {'Retry-After': '30'}),
  ];
  base.r.setFetch(async (url) => {
    const ruta = String(url).replace('https://example.test', '');
    if (ruta.startsWith(RUTA_SALDO + 'persona/')) { pedidos.push(ruta.slice(RUTA_SALDO.length)); return respuestas.shift(); }
    return response(200, SALDO());
  });
  const ui = await montar('StockEntregaScreen', {}, base);
  try {
    await ui.escribir('DNI', '12');
    await ui.tocar('Buscar persona');
    assert.equal(pedidos.length, 0, 'un DNI inválido no gasta una consulta');
    await ui.escribir('DNI', '30111222');
    assert.deepEqual(pedidos, ['persona/?dni=30111222'], '#1435: el DNI completo busca solo');
    assert.ok(ui.radio('Sexo: Masculino'), 'sin legajo: pide el sexo');
    await ui.elegir('Sexo: Masculino');
    await ui.tocar('Buscar persona');
    assert.deepEqual(pedidos.at(-1), 'persona/?dni=30111222&sexo=M');
    assert.ok(ui.campo('Nombre') && ui.campo('Apellido'), 'el Registro tampoco: nombre y apellido');
    await ui.tocar('Buscar persona');
    assert.ok(ui.hay('Esperá 30 segundos'), '429 con Retry-After');
    await ui.tocar('Buscar persona');
    assert.equal(pedidos.length, 3, 'mientras espera no vuelve a pedir');
    await ui.escribir('DNI', '30111223');
    assert.equal(ui.campo('Nombre'), undefined, 'otro DNI: lo averiguado de la persona anterior no vale');
    assert.equal(pedidos.length, 3, '#1435: en espera por el 429, el DNI nuevo no se busca solo');
    assert.ok(ui.hay('Esperá'));
  } finally { await ui.close(); }

  const otra = await preparar();
  otra.r.setFetch(async (url) => (String(url).includes('/persona/')
    ? response(200, {persona: {dni: '30111222', nombre: 'Ana', apellido: 'Paz'}, historial: [
      {creado_en: '2026-11-20T09:00:00-03:00', institucion: 'Otra institución', lineas: [{nombre: 'Colchón', unidad: 'unidad', cantidad: 1}]}]})
    : response(200, SALDO())));
  const ui2 = await montar('StockEntregaScreen', {}, otra);
  try {
    await ui2.escribir('DNI', '30111222');
    await ui2.tocar('Buscar persona');
    assert.ok(ui2.hay('Ana Paz'));
    assert.ok(ui2.hay('2026-11-20 · Otra institución'));
    assert.ok(ui2.hay('Colchón: 1 · unidad'));
    assert.equal(ui2.hay('Sexo'), false);
  } finally { await ui2.close(); }
});

// #1435 — la persona se busca sola al completar el DNI.
const PERSONA_DE = (dni, nombre = 'Ana') => ({persona: {dni, nombre, apellido: 'Paz'}, historial: []});
function servidorPersonas(r, respuesta = (dni) => response(200, PERSONA_DE(dni))) {
  const pedidos = [];
  r.setFetch(async (url) => {
    const ruta = String(url).replace('https://example.test', '');
    if (!ruta.startsWith(RUTA_SALDO + 'persona/')) return response(200, SALDO());
    const dni = new URL('https://x' + ruta).searchParams.get('dni');
    pedidos.push(dni);
    return respuesta(dni, pedidos.length);
  });
  return pedidos;
}

test('Entregar (#1435): con 8 dígitos busca enseguida y una sola vez por DNI; el botón sigue buscando', async () => {
  const base = await preparar();
  const pedidos = servidorPersonas(base.r);
  const ui = await montar('StockEntregaScreen', {}, base);
  try {
    await ui.escribir('DNI', '30111222');
    assert.deepEqual(pedidos, ['30111222'], 'sin tocar el botón');
    assert.ok(ui.hay('Ana Paz'));
    // Se borra un número y se vuelve a escribir el mismo DNI: no gasta otra consulta y la persona vuelve a verse.
    await ui.escribir('DNI', '3011122');
    assert.equal(ui.hay('Ana Paz'), false, 'otro DNI: lo averiguado no vale');
    await ui.escribir('DNI', '30111222');
    assert.deepEqual(pedidos, ['30111222'], 'mismo DNI: no repite');
    assert.ok(ui.hay('Ana Paz'));
    // El botón es el reintento manual.
    await ui.tocar('Buscar persona');
    assert.deepEqual(pedidos, ['30111222', '30111222']);
  } finally { await ui.close(); }
});

test('Entregar (#1435): con 7 dígitos busca tras la pausa; con 6 o menos no busca nada', async () => {
  const base = await preparar();
  const pedidos = servidorPersonas(base.r);
  const ui = await montar('StockEntregaScreen', {}, base);
  try {
    for (const parcial of ['9', '901', '901112', '9011122']) await ui.escribir('DNI', parcial);
    assert.deepEqual(pedidos, [], 'ni los parciales ni los 7 dígitos antes de la pausa');
    await ui.hacer(() => esperar(base.s.PAUSA_BUSQUEDA_DNI_MS + 150));
    assert.deepEqual(pedidos, ['9011122'], 'a los 7, tras la pausa, y una sola vez');
    await ui.hacer(() => esperar(base.s.PAUSA_BUSQUEDA_DNI_MS + 150));
    assert.equal(pedidos.length, 1);
    // Si sigue tipeando dentro de la pausa, la consulta de 7 no sale: sale la del DNI completo.
    await ui.escribir('DNI', '9011123');
    await ui.escribir('DNI', '90111234');
    assert.deepEqual(pedidos, ['9011122', '90111234']);
    await ui.hacer(() => esperar(base.s.PAUSA_BUSQUEDA_DNI_MS + 150));
    assert.equal(pedidos.length, 2, 'el temporizador de 7 dígitos se canceló al seguir tipeando');
    await ui.escribir('DNI', '901112');
    await ui.hacer(() => esperar(base.s.PAUSA_BUSQUEDA_DNI_MS + 150));
    assert.equal(pedidos.length, 2, 'con 6 no busca ni después de una pausa');
  } finally { await ui.close(); }
});

test('Entregar (#1441): un DNI con letras no busca solo ni con el botón, y muestra el mensaje (no le borra la letra)', async () => {
  const base = await preparar();
  const pedidos = servidorPersonas(base.r);
  const ui = await montar('StockEntregaScreen', {}, base);
  try {
    await ui.escribir('DNI', '9000141A');
    await ui.hacer(() => esperar(base.s.PAUSA_BUSQUEDA_DNI_MS + 150));
    assert.equal(ui.campo('DNI').props.value, '9000141A', 'el campo muestra lo escrito');
    assert.deepEqual(pedidos, [], 'con letras no busca sola');
    await ui.tocar('Buscar persona');
    assert.deepEqual(pedidos, [], 'ni con el botón');
    assert.ok(ui.hay('Ingresá un DNI de 7 u 8 números (podés escribirlo con o sin puntos).'));
    await ui.escribir('DNI', '90-001-412');
    assert.deepEqual(pedidos, ['90001412'], 'con guiones y 8 números sí busca, mandando solo dígitos');
  } finally { await ui.close(); }
});

test('Entregar (#1435): la respuesta de un DNI que ya no está en el campo se descarta', async () => {
  const base = await preparar();
  const soltar = {};
  const pedidos = servidorPersonas(base.r, (dni) => (dni === '30111222'
    ? new Promise(resolve => { soltar.vieja = () => resolve(response(200, PERSONA_DE(dni, 'Vieja'))); })
    : response(200, PERSONA_DE(dni, 'Nueva'))));
  const ui = await montar('StockEntregaScreen', {}, base);
  try {
    await ui.escribir('DNI', '30111222');
    assert.equal(ui.boton('Buscando…') !== undefined, true, 'mismo estado de carga que el botón');
    await ui.escribir('DNI', '30111223');
    assert.ok(ui.hay('Nueva Paz'));
    await ui.hacer(() => soltar.vieja());
    assert.equal(ui.hay('Vieja Paz'), false, 'la tardía no pisa a la del DNI nuevo');
    assert.ok(ui.hay('Nueva Paz'));
    assert.deepEqual(pedidos, ['30111222', '30111223']);
    assert.equal(ui.boton('Buscar persona') !== undefined, true, 'terminó de buscar');
  } finally { await ui.close(); }
});

test('Entregar (#1435 ronda 2): volver a CUALQUIER DNI ya consultado no consulta de nuevo, aunque entre medio se haya consultado otro', async () => {
  const base = await preparar();
  const pedidos = servidorPersonas(base.r);
  const pausa = () => base.s.PAUSA_BUSQUEDA_DNI_MS + 150;
  const ui = await montar('StockEntregaScreen', {}, base);
  try {
    await ui.escribir('DNI', '30111222');
    assert.deepEqual(pedidos, ['30111222']);
    // Se borra un dígito y se espera la pausa: el de 7 se consulta solo (se llegó borrando desde 8).
    await ui.escribir('DNI', '3011122');
    await ui.hacer(() => esperar(pausa()));
    assert.deepEqual(pedidos, ['30111222', '3011122'], 'el de 7 busca tras la pausa');
    assert.ok(ui.hay('Ana Paz'));
    // Se reescribe el dígito: el de 8 ya se consultó, aunque no fue el último.
    await ui.escribir('DNI', '30111222');
    assert.deepEqual(pedidos, ['30111222', '3011122'], 'no vuelve a consultar el de 8');
    assert.ok(ui.hay('Ana Paz'), 'y vuelve a verse la persona');
    // Lo mismo yendo al de 7: ni enseguida ni tras la pausa.
    await ui.escribir('DNI', '3011122');
    await ui.hacer(() => esperar(pausa()));
    assert.equal(pedidos.length, 2, 'el de 7 ya consultado tampoco se repite');
  } finally { await ui.close(); }
});

test('Entregar (#1435 ronda 2): un error (5xx) no marca el DNI como consultado: reescribirlo reintenta; lo definitivo sí se recuerda', async () => {
  const base = await preparar();
  const pedidos = servidorPersonas(base.r, (dni, n) => (n === 1 ? response(503, {}) : response(200, PERSONA_DE(dni))));
  const ui = await montar('StockEntregaScreen', {}, base);
  try {
    await ui.escribir('DNI', '30111222');
    assert.deepEqual(pedidos, ['30111222']);
    assert.equal(ui.hay('Ana Paz'), false, 'el 503 no trajo a nadie');
    await ui.escribir('DNI', '3011122');
    await ui.escribir('DNI', '30111222');
    assert.deepEqual(pedidos, ['30111222', '30111222'], 'tras un error, reescribir el DNI vuelve a consultar');
    assert.ok(ui.hay('Ana Paz'));
    await ui.escribir('DNI', '3011122');
    await ui.escribir('DNI', '30111222');
    assert.equal(pedidos.length, 2, 'ahora la respuesta fue definitiva: no repite');
  } finally { await ui.close(); }

  // El 429 sigue bloqueando la búsqueda sola mientras dura la espera, y tampoco se guarda.
  const otra = await preparar();
  const pedidos2 = servidorPersonas(otra.r, () => response(429, {detail: 'Demasiadas consultas.'}, {'Retry-After': '30'}));
  const ui2 = await montar('StockEntregaScreen', {}, otra);
  try {
    await ui2.escribir('DNI', '30111222');
    assert.ok(ui2.hay('Esperá 30 segundos'));
    await ui2.escribir('DNI', '3011122');
    await ui2.escribir('DNI', '30111222');
    assert.deepEqual(pedidos2, ['30111222'], 'en espera no consulta, aunque el DNI no esté guardado');
    assert.ok(ui2.hay('Esperá'));
  } finally { await ui2.close(); }
});

test('Entregar (#1435 ronda 2): «sin legajo, pedir sexo» también se restaura al volver al DNI, sin consultar', async () => {
  const base = await preparar();
  const pedidos = servidorPersonas(base.r, (dni) => (dni === '30111222' ? response(200, {persona: null, historial: []}) : response(200, PERSONA_DE(dni))));
  const ui = await montar('StockEntregaScreen', {}, base);
  try {
    await ui.escribir('DNI', '30111222');
    assert.ok(ui.radio('Sexo: Masculino'));
    assert.ok(ui.hay('No está en el legajo'));
    await ui.escribir('DNI', '30111223');
    assert.equal(ui.radio('Sexo: Masculino'), undefined, 'otra persona: no se pide el sexo');
    assert.ok(ui.hay('Ana Paz'));
    await ui.escribir('DNI', '30111222');
    assert.deepEqual(pedidos, ['30111222', '30111223'], 'no consulta de nuevo');
    assert.ok(ui.radio('Sexo: Masculino'), 'vuelve a pedir el sexo');
    assert.ok(ui.hay('No está en el legajo'), 'con su aviso');
    assert.equal(ui.hay('Ana Paz'), false);
  } finally { await ui.close(); }
});

test('Entregar (#1435 ronda 3): si el Registro tampoco lo tiene, el sexo elegido se conserva, se manda y se restaura al volver al DNI', async () => {
  const base = await preparar();
  const enviados = servidor(base.r, {get: {[RUTA_SALDO + 'persona/']: {persona: null, historial: []}, [RUTA_SALDO]: SALDO()}, posts: [response(201, OPERACION())]});
  const ui = await montar('StockEntregaScreen', {}, base);
  try {
    await ui.escribir('DNI', '30111222');
    await ui.elegir('Sexo: Masculino');
    await ui.tocar('Buscar persona');
    assert.ok(ui.hay('No figura en el Registro'), 'el Registro tampoco: pide nombre y apellido');
    assert.ok(ui.radio('Sexo: Masculino'), 'el selector de sexo no desaparece');
    assert.equal(ui.radio('Sexo: Masculino').props.accessibilityState.checked, true, 'y sigue en M');
    // Otro DNI y de vuelta: se restaura con el sexo, sin consultar.
    await ui.escribir('DNI', '30111223');
    await ui.escribir('DNI', '30111222');
    assert.equal(ui.radio('Sexo: Masculino').props.accessibilityState.checked, true, 'restaurado con su sexo');
    assert.ok(ui.campo('Nombre') && ui.campo('Apellido'));
    await ui.escribir('Nombre', 'Ana');
    await ui.escribir('Apellido', 'Paz');
    await ui.escribir('Cantidad de Colchón (unidad)', '2');
    await ui.confirmar('Entregar');
    assert.equal(enviados.length, 1);
    igual(enviados[0].cuerpo, {uuid_cliente: enviados[0].cuerpo.uuid_cliente, dni: '30111222', lineas: [{item_id: 12, cantidad: 2}], sexo: 'M', nombre: 'Ana', apellido: 'Paz'});
  } finally { await ui.close(); }
});

test('Entregar (#1435 ronda 3): reescribir el DNI mientras su consulta sigue en vuelo no pide otra: se engancha a la primera', async () => {
  const base = await preparar();
  const soltar = {};
  const pedidos = servidorPersonas(base.r, (dni) => new Promise(resolve => { soltar.ya = () => resolve(response(200, PERSONA_DE(dni))); }));
  const ui = await montar('StockEntregaScreen', {}, base);
  try {
    await ui.escribir('DNI', '30111222');
    await ui.escribir('DNI', '3011122');
    await ui.escribir('DNI', '30111222');
    assert.deepEqual(pedidos, ['30111222'], 'una sola consulta en vuelo');
    assert.ok(ui.boton('Buscando…'), 'sigue mostrando que busca');
    await ui.hacer(() => esperar(base.s.PAUSA_BUSQUEDA_DNI_MS + 150));
    assert.equal(pedidos.length, 1, 'ni el de 7 cancelado ni otro del de 8');
    await ui.hacer(() => soltar.ya());
    assert.ok(ui.hay('Ana Paz'), 'la respuesta de la primera sirve a la segunda escritura');
    assert.ok(ui.boton('Buscar persona'), 'terminó de buscar');
    assert.equal(pedidos.length, 1);
  } finally { await ui.close(); }
});

test('Entregar (#1435): sin legajo pide el sexo sin entrar en bucle; el 429 y los errores no se reintentan solos', async () => {
  const base = await preparar();
  const pedidos = servidorPersonas(base.r, (dni, n) => {
    if (dni === '30111222') return response(200, {persona: null, historial: []});
    if (dni === '30111223') return response(429, {detail: 'Demasiadas consultas.'}, {'Retry-After': '30'});
    if (dni === '30111224') return response(503, {});
    return response(200, PERSONA_DE(dni));
  });
  const ui = await montar('StockEntregaScreen', {}, base);
  try {
    await ui.escribir('DNI', '30111222');
    assert.ok(ui.radio('Sexo: Masculino'), 'sin legajo: pide el sexo');
    await ui.hacer(() => esperar(base.s.PAUSA_BUSQUEDA_DNI_MS + 150));
    assert.deepEqual(pedidos, ['30111222'], 'pedir el sexo no dispara otra búsqueda');
    await ui.elegir('Sexo: Masculino');
    assert.equal(pedidos.length, 1, 'elegir el sexo no busca solo: el Registro se consulta con el botón');
    await ui.tocar('Buscar persona');
    assert.deepEqual(pedidos.at(-1), '30111222');
    // 429: queda en espera y el DNI siguiente no se busca solo mientras dure.
    await ui.escribir('DNI', '30111223');
    assert.ok(ui.hay('Esperá 30 segundos'));
    await ui.escribir('DNI', '30111225');
    assert.equal(pedidos.includes('30111225'), false, 'en espera no busca solo');
    assert.ok(ui.hay('Esperá'), 'avisa que hay que esperar');
    await ui.tocar('Buscar persona');
    assert.equal(pedidos.includes('30111225'), false, 'tampoco con el botón mientras dura la espera');
  } finally { await ui.close(); }

  const otra = await preparar();
  const pedidos2 = servidorPersonas(otra.r, () => response(503, {}));
  const ui2 = await montar('StockEntregaScreen', {}, otra);
  try {
    await ui2.escribir('DNI', '30111224');
    await ui2.hacer(() => esperar(otra.s.PAUSA_BUSQUEDA_DNI_MS + 150));
    assert.deepEqual(pedidos2, ['30111224'], 'con un error no reintenta solo');
    await ui2.tocar('Buscar persona');
    assert.equal(pedidos2.length, 2, 'el botón reintenta');
  } finally { await ui2.close(); }
});

test('Entregar: con el 404 o el SIN_MODULO del saldo sale de la pantalla; sin red al cargar ofrece Reintentar', async () => {
  const a = await preparar();
  servidor(a.r, {});
  const ui = await montar('StockEntregaScreen', {}, a);
  assert.equal(ui.eventos.noEncontrado, 1);
  await ui.close();
  const b = await preparar();
  b.r.setFetch(async () => response(403, {detail: 'Sin permiso de stock', code: 'SIN_MODULO'}));
  const ui2 = await montar('StockEntregaScreen', {}, b);
  await ui2.close();
  const c = await preparar();
  c.r.setFetch(async () => { throw Object.assign(new Error('Network request failed'), {network: true}); });
  const ui3 = await montar('StockEntregaScreen', {}, c);
  try {
    assert.ok(ui3.tree.root.findAll(n => n.type === 'ErrorPlazas').length === 1);
  } finally { await ui3.close(); }
});

test('Ingresar: solo insumos activos, origen con su detalle y comprobante; el cuerpo lleva lo del contrato', async () => {
  const base = await preparar();
  const enviados = servidor(base.r, {get: {[RUTA_SALDO]: SALDO()}, posts: [
    rechazo(400, {detail: 'Revisá.', code: 'VALIDACION', origen_detalle: ['Contá de dónde viene.']}),
    response(201, OPERACION({tipo: 'INGRESO_MANUAL'})),
  ]});
  const ui = await montar('StockIngresoScreen', {}, base);
  try {
    assert.ok(ui.hay('Agua') && ui.hay('Colchón'));
    assert.equal(ui.hay('Frazada'), false, 'un desactivado no se puede ingresar');
    await ui.tocar('Registrar ingreso');
    assert.equal(enviados.length, 0, 'sin cantidades ni origen no se manda');
    assert.ok(ui.hay('Elegí de dónde viene el stock.') && ui.hay('Cargá la cantidad de al menos un insumo.'));
    await ui.escribir('Cantidad de Agua (bidón)', '30');
    await ui.elegir('Origen: Otro');
    assert.ok(ui.campo('Detalle del origen'));
    await ui.escribir('Detalle del origen', 'Vecinos');
    await ui.escribir('Comprobante (opcional)', 'R-001');
    await ui.confirmar('Registrar ingreso');
    assert.equal(ui.alerts[0][1], 'Se suman al stock de este edificio:\n• Agua: 30 · bidón\nNo se puede deshacer desde la app.', 'Ingresar también pide confirmación, con la cantidad');
    assert.ok(ui.hay('Contá de dónde viene.'), 'el error por campo del back sale bajo su campo');
    assert.equal(ui.campo('Cantidad de Agua (bidón)').props.value, '30');
    await ui.confirmar('Registrar ingreso');
    assert.equal(ui.eventos.listo.length, 1);
    assert.equal(ui.toasts.at(-1).message, 'Ingreso registrado.');
    const uuid = enviados[0].cuerpo.uuid_cliente;
    igual(enviados[1].cuerpo, {uuid_cliente: uuid, lineas: [{item_id: 20, cantidad: 30}], origen: 'OTRO', origen_detalle: 'Vecinos', comprobante: 'R-001'});
    assert.ok(enviados[1].ruta.endsWith('/stock/ingresos/'));
    assert.equal(enviados[0].cuerpo.uuid_cliente, enviados[1].cuerpo.uuid_cliente);
  } finally { await ui.close(); }
});

test('Traspasar: el destino sale de destinos-traspaso; SALDO_INSUFICIENTE conserva lo cargado; STOCK_NO_HABILITADO se explica', async () => {
  const base = await preparar();
  const enviados = servidor(base.r, {get: {
    [RUTA_SALDO + 'destinos-traspaso/']: [{dispositivo: {id: 8, nombre: 'Escuela 12'}, edificio: {id: 5, nombre: 'Edificio Beta'}}],
    [RUTA_SALDO]: SALDO(),
  }, posts: [
    rechazo(409, {code: 'SALDO_INSUFICIENTE', detail: 'No alcanza.', saldos: [{item_id: 12, nombre: 'Colchón', unidad: 'unidad', cantidad: 4, alcanza: false}]}),
    rechazo(409, {code: 'STOCK_NO_HABILITADO', detail: 'x'}),
    response(201, OPERACION({tipo: 'TRASPASO_SALIDA'})),
  ]});
  const ui = await montar('StockTraspasoScreen', {}, base);
  try {
    await ui.tocar('Traspasar');
    assert.equal(enviados.length, 0);
    assert.ok(ui.hay('Elegí a qué edificio se traspasa.'));
    await ui.elegir('Edificio de destino: Edificio Beta · Escuela 12');
    await ui.escribir('Cantidad de Colchón (unidad)', '9');
    await ui.escribir('Observación (opcional)', 'Urgente');
    await ui.confirmar('Traspasar');
    assert.equal(ui.alerts[0][1], 'Se pasan a Edificio Beta:\n• Colchón: 9 · unidad\nEs inmediato: el destino no confirma, y no se puede deshacer desde la app.');
    assert.ok(ui.hay('Ahora hay: 4 · unidad'));
    assert.equal(ui.campo('Cantidad de Colchón (unidad)').props.value, '9');
    assert.equal(ui.radio('Edificio de destino: Edificio Beta · Escuela 12').props.accessibilityState.checked, true, 'el destino sigue elegido');
    await ui.escribir('Cantidad de Colchón (unidad)', '4');
    await ui.confirmar('Traspasar');
    assert.ok(ui.hay('No se movió nada'));
    await ui.confirmar('Traspasar');
    assert.equal(ui.eventos.listo.length, 1);
    const uuid = enviados[0].cuerpo.uuid_cliente;
    igual(enviados[2].cuerpo, {uuid_cliente: uuid, destino_dispositivo_id: 8, destino_edificio_id: 5, lineas: [{item_id: 12, cantidad: 4}], observacion: 'Urgente'});
    assert.deepEqual([...new Set(enviados.map(e => e.cuerpo.uuid_cliente))], [uuid]);
    assert.ok(enviados[0].ruta.endsWith('/stock/traspasos/'));
  } finally { await ui.close(); }

  const vacio = await preparar();
  servidor(vacio.r, {get: {[RUTA_SALDO + 'destinos-traspaso/']: [], [RUTA_SALDO]: SALDO()}});
  const ui2 = await montar('StockTraspasoScreen', {}, vacio);
  try {
    assert.ok(ui2.hay('No hay otro edificio al que puedas traspasar desde acá.'));
    assert.equal(ui2.boton('Traspasar').props.disabled, true);
  } finally { await ui2.close(); }
});

test('Ajustar: SALDO_CAMBIO muestra el saldo nuevo, conserva insumo, motivo y detalle, pide recontar y manda el saldo_visto nuevo', async () => {
  const base = await preparar();
  const enviados = servidor(base.r, {get: {[RUTA_SALDO]: SALDO()}, posts: [
    rechazo(409, {code: 'SALDO_CAMBIO', detail: 'El saldo cambió mientras contabas: ahora hay 7 y habías visto 18. Volvé a contar.', saldo_actual: 7, saldo_visto: 18}),
    rechazo(503, {}),
    response(201, OPERACION({tipo: 'AJUSTE'})),
  ]});
  const ui = await montar('StockAjusteScreen', {}, base);
  try {
    await ui.tocar('Ajustar saldo');
    assert.equal(enviados.length, 0);
    assert.ok(ui.hay('Elegí el insumo que contaste.') && ui.hay('Elegí el motivo del ajuste.'));
    await ui.elegir('Insumo: Colchón: 18 · unidad');
    await ui.escribir('Cantidad contada', '18');
    await ui.elegir('Motivo: Otro');
    await ui.tocar('Ajustar saldo');
    assert.ok(ui.hay('Contaste lo mismo que hay') && ui.hay('Contá qué pasó.'));
    await ui.escribir('Cantidad contada', '10');
    await ui.escribir('Detalle', 'Se mojaron');
    await ui.confirmar('Ajustar saldo');
    assert.match(ui.alerts[0][1], /de 18 · unidad a 10 · unidad/);
    igual(enviados[0].cuerpo, {uuid_cliente: enviados[0].cuerpo.uuid_cliente, item_id: 12, cantidad_contada: 10, saldo_visto: 18, motivo: 'OTRO', detalle: 'Se mojaron'});
    assert.ok(ui.hay('ahora hay 7'));
    assert.ok(ui.hay('Saldo en el sistema: 7 · unidad'), 'el saldo nuevo');
    assert.equal(ui.radio('Insumo: Colchón: 7 · unidad').props.accessibilityState.checked, true, 'sigue elegido el mismo insumo');
    assert.equal(ui.radio('Motivo: Otro').props.accessibilityState.checked, true);
    assert.equal(ui.campo('Detalle').props.value, 'Se mojaron');
    assert.equal(ui.campo('Cantidad contada').props.value, '', 'hay que volver a contar');
    await ui.escribir('Cantidad contada', '6');
    await ui.confirmar('Ajustar saldo');
    assert.equal(enviados[1].cuerpo.saldo_visto, 7);
    assert.equal(enviados[1].cuerpo.cantidad_contada, 6);
    assert.equal(ui.campo('Cantidad contada').props.value, '6', 'un 503 no borra nada');
    await ui.confirmar('Reintentar');
    assert.equal(ui.eventos.listo.length, 1);
    assert.deepEqual([...new Set(enviados.map(e => e.cuerpo.uuid_cliente))].length, 1, 'el mismo uuid en los 3 envíos');
    assert.ok(enviados[0].ruta.endsWith('/stock/ajustes/'));
  } finally { await ui.close(); }
});

test('Saldo: los botones de escritura salen solo con `puede.*` en true y abren su acción', async () => {
  const casos = [
    [{entregar: false, ingresar: false, ajustar: false}, []],
    [{entregar: true, ingresar: false, ajustar: false}, ['Entregar a una persona']],
    [{entregar: false, ingresar: true, ajustar: false}, ['Ingresar stock', 'Traspasar a otro edificio']],
    [{entregar: false, ingresar: false, ajustar: true}, ['Ajustar saldo']],
    [{entregar: true, ingresar: true, ajustar: true}, ['Entregar a una persona', 'Ingresar stock', 'Traspasar a otro edificio', 'Ajustar saldo']],
    [{}, []],
  ];
  for (const [puede, esperados] of casos) {
    const base = await preparar();
    base.r.setFetch(async (url) => response(200, String(url).includes('/movimientos/') ? {resultados: [], siguiente: null} : SALDO({puede})));
    const ui = await montar('StockSaldoScreen', {}, base);
    try {
      const visibles = ui.botones().filter(t => t !== 'Cargar más');
      assert.deepEqual(visibles, esperados, JSON.stringify(puede));
      if (esperados.length === 4) {
        await ui.tocar('Traspasar a otro edificio');
        await ui.tocar('Ajustar saldo');
        assert.deepEqual(ui.eventos.accion, ['traspasar', 'ajustar']);
      }
    } finally { await ui.close(); }
  }
});



// ---------------------------------------------------------------------------------------------------------------------
// Resultado incierto (timeout, corte, 5xx): el formulario se congela y el reintento manda el MISMO cuerpo
// ---------------------------------------------------------------------------------------------------------------------
// En las pantallas, el pedido que se corta con la red andando (un timeout real tarda 30 s): resultado incierto igual.
const timeout = () => { throw new TypeError('Network request failed'); };
const DESTINOS = [{dispositivo: {id: 8, nombre: 'Escuela 12'}, edificio: {id: 5, nombre: 'Edificio Beta'}},
  {dispositivo: {id: 9, nombre: 'Escuela 30'}, edificio: {id: 6, nombre: 'Edificio Gama'}}];
const GET_TRASPASO = () => ({[RUTA_SALDO + 'destinos-traspaso/']: DESTINOS, [RUTA_SALDO]: SALDO()});
const estaCongelado = (ui, etiqueta) => ui.campo(etiqueta).props.editable === false || ui.campo(etiqueta).props.deshabilitado === true || ui.campo(etiqueta).props.disabled === true;

test('Incierto: tras un timeout no se puede cambiar el destino ni sale un segundo POST con otro cuerpo; el texto no es el de sin conexión', async () => {
  const base = await preparar();
  const enviados = servidor(base.r, {get: GET_TRASPASO(), posts: [timeout, response(201, OPERACION({tipo: 'TRASPASO_SALIDA'}))]});
  const ui = await montar('StockTraspasoScreen', {}, base);
  try {
    await ui.elegir('Edificio de destino: Edificio Beta · Escuela 12');
    await ui.escribir('Cantidad de Colchón (unidad)', '2');
    await ui.confirmar('Traspasar');
    assert.equal(enviados.length, 1);
    assert.ok(ui.hay('Se cortó la conexión') && ui.hay('pudo haber llegado'), 'texto de pedido en camino, no el de sin conexión');
    assert.equal(ui.hay('No se envió nada'), false);
    assert.deepEqual(ui.botones().filter(t => ['Reintentar', 'Salir', 'Traspasar', 'Cancelar'].includes(t)), ['Reintentar', 'Salir']);
    // El destino y las cantidades están deshabilitados.
    assert.equal(ui.radio('Edificio de destino: Edificio Gama · Escuela 30').props.disabled, true);
    assert.equal(ui.campo('Cantidad de Colchón (unidad)').props.editable === false || ui.campo('Cantidad de Colchón (unidad)').props.deshabilitado === true || ui.campo('Cantidad de Colchón (unidad)').props.disabled === true, true);
    // Aunque el estado cambie por afuera (la UI deshabilitada no debería permitirlo), el reintento sale con el cuerpo viejo.
    await ui.hacer(() => ui.radio('Edificio de destino: Edificio Gama · Escuela 30').props.onPress());
    await ui.confirmar('Reintentar');
    assert.equal(enviados.length, 2);
    igual(enviados[1].cuerpo, enviados[0].cuerpo);
    assert.equal(enviados[1].cuerpo.destino_edificio_id, 5, 'sigue yendo a Edificio Beta');
    assert.equal(ui.eventos.listo.length, 1);
  } finally { await ui.close(); }
});

test('Incierto: timeout → campos deshabilitados y el reintento manda el cuerpo idéntico (mismo uuid); un 5xx congela igual', async () => {
  const base = await preparar();
  const enviados = servidor(base.r, {get: {[RUTA_SALDO]: SALDO()}, posts: [timeout, rechazo(503, {}), response(201, OPERACION())]});
  const ui = await montar('StockEntregaScreen', {}, base);
  try {
    await ui.escribir('DNI', '30111222');
    await ui.escribir('Cantidad de Colchón (unidad)', '2');
    await ui.escribir('Observación (opcional)', 'Frío');
    await ui.confirmar('Entregar');
    for (const etiqueta of ['DNI', 'Cantidad de Colchón (unidad)', 'Observación (opcional)']) assert.equal(estaCongelado(ui, etiqueta), true, etiqueta);
    assert.equal(ui.boton('Buscar persona').props.disabled, true);
    // El reintento ignora lo que haya en pantalla: va el cuerpo del primer envío.
    await ui.confirmar('Reintentar');
    assert.equal(enviados.length, 2);
    igual(enviados[1].cuerpo, enviados[0].cuerpo);
    assert.ok(ui.hay('pudo haber llegado'), '5xx: sigue congelado');
    assert.equal(estaCongelado(ui, 'DNI'), true);
    await ui.confirmar('Reintentar');
    igual(enviados[2].cuerpo, enviados[0].cuerpo);
    assert.equal(ui.eventos.listo.length, 1);
  } finally { await ui.close(); }
});

test('Incierto: sin conexión ANTES de enviar no manda nada y el formulario se puede editar', async () => {
  const base = await preparar();
  const enviados = servidor(base.r, {get: GET_TRASPASO(), posts: [response(201, OPERACION())]});
  const ui = await montar('StockTraspasoScreen', {}, base);
  try {
    await ui.elegir('Edificio de destino: Edificio Beta · Escuela 12');
    await ui.escribir('Cantidad de Colchón (unidad)', '2');
    base.r.setOnline(false);
    await ui.confirmar('Traspasar');
    assert.equal(enviados.length, 0, 'sin red no sale el POST');
    assert.ok(ui.hay('No se envió nada'));
    assert.deepEqual(ui.botones().filter(t => ['Reintentar', 'Salir', 'Traspasar', 'Cancelar'].includes(t)), ['Traspasar', 'Cancelar'], 'no se congela');
    await ui.elegir('Edificio de destino: Edificio Gama · Escuela 30');
    base.r.setOnline(true);
    await ui.confirmar('Traspasar');
    assert.equal(enviados.length, 1);
    assert.equal(enviados[0].cuerpo.destino_edificio_id, 6, 'se pudo cambiar el destino: nunca salió el primero');
  } finally { await ui.close(); }
});

test('Incierto: UUID_EN_USO después de un incierto NO invita a reenviar: manda a revisar los movimientos', async () => {
  const base = await preparar();
  const enviados = servidor(base.r, {get: GET_TRASPASO(), posts: [timeout, rechazo(409, {code: 'UUID_EN_USO', detail: 'x'})]});
  const ui = await montar('StockTraspasoScreen', {}, base);
  try {
    await ui.elegir('Edificio de destino: Edificio Beta · Escuela 12');
    await ui.escribir('Cantidad de Colchón (unidad)', '2');
    await ui.confirmar('Traspasar');
    await ui.confirmar('Reintentar');
    assert.ok(ui.hay('Revisá los movimientos') && ui.hay('no lo mandes de nuevo'));
    assert.equal(ui.hay('volvé a tocar el botón'), false);
    assert.equal(ui.boton('Reintentar').props.disabled, true, 'ya no se puede reenviar');
    await ui.confirmar('Reintentar');
    assert.equal(enviados.length, 2, 'ni un tercer POST');
    assert.equal(enviados[0].cuerpo.uuid_cliente, enviados[1].cuerpo.uuid_cliente, 'no se regeneró el uuid');
    assert.equal(ui.eventos.listo.length, 0);
  } finally { await ui.close(); }
});

test('Incierto: 200 ya_existia con movimientos distintos a lo enviado → advertencia, no toast de éxito ni salida; con los mismos, éxito', async () => {
  const base = await preparar();
  const enviados = servidor(base.r, {get: {[RUTA_SALDO]: SALDO()}, posts: [
    timeout,
    response(200, OPERACION({ya_existia: true, movimientos: [{item_id: 12, nombre: 'Colchón', unidad: 'unidad', cantidad: -5, saldo_posterior: 13}]})),
  ]});
  const ui = await montar('StockEntregaScreen', {}, base);
  try {
    await ui.escribir('DNI', '30111222');
    await ui.escribir('Cantidad de Colchón (unidad)', '2');
    await ui.confirmar('Entregar');
    await ui.confirmar('Reintentar');
    assert.equal(enviados.length, 2);
    assert.ok(ui.hay('datos distintos'), 'advertencia');
    assert.equal(ui.toasts.some(t => t.type === 'success'), false, 'no hay toast de éxito');
    assert.equal(ui.eventos.listo.length, 0, 'no sale como si hubiera registrado lo de la pantalla');
    assert.equal(ui.boton('Reintentar').props.disabled, true);
  } finally { await ui.close(); }

  const otra = await preparar();
  servidor(otra.r, {get: {[RUTA_SALDO]: SALDO()}, posts: [timeout,
    response(200, OPERACION({ya_existia: true, movimientos: [{item_id: 12, nombre: 'Colchón', unidad: 'unidad', cantidad: -2, saldo_posterior: 16}]}))]});
  const ui2 = await montar('StockEntregaScreen', {}, otra);
  try {
    await ui2.escribir('DNI', '30111222');
    await ui2.escribir('Cantidad de Colchón (unidad)', '2');
    await ui2.confirmar('Entregar');
    await ui2.confirmar('Reintentar');
    assert.equal(ui2.eventos.listo.length, 1);
    assert.equal(ui2.toasts.at(-1).message, otra.s.TEXTO_YA_EXISTIA);
    assert.equal(otra.s.TEXTO_YA_EXISTIA, 'Esto ya estaba registrado: no se repitió.');
  } finally { await ui2.close(); }
});

test('coincideConLoEnviado: líneas (en valor absoluto) y ajuste por insumo y saldo_posterior', async () => {
  const {s} = await preparar();
  const op = (movimientos) => ({movimientos});
  assert.equal(s.coincideConLoEnviado(op([{item_id: 12, cantidad: -2}, {item_id: 15, cantidad: -1}]), {lineas: [{item_id: 15, cantidad: 1}, {item_id: 12, cantidad: 2}]}), true);
  assert.equal(s.coincideConLoEnviado(op([{item_id: 12, cantidad: 5}]), {lineas: [{item_id: 12, cantidad: 2}]}), false);
  assert.equal(s.coincideConLoEnviado(op([{item_id: 12, cantidad: -2}]), {lineas: [{item_id: 12, cantidad: 2}, {item_id: 15, cantidad: 1}]}), false);
  assert.equal(s.coincideConLoEnviado(op([{item_id: 20, cantidad: -2}]), {lineas: [{item_id: 12, cantidad: 2}]}), false);
  assert.equal(s.coincideConLoEnviado(op([{item_id: 12, cantidad: -8, saldo_posterior: 10}]), {item_id: 12, saldo_posterior: 10}), true);
  assert.equal(s.coincideConLoEnviado(op([{item_id: 20, cantidad: -8, saldo_posterior: 10}]), {item_id: 12, saldo_posterior: 10}), false);
  assert.equal(s.coincideConLoEnviado(op([{item_id: 12, cantidad: -8, saldo_posterior: 9}]), {item_id: 12, saldo_posterior: 10}), false);
});

test('Doble toque en el mismo frame: dos enviar sin await en el medio mandan UN solo POST (guarda por ref)', async () => {
  const base = await preparar();
  let liberar;
  const enviados = servidor(base.r, {get: {[RUTA_SALDO]: SALDO()}, posts: [() => new Promise(resolve => { liberar = () => resolve(response(201, OPERACION())); })]});
  const ui = await montar('StockIngresoScreen', {}, base);
  try {
    await ui.escribir('Cantidad de Agua (bidón)', '30');
    await ui.elegir('Origen: Donación');
    await ui.tocar('Registrar ingreso');
    const confirmar = ui.alerts.at(-1)[2].find(b => b.style !== 'cancel').onPress;
    // Dos confirmaciones dentro del mismo frame, sin re-render entre las dos.
    await renderer.act(async () => { confirmar(); confirmar(); await esperar(10); });
    assert.equal(enviados.length, 1, 'un solo POST');
    await ui.hacer(() => liberar());
    assert.equal(ui.eventos.listo.length, 1);
  } finally { await ui.close(); }
});

test('Entregar: con sexo pedido también se pueden cargar nombre y apellido; con los dos no hace falta el sexo (alta mínima, §17.1)', async () => {
  const {s} = await preparar();
  const ok = {dni: '30111222', cantidades: {12: '1'}, insumos: [{item_id: 12}]};
  assert.ok(s.validarEntrega({...ok, pideSexo: true}).sexo, 'sin sexo ni nombre: falta el sexo');
  assert.equal(s.hayErrores(s.validarEntrega({...ok, pideSexo: true, nombre: 'Ana', apellido: 'Paz'})), false, 'con nombre y apellido no se exige el sexo');
  assert.ok(s.validarEntrega({...ok, pideSexo: true, nombre: 'Ana'}).apellido, 'a medias: falta el apellido');

  const base = await preparar();
  const enviados = servidor(base.r, {get: {[RUTA_SALDO + 'persona/']: {persona: null, historial: []}, [RUTA_SALDO]: SALDO()}, posts: [response(201, OPERACION())]});
  const ui = await montar('StockEntregaScreen', {}, base);
  try {
    await ui.escribir('DNI', '30111222');
    await ui.escribir('Cantidad de Colchón (unidad)', '2');
    await ui.tocar('Buscar persona');
    assert.ok(ui.radio('Sexo: Femenino') && ui.campo('Nombre (si no sabés el sexo)') && ui.campo('Apellido (si no sabés el sexo)'), 'con el aviso de «cargá su nombre y apellido» están los campos');
    await ui.escribir('Nombre (si no sabés el sexo)', 'Ana');
    await ui.escribir('Apellido (si no sabés el sexo)', 'Paz');
    await ui.confirmar('Entregar');
    assert.equal(enviados.length, 1);
    igual(enviados[0].cuerpo, {uuid_cliente: enviados[0].cuerpo.uuid_cliente, dni: '30111222', lineas: [{item_id: 12, cantidad: 2}], nombre: 'Ana', apellido: 'Paz'});
  } finally { await ui.close(); }
});

test('Incierto: un timeout real se clasifica con su propio texto (no el de sin conexión) y congela; sin red antes de enviar no', async () => {
  const {s} = await preparar();
  const c = (error) => JSON.parse(JSON.stringify(s.clasificarErrorEscritura(error)));
  const t = c({network: true, timeout: true});
  assert.deepEqual([t.tipo, t.incierto, t.mensaje], ['sin_red', true, s.TEXTO_TIMEOUT_ESCRITURA]);
  assert.notEqual(s.TEXTO_TIMEOUT_ESCRITURA, s.TEXTO_SIN_RED_ESCRITURA);
  assert.equal(c({network: true}).incierto, undefined, 'sin conexión (sin timeout): no salió');
  assert.equal(c({status: 503, payload: {}}).incierto, true);
  assert.equal(c({status: 409, payload: {code: 'SALDO_INSUFICIENTE'}}).incierto, undefined);
  const sesion = s.crearSesionEnvio(() => 'u');
  const llamar = () => { throw Object.assign(new Error('x'), {network: true, timeout: true}); };
  assert.equal((await s.enviarOperacion(sesion, llamar)).clasificacion.mensaje, s.TEXTO_TIMEOUT_ESCRITURA);
  assert.equal(sesion.incierto(), true);
  // Un rechazo definitivo del back (nada se asentó) levanta el congelado.
  assert.equal(sesion.resolver({tipo: 'saldo_insuficiente'}).tipo, 'saldo_insuficiente');
  assert.equal(sesion.incierto(), false);
});

// Cada pantalla: cómo se llena hasta el envío y qué campos tienen que quedar bloqueados tras un timeout.
const PANTALLAS_ESCRITURA = [
  {nombre: 'Entregar', pantalla: 'StockEntregaScreen', get: () => ({[RUTA_SALDO]: SALDO()}), boton: 'Entregar',
    llenar: async (ui) => { await ui.escribir('DNI', '30111222'); await ui.escribir('Cantidad de Colchón (unidad)', '2'); },
    campos: ['DNI', 'Cantidad de Colchón (unidad)', 'Observación (opcional)']},
  {nombre: 'Ingresar', pantalla: 'StockIngresoScreen', get: () => ({[RUTA_SALDO]: SALDO()}), boton: 'Registrar ingreso',
    llenar: async (ui) => {
      await ui.escribir('Cantidad de Agua (bidón)', '30'); await ui.elegir('Origen: Otro'); await ui.escribir('Detalle del origen', 'Vecinos');
    },
    campos: ['Cantidad de Agua (bidón)', 'Detalle del origen', 'Comprobante (opcional)']},
  {nombre: 'Traspasar', pantalla: 'StockTraspasoScreen', get: GET_TRASPASO, boton: 'Traspasar',
    llenar: async (ui) => { await ui.elegir('Edificio de destino: Edificio Beta · Escuela 12'); await ui.escribir('Cantidad de Colchón (unidad)', '2'); },
    campos: ['Cantidad de Colchón (unidad)', 'Observación (opcional)'], radios: ['Edificio de destino: Edificio Gama · Escuela 30']},
  {nombre: 'Ajustar', pantalla: 'StockAjusteScreen', get: () => ({[RUTA_SALDO]: SALDO()}), boton: 'Ajustar saldo',
    llenar: async (ui) => {
      await ui.elegir('Insumo: Colchón: 18 · unidad'); await ui.escribir('Cantidad contada', '10');
      await ui.elegir('Motivo: Otro'); await ui.escribir('Detalle', 'Se mojaron');
    },
    campos: ['Cantidad contada', 'Detalle'], radios: ['Insumo: Colchón: 18 · unidad', 'Motivo: Otro']},
];

for (const p of PANTALLAS_ESCRITURA) {
  test(`${p.nombre}: tras un timeout los campos quedan deshabilitados y el reintento sale con el mismo cuerpo`, async () => {
    const base = await preparar();
    const enviados = servidor(base.r, {get: p.get(), posts: [timeout, response(201, OPERACION())]});
    const ui = await montar(p.pantalla, {}, base);
    try {
      await p.llenar(ui);
      for (const etiqueta of p.campos) assert.equal(estaCongelado(ui, etiqueta), false, `${etiqueta}: editable antes de enviar`);
      await ui.confirmar(p.boton);
      assert.equal(enviados.length, 1);
      assert.ok(ui.hay('pudo haber llegado'));
      for (const etiqueta of p.campos) assert.equal(estaCongelado(ui, etiqueta), true, `${etiqueta}: congelado tras el timeout`);
      for (const etiqueta of p.radios || []) assert.equal(ui.radio(etiqueta).props.disabled, true, `${etiqueta}: congelado tras el timeout`);
      await ui.confirmar('Reintentar');
      assert.equal(enviados.length, 2);
      igual(enviados[1].cuerpo, enviados[0].cuerpo);
    } finally { await ui.close(); }
  });
}

test('Entregar: si quedó un nombre suelto y la persona aparece en el Registro, la entrega no se traba', async () => {
  const {s} = await preparar();
  const ok = {dni: '30111222', cantidades: {12: '1'}, insumos: [{item_id: 12}]};
  assert.equal(s.hayErrores(s.validarEntrega({...ok, pideSexo: false, pideNombre: false, nombre: 'Juan', apellido: ''})), false, 'persona encontrada: el nombre suelto no cuenta');
  assert.ok(s.validarEntrega({...ok, pideSexo: true, nombre: 'Juan'}).apellido, 'sin encontrarla, el nombre a medias sigue pidiendo el apellido');

  const base = await preparar();
  let persona = null;
  const enviados = [];
  base.r.setFetch(async (url, opciones) => {
    const ruta = String(url).replace('https://example.test', '');
    if (ruta.startsWith(RUTA_SALDO + 'persona/')) return response(200, {persona, historial: []});
    if (opciones?.method === 'POST') { enviados.push(JSON.parse(opciones.body)); return response(201, OPERACION()); }
    return response(200, SALDO());
  });
  const ui = await montar('StockEntregaScreen', {}, base);
  try {
    await ui.escribir('DNI', '30111222');
    await ui.escribir('Cantidad de Colchón (unidad)', '2');
    await ui.tocar('Buscar persona');
    await ui.escribir('Nombre (si no sabés el sexo)', 'Juan');
    await ui.elegir('Sexo: Masculino');
    persona = {dni: '30111222', nombre: 'Juan', apellido: 'Paz'};
    await ui.tocar('Buscar persona');
    assert.ok(ui.hay('Juan Paz'), 'la persona apareció y los campos de nombre se ocultaron');
    assert.equal(ui.campo('Apellido (si no sabés el sexo)'), undefined);
    await ui.confirmar('Entregar');
    assert.equal(enviados.length, 1, 'la entrega sale');
    assert.equal(ui.eventos.listo.length, 1);
    assert.equal('nombre' in enviados[0], false, 'no manda el nombre suelto: la persona ya existe');
  } finally { await ui.close(); }
});

test('Sin conexión al reintentar tras un incierto: el texto sigue diciendo que el envío anterior pudo haber llegado', async () => {
  const base = await preparar();
  const enviados = servidor(base.r, {get: {[RUTA_SALDO]: SALDO()}, posts: [timeout, response(201, OPERACION())]});
  const ui = await montar('StockEntregaScreen', {}, base);
  try {
    await ui.escribir('DNI', '30111222');
    await ui.escribir('Cantidad de Colchón (unidad)', '2');
    await ui.confirmar('Entregar');
    base.r.setOnline(false);
    await ui.confirmar('Reintentar');
    assert.equal(enviados.length, 1, 'sin red no sale nada');
    assert.ok(ui.hay('Necesitás conexión para reintentar') && ui.hay('pudo haber llegado'));
    assert.equal(ui.hay('No se envió nada'), false, 'no contradice el aviso anterior');
    assert.equal(estaCongelado(ui, 'DNI'), true, 'sigue congelado');
    base.r.setOnline(true);
    await ui.confirmar('Reintentar');
    assert.equal(enviados.length, 2);
    igual(enviados[1].cuerpo, enviados[0].cuerpo);
  } finally { await ui.close(); }
});

// Un archivo guardado con la codificación equivocada (BOM o UTF-8 leído como cp1252, que deja una A con tilde delante de cada acento) pasa la suite pero rompe los textos.
test('Codificación: ningún .js de src ni de tests tiene BOM ni acentos en doble codificación', () => {
  const malos = [];
  const recorrer = (dir) => fs.readdirSync(dir, {withFileTypes: true}).forEach((e) => {
    const ruta = path.join(dir, e.name);
    if (e.isDirectory()) return recorrer(ruta);
    if (!/\.(js|cjs|jsx)$/.test(e.name)) return;
    const bytes = fs.readFileSync(ruta);
    const texto = bytes.toString('utf8');
    if ((bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) || texto.includes(String.fromCharCode(0xc3))) malos.push(path.relative(path.join(__dirname, '..'), ruta));
  });
  recorrer(src);
  recorrer(__dirname);
  assert.deepEqual(malos, []);
});
