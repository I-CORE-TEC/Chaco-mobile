// Acciones de plazas (contrato §15 y §16): el servicio (cuerpos, rutas, clasificación de errores) y las tres
// pantallas (egreso, cambio de cama, hoja de acciones de la cama), con la API real sobre el fetch falso del runtime.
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

const root = path.join(__dirname, '..');
const native = Object.fromEntries(['View', 'Text', 'ScrollView', 'Pressable', 'ActivityIndicator', 'TextInput'].map(name => [name, name]));
Object.assign(native, {Platform: {OS: 'android'}, StyleSheet: {create: value => value}});
const theme = {colors: new Proxy({}, {get: () => '#5059BC'})};
const typography = {bold: 'Manrope', medium: 'Manrope', semibold: 'Manrope', regular: 'Manrope'};
const text = node => node.children.map(value => typeof value === 'string' ? value : typeof value === 'number' ? String(value) : text(value)).join('');
const esperar = (ms = 0) => new Promise(resolve => setTimeout(resolve, ms));
const plano = valor => JSON.parse(JSON.stringify(valor ?? null));

function loadPure(relative) {
  const {code} = transformSync(fs.readFileSync(path.join(root, relative), 'utf8'), {
    babelrc: false, configFile: false, plugins: ['@babel/plugin-transform-modules-commonjs']});
  const module = {exports: {}};
  vm.runInNewContext('(function(module,exports){' + code + '\n})', {})(module, module.exports);
  return module.exports;
}

function loadScreen(relative, mocks) {
  const filename = path.join(root, relative);
  const {code} = transformSync(fs.readFileSync(filename, 'utf8'), {
    filename, babelrc: false, configFile: false,
    plugins: ['@babel/plugin-transform-react-jsx', '@babel/plugin-transform-modules-commonjs']});
  const module = {exports: {}};
  const context = vm.createContext({console, setTimeout, clearTimeout, Date, setInterval: () => 0, clearInterval: () => {}});
  vm.runInContext('(function(require,module,exports){' + code + '\n})', context)(
    name => { assert.ok(mocks[name], 'Missing screen mock: ' + name); return mocks[name]; }, module, module.exports);
  return module.exports.default;
}

async function render(Screen, props) {
  let tree;
  await renderer.act(async () => { tree = renderer.create(React.createElement(Screen, props)); });
  await renderer.act(async () => { await esperar(5); });
  const labels = () => tree.root.findAllByType('Text').map(text);
  const press = async (label) => {
    const nodo = tree.root.findAllByType('Pressable').find(n => n.props.accessibilityLabel === label);
    assert.ok(nodo, 'Missing pressable ' + label);
    await renderer.act(async () => { await nodo.props.onPress(); await esperar(5); });
  };
  const botones = () => tree.root.findAllByType('CustomButton').map(b => b.props.title);
  const button = title => tree.root.findAllByType('CustomButton').find(node => node.props.title === title);
  const pressButton = async (title) => {
    const found = button(title);
    assert.ok(found, 'Missing CustomButton ' + title + ' — hay: ' + botones());
    await renderer.act(async () => { await found.props.onPress(); await esperar(5); });
  };
  const input = label => tree.root.findAllByType('TextInput').find(node => node.props.accessibilityLabel === label);
  const escribir = async (label, valor) => {
    const found = input(label);
    assert.ok(found, 'Missing input ' + label);
    await renderer.act(async () => { found.props.onChangeText(valor); });
  };
  return {tree, labels, press, botones, button, pressButton, input, escribir, close: async () => renderer.act(async () => tree.unmount())};
}

// Como en el ingreso: CampoFormulario se reemplaza por un TextInput con la etiqueta del campo; GrupoFormulario y
// evaluarDiseno son los reales.
const GrupoReal = ({group, renderCampo}) => React.createElement('View', null, group.items.map(item => renderCampo(item)));
const CampoStub = ({field, value, onChange, onFirmar}) => (field.tipo === 'FIRMA'
  ? React.createElement('CampoFirmaStub', {accessibilityLabel: field.etiqueta, value, onFirmar: item => onFirmar(field, item)})
  : React.createElement('TextInput', {accessibilityLabel: field.etiqueta, value: String(value ?? ''), onChangeText: onChange}));

async function entorno(rutas) {
  const runtime = await setup();
  runtime.setFetch(async () => response(200, {token: 'tok', user_id: 7, username: 'guardia', modulos: ['emergencia']}));
  await runtime.api.loginBecas({username: 'guardia', password: 'x'});
  const calls = [];
  runtime.setFetch(async (url, init = {}) => {
    const call = {url: String(url).replace('https://example.test', ''), method: init.method || 'GET', init,
      body: typeof init.body === 'string' ? JSON.parse(init.body) : init.body};
    calls.push(call);
    return rutas(call, calls);
  });
  const toasts = [];
  const alerts = [];
  const servicio = runtime.load('./plazasAccionesApi');
  const mocks = {
    react: React, 'react-native': native,
    '../context/ThemeContext': {useTheme: () => ({theme, typography})},
    '../context/ToastContext': {useToast: () => ({showToast: value => toasts.push(value), showAlert: (...args) => alerts.push(args)})},
    '../theme': loadPure('src/theme/tokens.js'),
    '../components/CustomButton': {__esModule: true, default: 'CustomButton'},
    '../components/FormInput': {__esModule: true, default: native.TextInput},
    '../utils/teclado': {keyboardDismissModeFor: () => 'on-drag'},
    '../utils/dni': {DNI_MAXLENGTH_TECLEADO: 12},
    '../components/InterruptorSiNo': {__esModule: true, default: () => null},
    '../utils/sinDocumento': {esCodigo: (valor) => /^[A-Za-z]{2}\d{2}[A-Za-z]{2}-\d+$/.test(String(valor).trim())},
    'expo-file-system/legacy': {readAsStringAsync: async () => 'QUJD', EncodingType: {Base64: 'base64'}},
    '../components/FechaInput': {__esModule: true, default: 'FechaInput'},
    '../components/formulario/CampoFormulario': {__esModule: true, default: CampoStub},
    '../components/formulario/GrupoFormulario': {__esModule: true, default: GrupoReal},
    '../services/plazasAccionesApi': servicio,
    '../services/plazasIngresoApi': runtime.load('./plazasIngresoApi'),
    '../services/definicionFormulario': runtime.load('./definicionFormulario'),
  };
  return {runtime, calls, toasts, alerts, servicio, mocks};
}

// Pulsa el botón de la última alerta de confirmación con ese texto.
const confirmar = async (alerts, titulo) => {
  const ultima = alerts[alerts.length - 1];
  assert.ok(ultima, 'No hubo confirmación');
  const boton = ultima[2].find(b => b.text === titulo);
  assert.ok(boton && boton.onPress, 'La confirmación no tiene «' + titulo + '»: ' + ultima[2].map(b => b.text));
  await renderer.act(async () => { await boton.onPress(); await esperar(5); });
};

const MAPA = {dispositivo: {id: 7}, edificio: {id: 3}, sectores: []};
const ESTADIA = {id: 12, persona: {nombre: 'Benítez, Ramón', dni: '30123456'}, sector: {id: 5, nombre: 'Aula 1'}, plaza: {id: 41, codigo: 'A1-05'},
  fecha_ingreso: '2026-11-18T21:40:00-03:00', acciones: ['egresar', 'reubicar']};
const MOTIVOS = [{id: 1, nombre: 'Volvió a su vivienda'}, {id: 2, nombre: 'Abandono'}];

// ---- Servicio ----

test('Cuerpos: reservar y prestar mandan dni, hasta y motivo, NUNCA desde ni sexo', async () => {
  const {servicio} = await entorno(() => response(200, {}));
  const reservar = servicio.cuerpoAccionPlaza('reservar', {dni: '30.123.456', hasta: '', motivo: ' Cuidado ', desde: '2026-01-01', sexo: 'F'});
  assert.deepEqual(plano(reservar), {dni: '30123456', motivo: 'Cuidado'});
  const prestar = servicio.cuerpoAccionPlaza('prestar', {dni: '30123456', hasta: '31/12/2099'});
  assert.deepEqual(Object.keys(prestar).sort(), ['dni', 'hasta']);
  assert.match(prestar.hasta, /^2099-12-31T23:59:00[+-]\d\d:\d\d$/);
  assert.ok(!('desde' in prestar) && !('sexo' in prestar));
});

test('Cuerpos: liberar con o sin motivo, sacar de servicio siempre con motivo, volver sin cuerpo', async () => {
  const {servicio} = await entorno(() => response(200, {}));
  assert.deepEqual(plano(servicio.cuerpoAccionPlaza('liberar', {})), {});
  assert.deepEqual(plano(servicio.cuerpoAccionPlaza('liberar', {motivo: 'Ya no viene'})), {motivo: 'Ya no viene'});
  assert.deepEqual(plano(servicio.cuerpoAccionPlaza('fuera_servicio', {motivo: 'Techo roto'})), {motivo: 'Techo roto'});
  assert.deepEqual(plano(servicio.cuerpoAccionPlaza('volver', {motivo: 'x'})), {});
});

test('Cuerpos: egreso y cambio de cama', async () => {
  const {servicio} = await entorno(() => response(200, {}));
  assert.deepEqual(plano(servicio.cuerpoEgreso({motivo_egreso_id: '2', destino: ' Casa ', pertenencias_devueltas: true, observaciones: ''})),
    {motivo_egreso_id: 2, destino: 'Casa', pertenencias_devueltas: true, observaciones: ''});
  assert.equal(servicio.cuerpoEgreso({motivo_egreso_id: 1, destino: 'x'}).pertenencias_devueltas, false);
  assert.deepEqual(plano(servicio.cuerpoCambioPlaza({plaza_id: '44', motivo: ' Pedido propio '})), {plaza_id: 44, motivo: 'Pedido propio'});
});

test('Cuerpos: el egreso con formulario manda {version, respuestas} y sin formulario queda como siempre', async () => {
  const {servicio} = await entorno(() => response(200, {}));
  const base = {motivo_egreso_id: 2, destino: 'Casa', pertenencias_devueltas: false, observaciones: ''};
  assert.deepEqual(plano(servicio.cuerpoEgreso({...base, formulario: {version: 3, respuestas: {c1: 'x', c2: 4}}})),
    {motivo_egreso_id: 2, destino: 'Casa', pertenencias_devueltas: false, observaciones: '', formulario: {version: 3, respuestas: {c1: 'x', c2: 4}}});
  assert.equal('formulario' in servicio.cuerpoEgreso({...base, formulario: null}), false);
  assert.equal('formulario' in servicio.cuerpoEgreso(base), false);
  assert.deepEqual(plano(servicio.cuerpoEgreso({...base, formulario: {version: 3}}).formulario), {version: 3, respuestas: {}});
  assert.equal(servicio.RUTAS_PLAZAS.egresoFormulario(12), '/api/emergencia/estadias/12/egreso/formulario/');
});

test('Errores: FORMULARIO_CAMBIO del egreso usa el detalle del servidor o el texto del egreso', async () => {
  const {servicio} = await entorno(() => response(200, {}));
  const c = (payload, contexto) => servicio.clasificarErrorPlaza({status: 409, payload}, contexto);
  assert.equal(c({code: 'FORMULARIO_CAMBIO', detail: 'El formulario de egreso cambió. Volvé a cargarlo.'}, 'estadia').tipo, 'formulario_cambio');
  assert.equal(c({code: 'FORMULARIO_CAMBIO'}, 'estadia').mensaje, 'El formulario de egreso cambió. Volvé a cargarlo.');
  assert.equal(c({code: 'FORMULARIO_CAMBIO'}, 'cama').mensaje, 'El formulario de ingreso cambió. Volvé a cargarlo.');
});

test('Las acciones de cama van a las rutas del contrato §15 y §16', async () => {
  const {servicio, calls} = await entorno((call) => response(200, call.url.includes('egresar') || call.url.includes('cambiar') ? {ok: true, mapa: MAPA} : MAPA));
  await servicio.accionarPlaza(41, 'reservar', {dni: '30123456'});
  await servicio.accionarPlaza(41, 'prestar', {dni: '30123456', hasta: '31/12/2099'});
  await servicio.accionarPlaza(41, 'liberar');
  await servicio.accionarPlaza(41, 'fuera_servicio', {motivo: 'x'});
  await servicio.accionarPlaza(41, 'volver');
  await servicio.egresarEstadia(12, {motivo_egreso_id: 1, destino: 'Casa'});
  await servicio.cambiarPlaza(12, {plaza_id: 44, motivo: 'x'});
  await servicio.getPlazasParaCambio(12);
  await servicio.getMotivosEgreso();
  assert.deepEqual(calls.map(c => `${c.method} ${c.url}`), [
    'POST /api/emergencia/plazas/41/reservar/', 'POST /api/emergencia/plazas/41/prestar/', 'POST /api/emergencia/plazas/41/liberar/',
    'POST /api/emergencia/plazas/41/fuera-servicio/', 'POST /api/emergencia/plazas/41/volver-servicio/',
    'POST /api/emergencia/estadias/12/egresar/', 'POST /api/emergencia/estadias/12/cambiar-plaza/',
    'GET /api/emergencia/estadias/12/plazas-para-cambio/', 'GET /api/emergencia/motivos-egreso/']);
  await assert.rejects(() => servicio.accionarPlaza(41, 'baja'));
});

test('Errores: se clasifican por status y code', async () => {
  const {servicio} = await entorno(() => response(200, {}));
  const c = (status, payload, extra = {}, contexto) => servicio.clasificarErrorPlaza({status, payload, ...extra}, contexto);
  assert.equal(c(403, {code: 'SIN_PERMISO', detail: 'x'}).tipo, 'sin_permiso');
  assert.equal(c(403, {code: 'SIN_PERMISO', detail: 'Falta dispositivo.egresar.'}).mensaje, 'Falta dispositivo.egresar.');
  assert.equal(c(403, {code: 'SIN_PERMISO'}).mensaje, 'No tenés permiso para esta acción.');
  assert.equal(c(403, null).tipo, 'reintentable', '403 sin code es del WAF');
  assert.equal(c(403, {detail: 'Forbidden'}).tipo, 'reintentable');
  assert.equal(c(403, {code: 'SIN_MODULO', detail: 'Sin módulo'}).tipo, 'sin_modulo');
  const egreso = c(409, {code: 'EGRESO_CON_FORMULARIO', detail: 'Este egreso se registra desde el backoffice.'});
  assert.equal(egreso.tipo, 'egreso_con_formulario');
  assert.equal(egreso.mensaje, 'Este egreso se registra desde el backoffice.');
  assert.equal(c(404, {detail: 'No encontrado.'}).mensaje, 'La cama ya no está disponible, actualizá.');
  assert.equal(c(404, {detail: 'No encontrado.'}, {}, 'estadia').mensaje, 'La estadía ya no está disponible, actualizá.');
  const persona = c(400, {code: 'PERSONA_NO_ENCONTRADA', detail: 'No hay nadie con ese DNI.'});
  assert.equal(persona.tipo, 'persona_no_encontrada');
  assert.deepEqual(plano(persona.errores), {dni: ['No hay nadie con ese DNI.']});
  const validacion = c(400, {code: 'VALIDACION', detail: 'Hay errores.', motivo: ['Obligatorio.'], hasta: ['Tiene que ser futura.']});
  assert.equal(validacion.tipo, 'validacion');
  assert.deepEqual(plano(validacion.errores), {motivo: ['Obligatorio.'], hasta: ['Tiene que ser futura.']});
  assert.equal(validacion.plazaOcupada, false);
  assert.equal(c(400, {code: 'VALIDACION', plaza_id: ['La plaza está ocupada.']}).plazaOcupada, true);
  assert.equal(c(400, {code: 'VALIDACION', detail: 'Ya tiene otra plaza.', non_field_errors: ['Ya tiene otra plaza.']}).errores.non_field_errors[0], 'Ya tiene otra plaza.');
  assert.equal(c(401, {}).tipo, 'sesion');
  assert.equal(c(503, {}).tipo, 'reintentable');
  assert.equal(c(0, null, {network: true}).tipo, 'reintentable');
});

test('Acciones visibles: solo las que vienen en plaza.acciones', async () => {
  const {servicio} = await entorno(() => response(200, {}));
  assert.deepEqual(plano(servicio.accionesDeCama({acciones: ['reservar', 'prestar', 'fuera_servicio']})),
    {reservar: true, prestar: true, liberar: false, fueraServicio: true, volver: false, egresar: false, reubicar: false});
  assert.equal(servicio.accionesDeCama({acciones: ['volver']}).volver, true);
  assert.equal(servicio.accionesDeCama(null).reservar, false);
});

test('Validación en el teléfono: prestar exige hasta, sacar de servicio exige motivo', async () => {
  const {servicio} = await entorno(() => response(200, {}));
  assert.ok(servicio.validarAccionPlaza('prestar', {dni: '30123456'}).hasta);
  assert.ok(servicio.validarAccionPlaza('reservar', {dni: '12'}).dni);
  // #1441: con letras se rechaza con el mensaje del DNI; con puntos o guiones se acepta.
  for (const malo of ['3012345A', '3O123456']) assert.deepEqual(plano(servicio.validarAccionPlaza('reservar', {dni: malo}).dni), ['Ingresá un DNI de 7 u 8 números (podés escribirlo con o sin puntos).'], malo);
  for (const bueno of ['30.123.456', '30-123-456']) assert.equal(servicio.validarAccionPlaza('reservar', {dni: bueno}).dni, undefined, bueno);
  assert.deepEqual(plano(servicio.validarAccionPlaza('reservar', {dni: '30123456', hasta: '01/01/2020'}).hasta), ['«Hasta» no puede ser anterior a hoy.']);
  assert.deepEqual(plano(servicio.validarAccionPlaza('reservar', {dni: '30123456'})), {});
  assert.ok(servicio.validarAccionPlaza('fuera_servicio', {motivo: ' '}).motivo);
  assert.ok(servicio.validarEgreso({}).motivo && servicio.validarEgreso({}).destino);
});

// ---- Egreso ----

async function montarEgreso(rutas, props = {}) {
  const env = await entorno(rutas);
  const listos = [];
  const cancelados = [];
  const Screen = loadScreen('src/screens/PlazasEgresoScreen.js', env.mocks);
  const ui = await render(Screen, {dispositivoId: 7, edificioId: 3, estadia: ESTADIA, onListo: m => listos.push(plano(m)), onCancelar: () => cancelados.push(1), ...props});
  return {...env, ...ui, listos, cancelados};
}
const rutasEgreso = (extra = () => null) => (call) => extra(call) || (call.url.endsWith('/motivos-egreso/')
  ? response(200, MOTIVOS) : response(200, {ok: true, mapa: MAPA}));

test('Egreso: carga el catálogo, confirma antes de mandar y devuelve el mapa', async () => {
  const ui = await montarEgreso(rutasEgreso());
  try {
    assert.ok(ui.labels().includes('Benítez, Ramón'));
    await ui.press('Motivo: Abandono');
    await ui.escribir('Destino', 'Casa de un familiar');
    await ui.press('Pertenencias devueltas: Sí');
    await ui.escribir('Observaciones', 'Sin novedades');
    await ui.pressButton('Registrar egreso');
    assert.equal(ui.calls.filter(c => c.method === 'POST').length, 0, 'antes de confirmar no se manda nada');
    await confirmar(ui.alerts, 'Registrar egreso');
    const post = ui.calls.find(c => c.method === 'POST');
    assert.equal(post.url, '/api/emergencia/estadias/12/egresar/');
    assert.deepEqual(post.body, {motivo_egreso_id: 2, destino: 'Casa de un familiar', pertenencias_devueltas: true, observaciones: 'Sin novedades'});
    assert.deepEqual(ui.listos, [MAPA]);
  } finally { await ui.close(); }
});

test('Egreso: sin motivo ni destino no pide confirmación ni manda', async () => {
  const ui = await montarEgreso(rutasEgreso());
  try {
    await ui.pressButton('Registrar egreso');
    assert.equal(ui.alerts.length, 0);
    assert.equal(ui.calls.filter(c => c.method === 'POST').length, 0);
    assert.ok(ui.labels().includes('Elegí el motivo del egreso.') && ui.labels().includes('Falta el destino.'));
  } finally { await ui.close(); }
});

test('Egreso: sin conexión no se envía y se avisa', async () => {
  const ui = await montarEgreso(rutasEgreso());
  try {
    await ui.press('Motivo: Abandono');
    await ui.escribir('Destino', 'Casa');
    await ui.pressButton('Registrar egreso');
    ui.runtime.setOnline(false);
    await confirmar(ui.alerts, 'Registrar egreso');
    assert.equal(ui.calls.filter(c => c.method === 'POST').length, 0);
    assert.equal(ui.alerts[ui.alerts.length - 1][0], 'Sin conexión');
    assert.equal(ui.listos.length, 0);
  } finally { await ui.close(); }
});

test('Egreso: 409 EGRESO_CON_FORMULARIO, 403 SIN_PERMISO y 404 con su mensaje', async () => {
  const casos = [
    [409, {code: 'EGRESO_CON_FORMULARIO', detail: 'Este egreso se registra desde el backoffice.'}, 'Este egreso se registra desde el backoffice.'],
    [403, {code: 'SIN_PERMISO'}, 'No tenés permiso para esta acción.'],
  ];
  for (const [status, payload, mensaje] of casos) {
    const ui = await montarEgreso(rutasEgreso(call => call.method === 'POST' ? response(status, payload) : null));
    try {
      await ui.press('Motivo: Abandono');
      await ui.escribir('Destino', 'Casa');
      await ui.pressButton('Registrar egreso');
      await confirmar(ui.alerts, 'Registrar egreso');
      assert.ok(ui.labels().includes(mensaje), 'Falta «' + mensaje + '»: ' + ui.labels());
      assert.equal(ui.listos.length, 0);
    } finally { await ui.close(); }
  }
  const ui = await montarEgreso(rutasEgreso(call => call.method === 'POST' ? response(404, {detail: 'No encontrado.'}) : null));
  try {
    await ui.press('Motivo: Abandono');
    await ui.escribir('Destino', 'Casa');
    await ui.pressButton('Registrar egreso');
    await confirmar(ui.alerts, 'Registrar egreso');
    const alerta = ui.alerts[ui.alerts.length - 1];
    assert.equal(alerta[1], 'La estadía ya no está disponible, actualizá.');
    await alerta[2][0].onPress();
    assert.equal(ui.cancelados.length, 1);
  } finally { await ui.close(); }
});

test('Egreso: 400 VALIDACION marca el campo; mientras envía el botón queda deshabilitado (sin doble envío)', async () => {
  let liberar;
  const trabado = new Promise((resolve) => { liberar = resolve; });
  const ui = await montarEgreso(rutasEgreso(call => (call.method === 'POST' ? trabado.then(() => response(400, {code: 'VALIDACION', detail: 'Datos inválidos.', destino: ['Destino no válido.']})) : null)));
  try {
    await ui.press('Motivo: Abandono');
    await ui.escribir('Destino', 'Casa');
    await ui.pressButton('Registrar egreso');
    const alerta = ui.alerts[ui.alerts.length - 1];
    const enviarDos = Promise.all([alerta[2][1].onPress(), alerta[2][1].onPress()]);
    await renderer.act(async () => { await esperar(5); });
    assert.equal(ui.button('Registrar egreso').props.disabled, true);
    liberar();
    await renderer.act(async () => { await enviarDos; await esperar(5); });
    assert.equal(ui.calls.filter(c => c.method === 'POST').length, 1);
    assert.ok(ui.labels().includes('Destino no válido.'));
    assert.equal(ui.listos.length, 0);
  } finally { await ui.close(); }
});

// ---- Egreso con formulario del tipo ----

const FORM_EGRESO = (version = 3, extra = {}) => ({formulario: {version, requiere_archivo: false, ...extra, definicion: {version, canal: null, destinos_siis: [], items: [
  {tipo_item: 'grupo', clave: 'g1', titulo: 'Datos del egreso', items: [
    {tipo_item: 'campo', clave: 'c1', texto: 'Estado de salud al egreso', tipo: 'STRING', obligatorio: true},
    {tipo_item: 'campo', clave: 'c2', texto: 'Cantidad de bolsos', tipo: 'INT', obligatorio: false},
    {tipo_item: 'campo', clave: 'c3', texto: 'Foto del DNI', tipo: 'ARCHIVO', obligatorio: false}]}]}}});
const FORM_FIRMA = (obligatorio = true, extra = {}) => ({formulario: {version: 6, requiere_archivo: false, ...extra, definicion: {version: 6, canal: null, destinos_siis: [], items: [
  {tipo_item: 'grupo', clave: 'g1', titulo: 'Conformidad', items: [
    {tipo_item: 'campo', clave: 'c5', texto: 'Firma de conformidad', tipo: 'FIRMA', obligatorio}]}]}}});
const PNG_B64 = 'iVBORw0KGgo=';
const firmar = async (ui, item) => {
  const nodo = ui.tree.root.findAllByType('CampoFirmaStub')[0];
  assert.ok(nodo, 'No se dibujó el campo de firma');
  await renderer.act(async () => { await nodo.props.onFirmar(item); await esperar(5); });
};
const rutasForm = (form, extra = () => null) => rutasEgreso((call) => (call.url.endsWith('/egreso/formulario/') ? response(200, form) : extra(call)));
const llenarBase = async (ui) => {
  await ui.press('Motivo: Abandono');
  await ui.escribir('Destino', 'Casa');
};

test('Egreso con formulario: se pide al abrir, se dibuja sin archivos y el envío lleva {version, respuestas}', async () => {
  const ui = await montarEgreso(rutasForm(FORM_EGRESO(3)));
  try {
    assert.ok(ui.calls.some(c => c.url === '/api/emergencia/estadias/12/egreso/formulario/' && c.method === 'GET'));
    assert.ok(ui.input('Estado de salud al egreso') && ui.input('Cantidad de bolsos'));
    assert.equal(ui.input('Foto del DNI'), undefined, 'archivos y firmas no se dibujan');
    await llenarBase(ui);
    await ui.escribir('Estado de salud al egreso', 'Estable');
    await ui.escribir('Cantidad de bolsos', '2');
    await ui.pressButton('Registrar egreso');
    await confirmar(ui.alerts, 'Registrar egreso');
    const post = ui.calls.find(c => c.method === 'POST');
    assert.equal(post.url, '/api/emergencia/estadias/12/egresar/');
    assert.deepEqual(post.body, {motivo_egreso_id: 2, destino: 'Casa', pertenencias_devueltas: false, observaciones: '',
      formulario: {version: 3, respuestas: {c1: 'Estable', c2: 2}}});
    assert.deepEqual(ui.listos, [MAPA]);
  } finally { await ui.close(); }
});

test('Egreso con formulario: un obligatorio vacío no pide confirmación ni manda', async () => {
  const ui = await montarEgreso(rutasForm(FORM_EGRESO(3)));
  try {
    await llenarBase(ui);
    await ui.pressButton('Registrar egreso');
    assert.equal(ui.alerts.length, 0);
    assert.equal(ui.calls.filter(c => c.method === 'POST').length, 0);
    assert.ok(ui.labels().includes('Falta completar'));
  } finally { await ui.close(); }
});

test('Egreso sin formulario ({formulario: null}): el cuerpo no lleva la clave formulario', async () => {
  const ui = await montarEgreso(rutasForm({formulario: null}));
  try {
    await llenarBase(ui);
    await ui.pressButton('Registrar egreso');
    await confirmar(ui.alerts, 'Registrar egreso');
    assert.equal('formulario' in ui.calls.find(c => c.method === 'POST').body, false);
  } finally { await ui.close(); }
});

test('Egreso con archivo obligatorio: avisa antes de llenar nada y el botón queda deshabilitado', async () => {
  const ui = await montarEgreso(rutasForm(FORM_EGRESO(3, {requiere_archivo: true})));
  try {
    assert.ok(ui.labels().includes('Este egreso se registra desde el backoffice.'));
    assert.equal(ui.button('Registrar egreso').props.disabled, true);
    await llenarBase(ui);
    await renderer.act(async () => { await ui.button('Registrar egreso').props.onPress(); });
    assert.equal(ui.alerts.length, 0);
    assert.equal(ui.calls.filter(c => c.method === 'POST').length, 0);
  } finally { await ui.close(); }
});

test('Egreso: 409 FORMULARIO_CAMBIO recarga el formulario, conserva lo escrito y reenvía con la versión nueva', async () => {
  let version = 3;
  const ui = await montarEgreso(rutasEgreso((call) => {
    if (call.url.endsWith('/egreso/formulario/')) return response(200, FORM_EGRESO(version));
    if (call.method === 'POST' && call.body.formulario.version === 3) {
      return response(409, {code: 'FORMULARIO_CAMBIO', detail: 'El formulario de egreso cambió. Volvé a cargarlo.'});
    }
    return null;
  }));
  try {
    await llenarBase(ui);
    await ui.escribir('Estado de salud al egreso', 'Estable');
    version = 4;
    await ui.pressButton('Registrar egreso');
    await confirmar(ui.alerts, 'Registrar egreso');
    assert.ok(ui.labels().includes('El formulario de egreso cambió. Volvé a cargarlo.'));
    assert.equal(ui.input('Estado de salud al egreso').props.value, 'Estable', 'conserva lo escrito');
    assert.equal(ui.input('Destino').props.value, 'Casa');
    assert.equal(ui.listos.length, 0);
    await ui.pressButton('Registrar egreso');
    await confirmar(ui.alerts, 'Registrar egreso');
    const envios = ui.calls.filter(c => c.method === 'POST');
    assert.equal(envios.length, 2);
    assert.deepEqual(envios[1].body.formulario, {version: 4, respuestas: {c1: 'Estable'}});
    assert.deepEqual(ui.listos, [MAPA]);
  } finally { await ui.close(); }
});

test('Egreso: 400 con claves marca el error en cada campo del formulario', async () => {
  const ui = await montarEgreso(rutasForm(FORM_EGRESO(3), call => (call.method === 'POST'
    ? response(400, {code: 'VALIDACION', detail: 'Estado de salud al egreso: valor no válido.', claves: {c1: 'Valor no válido.'}}) : null)));
  try {
    await llenarBase(ui);
    await ui.escribir('Estado de salud al egreso', 'x');
    await ui.pressButton('Registrar egreso');
    await confirmar(ui.alerts, 'Registrar egreso');
    assert.ok(ui.labels().includes('Valor no válido.'));
    assert.equal(ui.listos.length, 0);
  } finally { await ui.close(); }
});

test('Egreso: si el formulario no se puede pedir, avisa y deja reintentar sin mostrar el egreso a medias', async () => {
  let falla = true;
  const ui = await montarEgreso(rutasEgreso(call => (call.url.endsWith('/egreso/formulario/')
    ? (falla ? response(403, {code: 'SIN_PERMISO', detail: 'No tenés permiso para registrar egresos en este dispositivo.'}) : response(200, {formulario: null}))
    : null)));
  try {
    assert.ok(ui.labels().includes('No tenés permiso para registrar egresos en este dispositivo.'));
    assert.equal(ui.button('Registrar egreso'), undefined);
    falla = false;
    await ui.pressButton('Reintentar');
    assert.ok(ui.button('Registrar egreso'));
  } finally { await ui.close(); }
});

test('Egreso con FIRMA: se dibuja y el envío lleva {firma: data URL, firmante} (web: la imagen ya es data URL)', async () => {
  const ui = await montarEgreso(rutasForm(FORM_FIRMA()));
  try {
    await llenarBase(ui);
    await firmar(ui, {uri: 'data:image/png;base64,' + PNG_B64, fileName: 'firma-c5.png', firmante: {nombre: ' Ramón Benítez ', dni: '30.123.456'}});
    await ui.pressButton('Registrar egreso');
    await confirmar(ui.alerts, 'Registrar egreso');
    const post = ui.calls.find(c => c.method === 'POST');
    assert.deepEqual(post.body.formulario, {version: 6, respuestas: {c5: {firma: 'data:image/png;base64,' + PNG_B64, firmante: {nombre: 'Ramón Benítez', dni: '30123456'}}}});
    assert.deepEqual(ui.listos, [MAPA]);
  } finally { await ui.close(); }
});

test('Egreso con FIRMA en nativo: el archivo en caché se lee y viaja como data URL PNG', async () => {
  const ui = await montarEgreso(rutasForm(FORM_FIRMA()));
  try {
    await llenarBase(ui);
    await firmar(ui, {uri: 'file:///cache/firma-c5.png', firmante: {nombre: 'Ana Gómez', dni: '27111222'}});
    await ui.pressButton('Registrar egreso');
    await confirmar(ui.alerts, 'Registrar egreso');
    const post = ui.calls.find(c => c.method === 'POST');
    assert.equal(post.body.formulario.respuestas.c5.firma, 'data:image/png;base64,QUJD');
    assert.deepEqual(post.body.formulario.respuestas.c5.firmante, {nombre: 'Ana Gómez', dni: '27111222'});
  } finally { await ui.close(); }
});

test('Egreso con FIRMA obligatoria sin trazo, o sin nombre o DNI: no envía y lo dice en «Falta completar»', async () => {
  const ui = await montarEgreso(rutasForm(FORM_FIRMA()));
  try {
    await llenarBase(ui);
    await ui.pressButton('Registrar egreso');
    assert.equal(ui.alerts.length, 0);
    assert.equal(ui.calls.filter(c => c.method === 'POST').length, 0);
    assert.ok(ui.labels().includes('Falta completar'));
    assert.ok(ui.labels().some(t => t.includes('Firma de conformidad: Falta la firma')), ui.labels().join(' | '));
    await firmar(ui, {uri: 'data:image/png;base64,' + PNG_B64, firmante: {nombre: '', dni: '30123456'}});
    await ui.pressButton('Registrar egreso');
    assert.ok(ui.labels().some(t => t.includes('Falta el nombre y apellido de quien firma')));
    await firmar(ui, {uri: 'data:image/png;base64,' + PNG_B64, firmante: {nombre: 'Ana', dni: '12'}});
    await ui.pressButton('Registrar egreso');
    assert.equal(ui.alerts.length, 0);
    assert.equal(ui.calls.filter(c => c.method === 'POST').length, 0);
  } finally { await ui.close(); }
});

test('Egreso con FIRMA opcional vacía: no viaja la clave; con FIRMA obligatoria y requiere_archivo=false deja egresar', async () => {
  const ui = await montarEgreso(rutasForm(FORM_FIRMA(false)));
  try {
    await llenarBase(ui);
    await ui.pressButton('Registrar egreso');
    await confirmar(ui.alerts, 'Registrar egreso');
    assert.deepEqual(ui.calls.find(c => c.method === 'POST').body.formulario, {version: 6, respuestas: {}});
  } finally { await ui.close(); }
  const bloqueado = await montarEgreso(rutasForm(FORM_FIRMA(true, {requiere_archivo: false})));
  try {
    assert.ok(!bloqueado.labels().includes('Este egreso se registra desde el backoffice.'));
    assert.equal(bloqueado.button('Registrar egreso').props.disabled, false);
  } finally { await bloqueado.close(); }
});

test('Egreso: 400 con claves de la firma se pinta en el campo', async () => {
  const ui = await montarEgreso(rutasForm(FORM_FIRMA(), call => (call.method === 'POST'
    ? response(400, {code: 'VALIDACION', detail: 'Firma inválida.', claves: {c5: 'La firma no es una imagen PNG válida.'}}) : null)));
  try {
    await llenarBase(ui);
    await firmar(ui, {uri: 'data:image/png;base64,' + PNG_B64, firmante: {nombre: 'Ana', dni: '27111222'}});
    await ui.pressButton('Registrar egreso');
    await confirmar(ui.alerts, 'Registrar egreso');
    assert.ok(ui.labels().includes('La firma no es una imagen PNG válida.'));
    assert.equal(ui.listos.length, 0);
  } finally { await ui.close(); }
});

// ---- Cambio de cama ----

const LIBRES = {sectores: [{id: 5, nombre: 'Aula 1', plazas: [{id: 42, codigo: 'A1-06', tipo: 'CAMA'}]},
  {id: 6, nombre: 'Aula 2', plazas: [{id: 44, codigo: 'A2-02', tipo: 'CAMA'}, {id: 45, codigo: 'A2-03', tipo: 'CAMA'}]}]};

async function montarCambio(rutas, props = {}) {
  const env = await entorno(rutas);
  const listos = [];
  const Screen = loadScreen('src/screens/PlazasCambioCamaScreen.js', env.mocks);
  const ui = await render(Screen, {dispositivoId: 7, edificioId: 3, estadia: ESTADIA, onListo: m => listos.push(plano(m)), onCancelar: () => {}, ...props});
  return {...env, ...ui, listos};
}

test('Cambio de cama: agrupa por sector, confirma y manda plaza_id y motivo', async () => {
  const ui = await montarCambio(call => (call.method === 'GET' ? response(200, LIBRES) : response(200, {ok: true, mapa: MAPA})));
  try {
    assert.ok(ui.labels().includes('Aula 1 · 1 libre') && ui.labels().includes('Aula 2 · 2 libres'));
    await ui.press('Cama A2-03');
    await ui.escribir('Motivo del cambio', 'Pedido propio');
    await ui.pressButton('Cambiar de cama');
    await confirmar(ui.alerts, 'Cambiar de cama');
    const post = ui.calls.find(c => c.method === 'POST');
    assert.equal(post.url, '/api/emergencia/estadias/12/cambiar-plaza/');
    assert.deepEqual(post.body, {plaza_id: 45, motivo: 'Pedido propio'});
    assert.deepEqual(ui.listos, [MAPA]);
  } finally { await ui.close(); }
});

test('Cambio de cama: 400 con error en plaza_id recarga las libres y avisa que la cama se ocupó', async () => {
  let lecturas = 0;
  const ui = await montarCambio((call) => {
    if (call.method === 'GET') {
      lecturas += 1;
      return response(200, lecturas === 1 ? LIBRES : {sectores: [{id: 6, nombre: 'Aula 2', plazas: [{id: 44, codigo: 'A2-02', tipo: 'CAMA'}]}]});
    }
    return response(400, {code: 'VALIDACION', detail: 'La plaza está ocupada.', plaza_id: ['La plaza está ocupada.']});
  });
  try {
    await ui.press('Cama A2-03');
    await ui.escribir('Motivo del cambio', 'Pedido propio');
    await ui.pressButton('Cambiar de cama');
    await confirmar(ui.alerts, 'Cambiar de cama');
    assert.equal(lecturas, 2, 'recargó plazas-para-cambio');
    assert.ok(ui.labels().includes('Esa cama se acaba de ocupar, elegí otra.'));
    assert.ok(ui.toasts.some(t => t.message === 'Esa cama se acaba de ocupar, elegí otra.'));
    assert.ok(!ui.labels().includes('A2-03'));
    assert.equal(ui.listos.length, 0);
    // La selección se limpió: sin cama nueva no confirma.
    const antes = ui.alerts.length;
    await ui.pressButton('Cambiar de cama');
    assert.equal(ui.alerts.length, antes);
  } finally { await ui.close(); }
});

test('Cambio de cama: sin conexión no manda', async () => {
  const ui = await montarCambio(call => (call.method === 'GET' ? response(200, LIBRES) : response(200, {ok: true, mapa: MAPA})));
  try {
    await ui.press('Cama A1-06');
    await ui.escribir('Motivo del cambio', 'x');
    await ui.pressButton('Cambiar de cama');
    ui.runtime.setOnline(false);
    await confirmar(ui.alerts, 'Cambiar de cama');
    assert.equal(ui.calls.filter(c => c.method === 'POST').length, 0);
    assert.equal(ui.alerts[ui.alerts.length - 1][0], 'Sin conexión');
  } finally { await ui.close(); }
});

// ---- Hoja de acciones de la cama ----

async function montarHoja(plaza, rutas = () => response(200, {ok: true, mapa: MAPA}), extra = {}) {
  const env = await entorno(rutas);
  const listos = [];
  const Screen = loadScreen('src/screens/PlazaAccionSheet.js', env.mocks);
  const ui = await render(Screen, {dispositivoId: 7, edificioId: 3, plaza, onListo: m => listos.push(plano(m)), onCancelar: () => {}, ...extra});
  return {...env, ...ui, listos};
}
const LIBRE = {id: 41, codigo: 'A2-03', tipo: 'CAMA', estado: 'disponible', persona: null, estadia_id: null, reserva_id: null, desde: null, hasta: null,
  acciones: ['reservar', 'prestar', 'fuera_servicio']};

test('Hoja: muestra solo las acciones de plaza.acciones', async () => {
  const libre = await montarHoja(LIBRE);
  try {
    assert.deepEqual(libre.botones().sort(), ['Cancelar', 'Reservar la cama', 'Sacar de servicio']);
    assert.ok(libre.tree.root.findAllByType('Pressable').some(n => n.props.accessibilityLabel === 'Prestar'));
  } finally { await libre.close(); }
  const reservada = await montarHoja({...LIBRE, estado: 'reservada', reserva_id: 9, acciones: ['liberar']});
  try {
    assert.deepEqual(reservada.botones().sort(), ['Cancelar', 'Liberar']);
  } finally { await reservada.close(); }
  const fuera = await montarHoja({...LIBRE, estado: 'fuera_servicio', acciones: ['volver']});
  try {
    assert.deepEqual(fuera.botones().sort(), ['Cancelar', 'Volver a servicio']);
  } finally { await fuera.close(); }
});

test('Hoja: reservar manda dni sin desde y devuelve el mapa', async () => {
  const ui = await montarHoja(LIBRE);
  try {
    assert.ok(!ui.tree.root.findAllByType('TextInput').some(n => n.props.accessibilityLabel === 'Desde'), 'no hay campo Desde');
    await ui.escribir('DNI de la persona', '30.123.456');
    await ui.escribir('Motivo', 'Familia en camino');
    await ui.pressButton('Reservar la cama');
    assert.equal(ui.calls.length, 0, 'antes de confirmar no se manda nada');
    await confirmar(ui.alerts, 'Reservar la cama');
    const post = ui.calls[0];
    assert.equal(post.url, '/api/emergencia/plazas/41/reservar/');
    assert.deepEqual(post.body, {dni: '30123456', motivo: 'Familia en camino'});
    assert.deepEqual(ui.listos, [MAPA]);
  } finally { await ui.close(); }
});

test('Hoja (#1441): un DNI con letras no manda nada y muestra el mensaje', async () => {
  const ui = await montarHoja(LIBRE);
  try {
    await ui.escribir('DNI de la persona', '3012345A');
    await ui.pressButton('Reservar la cama');
    assert.equal(ui.alerts.length, 0, 'no pide confirmar');
    assert.equal(ui.calls.length, 0, 'con letras no se llama a la API');
    assert.ok(ui.labels().includes('Ingresá un DNI de 7 u 8 números (podés escribirlo con o sin puntos).'));
  } finally { await ui.close(); }
});

test('Hoja: prestar exige Hasta y manda ISO', async () => {
  const ui = await montarHoja(LIBRE);
  try {
    await ui.press('Prestar');
    await ui.escribir('DNI de la persona', '30123456');
    await ui.pressButton('Prestar la cama');
    assert.equal(ui.alerts.length, 0);
    assert.ok(ui.labels().includes('El préstamo necesita fecha «Hasta».'));
    await ui.escribir('Hasta', '31/12/2099');
    await ui.pressButton('Prestar la cama');
    await confirmar(ui.alerts, 'Prestar la cama');
    assert.equal(ui.calls[0].url, '/api/emergencia/plazas/41/prestar/');
    assert.match(ui.calls[0].body.hasta, /^2099-12-31T23:59:00/);
    assert.ok(!('desde' in ui.calls[0].body));
  } finally { await ui.close(); }
});

test('Hoja: sacar de servicio pide motivo obligatorio', async () => {
  const ui = await montarHoja(LIBRE);
  try {
    await ui.pressButton('Sacar de servicio');
    await ui.pressButton('Sacar de servicio');
    assert.equal(ui.alerts.length, 0);
    assert.ok(ui.labels().includes('El motivo es obligatorio para sacar la cama de servicio.'));
    await ui.escribir('Motivo para sacar de servicio', 'Techo roto');
    await ui.pressButton('Sacar de servicio');
    await confirmar(ui.alerts, 'Sacar de servicio');
    assert.equal(ui.calls[0].url, '/api/emergencia/plazas/41/fuera-servicio/');
    assert.deepEqual(ui.calls[0].body, {motivo: 'Techo roto'});
  } finally { await ui.close(); }
});

test('Hoja: liberar y volver a servicio confirman y mandan', async () => {
  const liberar = await montarHoja({...LIBRE, estado: 'reservada', acciones: ['liberar']});
  try {
    await liberar.pressButton('Liberar');
    await confirmar(liberar.alerts, 'Liberar la cama');
    assert.equal(liberar.calls[0].url, '/api/emergencia/plazas/41/liberar/');
    assert.deepEqual(liberar.calls[0].body, {});
    assert.deepEqual(liberar.listos, [MAPA]);
  } finally { await liberar.close(); }
  const volver = await montarHoja({...LIBRE, estado: 'fuera_servicio', acciones: ['volver']});
  try {
    await volver.pressButton('Volver a servicio');
    await confirmar(volver.alerts, 'Volver a servicio');
    assert.equal(volver.calls[0].url, '/api/emergencia/plazas/41/volver-servicio/');
  } finally { await volver.close(); }
});

test('Hoja: persona inexistente marca el DNI; sin red no manda', async () => {
  const ui = await montarHoja(LIBRE, () => response(400, {code: 'PERSONA_NO_ENCONTRADA', detail: 'No hay nadie con ese DNI.'}));
  try {
    await ui.escribir('DNI de la persona', '30123456');
    await ui.pressButton('Reservar la cama');
    await confirmar(ui.alerts, 'Reservar la cama');
    assert.ok(ui.labels().includes('No hay nadie con ese DNI.'));
    assert.equal(ui.listos.length, 0);
    ui.runtime.setOnline(false);
    await ui.pressButton('Reservar la cama');
    await confirmar(ui.alerts, 'Reservar la cama');
    assert.equal(ui.calls.length, 1, 'sin red no sale otro pedido');
    assert.equal(ui.alerts[ui.alerts.length - 1][0], 'Sin conexión');
  } finally { await ui.close(); }
});

test('Hoja: 403 SIN_PERMISO y 404 con su mensaje', async () => {
  const sinPermiso = await montarHoja(LIBRE, () => response(403, {code: 'SIN_PERMISO'}));
  try {
    await sinPermiso.escribir('DNI de la persona', '30123456');
    await sinPermiso.pressButton('Reservar la cama');
    await confirmar(sinPermiso.alerts, 'Reservar la cama');
    assert.ok(sinPermiso.labels().includes('No tenés permiso para esta acción.'));
  } finally { await sinPermiso.close(); }
  const noHay = await montarHoja(LIBRE, () => response(404, {detail: 'No encontrado.'}));
  try {
    await noHay.escribir('DNI de la persona', '30123456');
    await noHay.pressButton('Reservar la cama');
    await confirmar(noHay.alerts, 'Reservar la cama');
    assert.equal(noHay.alerts[noHay.alerts.length - 1][1], 'La cama ya no está disponible, actualizá.');
  } finally { await noHay.close(); }
});

test('Hoja: con bloqueo, «Sacar de servicio» queda deshabilitado con el texto; el motivo se limpia al cambiar de modo y tiene tope 200', async () => {
  const ui = await montarHoja({...LIBRE, bloqueo: 'La plaza está ocupada: egresá primero.'});
  try {
    assert.equal(ui.button('Sacar de servicio').props.disabled, true);
    assert.ok(ui.labels().includes('La plaza está ocupada: egresá primero.'));
    assert.equal(ui.input('Motivo').props.maxLength, 200);
    await ui.escribir('Motivo', 'algo');
    await ui.press('Prestar');
    assert.equal(ui.input('Motivo').props.value, '');
  } finally { await ui.close(); }
  const libre = await montarHoja(LIBRE);
  try {
    assert.equal(libre.button('Sacar de servicio').props.disabled, false);
    await libre.pressButton('Sacar de servicio');
    assert.equal(libre.input('Motivo para sacar de servicio').props.maxLength, 200);
  } finally { await libre.close(); }
});

test('Hoja: onListo recibe solo el mapa (null si la respuesta no lo trae)', async () => {
  const ui = await montarHoja({...LIBRE, estado: 'reservada', acciones: ['liberar']}, () => response(200, {ok: true}));
  try {
    await ui.pressButton('Liberar');
    await confirmar(ui.alerts, 'Liberar la cama');
    assert.deepEqual(ui.listos, [null]);
  } finally { await ui.close(); }
});

test('Egreso: si fallan los motivos se muestra el texto clasificado y se puede reintentar', async () => {
  let intentos = 0;
  const ui = await montarEgreso((call) => {
    if (call.url.endsWith('/motivos-egreso/')) { intentos += 1; return intentos === 1 ? response(503, {}) : response(200, MOTIVOS); }
    return response(200, {ok: true, mapa: MAPA});
  });
  try {
    assert.ok(ui.labels().includes('No se pudo confirmar si la acción llegó. Actualizá el mapa antes de repetirla.'));
    await ui.pressButton('Reintentar');
    assert.ok(ui.labels().includes('Benítez, Ramón'));
  } finally { await ui.close(); }
});

test('Cambio de cama: si falla la recarga tras «plaza ocupada» se muestra el error con las camas viejas', async () => {
  let lecturas = 0;
  const ui = await montarCambio((call) => {
    if (call.method === 'GET') { lecturas += 1; return lecturas === 1 ? response(200, LIBRES) : response(503, {}); }
    return response(400, {code: 'VALIDACION', plaza_id: ['Ocupada.']});
  });
  try {
    await ui.press('Cama A2-03');
    await ui.escribir('Motivo del cambio', 'x');
    await ui.pressButton('Cambiar de cama');
    await confirmar(ui.alerts, 'Cambiar de cama');
    assert.ok(ui.labels().includes('No se pudo confirmar si la acción llegó. Actualizá el mapa antes de repetirla.'));
  } finally { await ui.close(); }
});

test('Cambio de cama: sin cama actual (asignación) el motivo es opcional; con cama actual sigue obligatorio', async () => {
  const {servicio} = await entorno(() => response(200, {}));
  assert.ok(servicio.validarCambioPlaza({plaza_id: 45}).motivo);
  assert.deepEqual(plano(servicio.validarCambioPlaza({plaza_id: 45}, {motivoOpcional: true})), {});
  assert.ok(servicio.validarCambioPlaza({}, {motivoOpcional: true}).plaza_id);
  const sinCama = {...ESTADIA, plaza: null};
  const ui = await montarCambio(call => (call.method === 'GET' ? response(200, LIBRES) : response(200, {ok: true, mapa: MAPA})), {estadia: sinCama});
  try {
    assert.ok(ui.labels().includes('Motivo (opcional)'));
    await ui.press('Cama A2-03');
    await ui.pressButton('Cambiar de cama');
    await confirmar(ui.alerts, 'Cambiar de cama');
    const post = ui.calls.find(c => c.method === 'POST');
    assert.equal(post.body.plaza_id, 45);
    assert.deepEqual(ui.listos, [MAPA]);
  } finally { await ui.close(); }
});

test('Hoja: modoInicial abre en la acción tocada solo si la cama la permite', async () => {
  const prestar = await montarHoja(LIBRE, undefined, {modoInicial: 'prestar'});
  try {
    assert.ok(prestar.labels().includes('Hasta * (DD/MM/AAAA)'), 'abre en Prestar, no en Reservar');
    assert.ok(prestar.tree.root.findAllByType('Pressable').find(n => n.props.accessibilityLabel === 'Prestar').props.accessibilityState.selected);
  } finally { await prestar.close(); }
  const sinPermiso = await montarHoja({...LIBRE, acciones: ['reservar']}, undefined, {modoInicial: 'prestar'});
  try {
    assert.ok(!sinPermiso.labels().includes('Hasta * (DD/MM/AAAA)'), 'prestar no está permitido: queda Reservar');
  } finally { await sinPermiso.close(); }
  const fuera = await montarHoja(LIBRE, undefined, {modoInicial: 'fuera_servicio'});
  try {
    assert.ok(fuera.input('Motivo para sacar de servicio'), 'abre directo en el formulario de sacar de servicio');
  } finally { await fuera.close(); }
});

test('la hoja de una cama bloqueada por su pieza dice «Bloqueada», no «Reservada»', async () => {
  const hoja = await montarHoja({...LIBRE, estado: 'reservada', bloqueada: true, acciones: ['fuera_servicio']});
  const texto = JSON.stringify(hoja.tree.toJSON());
  assert.ok(texto.includes('Bloqueada') && !texto.includes('Reservada'));
});
