// Pantallas del módulo Dispositivos (lista, detalle y completar) con el servicio mockeado.
// Los componentes de ../components/formulario/ se cargan de verdad, como en pantallas-contrato.
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const React = require('react');
const renderer = require('react-test-renderer');
const {transformSync} = require('@babel/core');
const {setup} = require('./helpers/mobile-runtime.cjs');
global.IS_REACT_ACT_ENVIRONMENT = true;

const root = path.join(__dirname, '..');
const native = Object.fromEntries(['View', 'Text', 'ScrollView', 'TouchableOpacity', 'ActivityIndicator', 'Image', 'Pressable',
  'Modal', 'TextInput', 'KeyboardAvoidingView', 'FlatList', 'RefreshControl'].map(name => [name, name]));
Object.assign(native, {Platform: {OS: 'web'}, StyleSheet: {create: value => value, absoluteFillObject: {}}, Linking: {openURL: async () => {}},
  PanResponder: {create: () => ({panHandlers: {}})}});
const theme = {colors: new Proxy({}, {get: () => '#5059BC'})};
const typography = {bold: 'Manrope', medium: 'Manrope', semibold: 'Manrope', regular: 'Manrope'};
const text = node => node.children.map(value => typeof value === 'string' ? value : typeof value === 'number' ? String(value) : text(value)).join('');

function loadPure(relative) {
  const {code} = transformSync(fs.readFileSync(path.join(root, relative), 'utf8'), {
    babelrc: false, configFile: false, plugins: ['@babel/plugin-transform-modules-commonjs']});
  const module = {exports: {}};
  vm.runInNewContext('(function(module,exports){' + code + '\n})', {})(module, module.exports);
  return module.exports;
}

function loadScreen(relative, mocks) {
  const filename = path.join(root, relative);
  const context = vm.createContext({console, setTimeout, clearTimeout, setInterval: () => 0, clearInterval() {}, Date});
  const screensDir = path.dirname(filename);
  const resolve = (dir, name) => {
    const key = name.startsWith('.') ? path.relative(screensDir, path.join(dir, name)).split(path.sep).join('/') : name;
    if (key.startsWith('../components/formulario/')) return load(path.join(screensDir, key + '.js'));
    assert.ok(mocks[key], 'Missing screen mock: ' + key); return mocks[key];
  };
  const load = (file) => {
    const {code} = transformSync(fs.readFileSync(file, 'utf8'), {
      filename: file, babelrc: false, configFile: false,
      plugins: ['@babel/plugin-transform-react-jsx', '@babel/plugin-transform-modules-commonjs']});
    const module = {exports: {}};
    vm.runInContext('(function(require,module,exports){' + code + '\n})', context)(
      name => resolve(path.dirname(file), name), module, module.exports);
    return module.exports;
  };
  return load(filename).default;
}

async function render(Screen, props) {
  let tree;
  await renderer.act(async () => {tree = renderer.create(React.createElement(Screen, props));});
  const labels = () => tree.root.findAllByType('Text').map(text);
  const press = async (label, type = 'Pressable') => {
    const button = tree.root.findAllByType(type).find(node => node.findAllByType('Text').some(child => text(child) === label));
    assert.ok(button, 'Missing button ' + label);
    await renderer.act(async () => {await button.props.onPress();});
  };
  const button = title => tree.root.findAllByType('CustomButton').find(node => node.props.title === title);
  const pressButton = async title => {
    const found = button(title);
    assert.ok(found, 'Missing CustomButton ' + title);
    await renderer.act(async () => {await found.props.onPress();});
  };
  return {tree, labels, press, button, pressButton, close: async () => renderer.act(async () => tree.unmount())};
}

async function baseMocks() {
  const runtime = await setup();
  const toasts = [];
  return {runtime, toasts, mocks: {
    react: React, 'react-native': native, '@expo/vector-icons': {Ionicons: 'Ionicons'},
    '../context/ThemeContext': {useTheme: () => ({theme, typography})},
    '../context/ToastContext': {useToast: () => ({showToast: value => toasts.push(value), showAlert: (...args) => toasts.push(args)})},
    '../context/AuthContext': {useAuth: () => ({user: {id: 7}})},
    '../theme/statusBadges': loadPure('src/theme/statusBadges.js'),
    '../utils/dispositivos': loadPure('src/utils/dispositivos.js'),
    '../utils/dates': runtime.dates,
    '../theme': loadPure('src/theme/tokens.js'),
    '../components/CustomButton': {__esModule: true, default: 'CustomButton'},
  }};
}

const edificio = (nombre, extra = {}) => ({id: 1, codigo: 'ED-' + nombre, nombre, calle: 'Calle', numero: '123', localidad: 'Resistencia', provincia: 'Chaco', ...extra});
const inspeccion = (id, nombre, extra = {}) => ({id, edificio: edificio(nombre), estado: 'ASIGNADA', fecha_vencimiento: '2026-12-01', vencida: false, envio: null, ...extra});

const FORMULARIO = {version: 10, definicion: {version: 10, items: [{tipo: 'grupo', clave: 'g1', titulo: 'Estado del edificio', canal: 'ambos', items: [
  {tipo_item: 'campo', clave: 'cp-techo', texto: 'Estado del techo', tipo: 'SELECTOR', opciones: ['Bueno', 'Malo'], obligatorio: true},
  {tipo_item: 'campo', clave: 'cp-banios', texto: 'Cantidad de baños', tipo: 'INT', opciones: [], obligatorio: true},
  {tipo_item: 'campo', clave: 'cp-dano', texto: 'Detalle del daño', tipo: 'STRING', opciones: [], obligatorio: true,
    condicion: {modo: 'todas', reglas: [{fuente: 'cp-techo', op: 'es', valor: 'Malo'}]}},
]}]}};

// ---- Lista ----

async function mountLista(items) {
  const {mocks} = await baseMocks();
  Object.assign(mocks, {
    '@react-native-community/netinfo': {__esModule: true, default: {fetch: async () => ({isConnected: true, isInternetReachable: true})}},
    '../services/conectividad': {hayRed: async () => true, hayRedEn: () => true, escucharReconexion: () => () => {}},
    '../services/dispositivosService': {getInspecciones: async () => items},
  });
  const Screen = loadScreen('src/screens/DispositivosListaScreen.js', mocks);
  return render(Screen, {onAbrir() {}});
}

test('Lista: separa pendientes (por vencimiento), vencidos y enviados / en cola', async () => {
  const ui = await mountLista([
    inspeccion(1, 'Escuela A', {fecha_vencimiento: '2026-12-01'}),
    inspeccion(2, 'Escuela B', {fecha_vencimiento: '2026-11-01'}),
    inspeccion(3, 'Escuela C', {vencida: true, fecha_vencimiento: '2026-01-01'}),
    inspeccion(4, 'Escuela D', {envio: {op_id: 'x', estado: 'enviado'}}),
    inspeccion(5, 'Escuela E', {envio: {op_id: 'y', estado: 'error', permanente: true, code: 'REASIGNADA'}}),
    inspeccion(6, 'Escuela F', {vencida: true, envio: {op_id: 'z', estado: 'en_cola'}}),
  ]);
  try {
    const labels = ui.labels();
    const at = value => labels.indexOf(value);
    assert.ok(at('Pendientes') >= 0 && at('Vencidos') > at('Pendientes') && at('Enviados / en cola') > at('Vencidos'));
    // Pendientes por vencimiento ascendente: B (nov) antes que A (dic).
    assert.ok(at('Escuela B') > at('Pendientes') && at('Escuela B') < at('Escuela A') && at('Escuela A') < at('Vencidos'));
    assert.ok(at('Escuela C') > at('Vencidos') && at('Escuela C') < at('Enviados / en cola'));
    for (const nombre of ['Escuela D', 'Escuela E', 'Escuela F']) assert.ok(at(nombre) > at('Enviados / en cola'), nombre);
    assert.ok(labels.includes('Enviado') && labels.includes('Enviando') && labels.includes('Con error'));
    assert.ok(labels.includes('Este relevamiento fue reasignado a otra persona. Lo que cargaste quedó guardado en el teléfono, sin enviar.'));
  } finally {await ui.close();}
});

// B5a: al entrar, la lectura local (syncTick) termina antes que la de red y trae el caché vacío.
async function mountListaLenta(respuestas) {
  const {mocks} = await baseMocks();
  const pedidos = [];
  Object.assign(mocks, {
    '@react-native-community/netinfo': {__esModule: true, default: {fetch: async () => ({isConnected: true, isInternetReachable: true})}},
    '../services/conectividad': {hayRed: async () => true, hayRedEn: () => true, escucharReconexion: () => () => {}},
    '../services/dispositivosService': {getInspecciones: (opciones) => { pedidos.push(opciones); return respuestas[pedidos.length - 1](); }},
  });
  const Screen = loadScreen('src/screens/DispositivosListaScreen.js', mocks);
  const ui = await render(Screen, {onAbrir() {}, syncTick: 0});
  const tick = (syncTick) => renderer.act(async () => ui.tree.update(React.createElement(Screen, {onAbrir() {}, syncTick})));
  return {...ui, tick, pedidos};
}
const VACIO = 'No tenés relevamientos asignados.';

test('Lista: mientras la primera carga de red no termina, una lectura local vacía no muestra «sin relevamientos»', async () => {
  let traer;
  const red = new Promise((resolve) => { traer = resolve; });
  const ui = await mountListaLenta([() => red, async () => []]);
  try {
    await ui.tick(1); // la sincronización de fondo terminó y la lectura local volvió vacía
    assert.equal(ui.pedidos.length, 2);
    assert.equal(ui.labels().includes(VACIO), false, 'falso vacío');
    assert.equal(ui.tree.root.findAllByType('ActivityIndicator').length, 1, 'sigue el estado de carga');
    await renderer.act(async () => traer([inspeccion(1, 'Escuela A')]));
    assert.ok(ui.labels().includes('Escuela A'));
    assert.equal(ui.labels().includes(VACIO), false);
    assert.equal(ui.tree.root.findAllByType('ActivityIndicator').length, 0);
  } finally {await ui.close();}
});

test('Lista: si la lectura local trae algo mientras la red carga, se muestra sin esperar', async () => {
  const red = new Promise(() => {});
  const ui = await mountListaLenta([() => red, async () => [inspeccion(1, 'Escuela A')]]);
  try {
    await ui.tick(1);
    assert.ok(ui.labels().includes('Escuela A'));
    assert.equal(ui.tree.root.findAllByType('ActivityIndicator').length, 0);
  } finally {await ui.close();}
});

test('Lista: el vacío sale cuando todas las cargas terminaron y no trajeron nada', async () => {
  const ui = await mountListaLenta([async () => [], async () => []]);
  try {
    assert.ok(ui.labels().includes(VACIO));
    await ui.tick(1);
    assert.ok(ui.labels().includes(VACIO));
    assert.equal(ui.tree.root.findAllByType('ActivityIndicator').length, 0);
  } finally {await ui.close();}
});

test('Lista: si la carga falla, muestra el error y no el vacío ni la carga', async () => {
  const ui = await mountListaLenta([async () => { throw new Error('No se pudo cargar la lista.'); }]);
  try {
    assert.ok(ui.labels().includes('No se pudo cargar la lista.'));
    assert.equal(ui.labels().includes(VACIO), false);
    assert.equal(ui.tree.root.findAllByType('ActivityIndicator').length, 0);
  } finally {await ui.close();}
});

// ---- Detalle ----

async function mountDetalle(detalle, extra = {}) {
  const {mocks} = await baseMocks();
  const calls = {reintentos: 0};
  Object.assign(mocks, {
    '../services/dispositivosService': {
      getInspeccion: async () => detalle,
      reintentarFallidas: async () => { calls.reintentos += 1; return {synced: 0, failed: 0}; },
    },
    ...extra,
  });
  const Screen = loadScreen('src/screens/DispositivoDetalleScreen.js', mocks);
  const ui = await render(Screen, {inspeccionId: detalle.id, onCompletar() {}});
  return {...ui, calls};
}

test('Detalle: un 409 REASIGNADA muestra el texto claro, sin reintentar', async () => {
  const ui = await mountDetalle(inspeccion(1, 'Escuela A', {
    envio: {op_id: 'x', estado: 'error', permanente: true, descartada: true, code: 'REASIGNADA', detail: 'El relevamiento se reasignó a otro agente.'}}));
  try {
    assert.ok(ui.labels().includes('Este relevamiento fue reasignado a otra persona. Lo que cargaste quedó guardado en el teléfono, sin enviar.'));
    assert.equal(ui.button('Reintentar envío'), undefined);
    assert.ok(ui.labels().includes('Escuela A') && ui.labels().some(label => /Calle 123, Resistencia, Chaco/.test(label)));
  } finally {await ui.close();}
});

test('Detalle: un 400 muestra cada clave con la etiqueta del campo y permite completar y descartar, sin reintentar', async () => {
  const ui = await mountDetalle(inspeccion(1, 'Escuela A', {
    formulario: FORMULARIO,
    envio: {op_id: 'x', estado: 'error', permanente: true, descartada: false, code: 'DATOS_INVALIDOS',
      claves: {'cp-techo': 'Elegí una de las opciones del formulario.', 'cp-zzz': 'Campo viejo.'}}}));
  try {
    const labels = ui.labels();
    assert.ok(labels.includes('Estado del techo: Elegí una de las opciones del formulario.'));
    assert.ok(labels.includes('cp-zzz: Campo viejo.'));
    assert.ok(ui.button('Completar relevamiento'));
    // Reenviar lo mismo no arregla un 400: solo se ofrece reabrir y corregir, o descartar.
    assert.equal(ui.button('Reintentar envío'), undefined);
    assert.ok(ui.button('Descartar lo cargado'));
  } finally {await ui.close();}
});

test('Detalle: con envío pendiente no se ofrece completar; con coordenadas hay link al mapa', async () => {
  const pendiente = await mountDetalle(inspeccion(1, 'Escuela A', {envio: {op_id: 'x', estado: 'pendiente'}}));
  try {assert.equal(pendiente.button('Completar relevamiento'), undefined);} finally {await pendiente.close();}
  const libre = await mountDetalle(inspeccion(2, 'Escuela B', {edificio: edificio('Escuela B', {latitud: -27.45, longitud: -58.98})}));
  try {
    assert.ok(libre.button('Completar relevamiento'));
    assert.ok(libre.labels().includes('Ver en el mapa'));
  } finally {await libre.close();}
});

test('Detalle: un envio enviado con avisos los muestra', async () => {
  const ui = await mountDetalle(inspeccion(1, 'Escuela A', {envio: {op_id: 'x', estado: 'enviado', avisos: ['Falta el archivo «Plano».']}}));
  try {
    assert.ok(ui.labels().includes('Avisos del envío'));
    assert.ok(ui.labels().includes('• Falta el archivo «Plano».'));
    assert.ok(ui.tree.root.findAllByProps({accessibilityRole: 'header'}).length >= 2);
  } finally {await ui.close();}
});

test('Detalle: sin avisos no hay tarjeta de avisos', async () => {
  const ui = await mountDetalle(inspeccion(1, 'Escuela A', {envio: {op_id: 'x', estado: 'enviado', avisos: []}}));
  try {assert.equal(ui.labels().includes('Avisos del envío'), false);} finally {await ui.close();}
});

test('Detalle: un 404 al cargar nombra el alcance y ofrece Reintentar', async () => {
  const {mocks} = await baseMocks();
  let pedidos = 0;
  Object.assign(mocks, {'../services/dispositivosService': {
    getInspeccion: async () => { pedidos += 1; throw Object.assign(new Error('Error HTTP 404'), {status: 404, payload: {detail: 'No encontrado.'}}); },
    reintentarFallidas: async () => ({}),
  }});
  const Screen = loadScreen('src/screens/DispositivoDetalleScreen.js', mocks);
  const ui = await render(Screen, {inspeccionId: 9, onCompletar() {}});
  try {
    assert.ok(ui.labels().includes('No tenés acceso a este edificio o dispositivo, o ya no existe. Pedile a la coordinación que revise tu alcance.'));
    await ui.pressButton('Reintentar');
    assert.equal(pedidos, 2);
  } finally {await ui.close();}
});

test('Lista: un 404 del listado dice «tus relevamientos» (no «este edificio») y ofrece Reintentar', async () => {
  const {mocks} = await baseMocks();
  let pedidos = 0;
  Object.assign(mocks, {
    '@react-native-community/netinfo': {__esModule: true, default: {fetch: async () => ({isConnected: true, isInternetReachable: true})}},
    '../services/conectividad': {hayRed: async () => true, hayRedEn: () => true, escucharReconexion: () => () => {}},
    '../services/dispositivosService': {getInspecciones: async () => { pedidos += 1; throw Object.assign(new Error('x'), {status: 404, payload: {detail: 'No encontrado.'}}); }},
  });
  const Screen = loadScreen('src/screens/DispositivosListaScreen.js', mocks);
  const ui = await render(Screen, {onAbrir() {}});
  try {
    assert.ok(ui.labels().some(label => label.startsWith('No pudimos cargar tus relevamientos.')));
    assert.equal(ui.labels().some(label => label.includes('este edificio')), false);
    assert.ok(ui.tree.root.findAllByProps({accessibilityRole: 'header'}).length >= 1);
    await ui.pressButton('Reintentar');
    assert.equal(pedidos, 2);
  } finally {await ui.close();}
});

test('Lista: un 403 HTML del WAF no habla del alcance, muestra el mensaje del error', async () => {
  const {mocks} = await baseMocks();
  Object.assign(mocks, {
    '@react-native-community/netinfo': {__esModule: true, default: {fetch: async () => ({isConnected: true, isInternetReachable: true})}},
    '../services/conectividad': {hayRed: async () => true, hayRedEn: () => true, escucharReconexion: () => () => {}},
    '../services/dispositivosService': {getInspecciones: async () => { throw Object.assign(new Error('El servidor devolvio una pagina HTML inesperada (HTTP 403).'), {status: 403, payload: null, unexpectedHtml: true}); }},
  });
  const Screen = loadScreen('src/screens/DispositivosListaScreen.js', mocks);
  const ui = await render(Screen, {onAbrir() {}});
  try {
    assert.ok(ui.labels().some(label => label.includes('pagina HTML inesperada')));
    assert.equal(ui.labels().some(label => label.includes('alcance')), false);
  } finally {await ui.close();}
});

test('esFueraDeAlcance: 404 si; 403 SIN_MODULO, 403 HTML del WAF (sin payload) y 500 no', () => {
  const u = loadPure('src/utils/dispositivos.js');
  assert.equal(u.esFueraDeAlcance({status: 404}), true);
  assert.equal(u.esFueraDeAlcance({status: 403, payload: {code: 'SIN_MODULO'}}), false);
  assert.equal(u.esFueraDeAlcance({status: 403, payload: null, unexpectedHtml: true}), false);
  assert.equal(u.esFueraDeAlcance({status: 403}), false);
  assert.equal(u.esFueraDeAlcance({status: 403, payload: {}}), false);
  assert.equal(u.esFueraDeAlcance({status: 403, payload: {detail: 'No tiene permiso.'}}), true);
  assert.equal(u.esFueraDeAlcance({status: 404, unexpectedHtml: true, payload: null}), false);
  assert.equal(u.esFueraDeAlcance({status: 403, payload: {codigo: 'CLAVE_PROVISORIA'}}), false);
  assert.equal(u.esFueraDeAlcance({status: 500}), false);
  assert.equal(u.mensajeDeCarga({status: 403, payload: null, message: 'HTML'}, 'base'), 'HTML');
  assert.equal(u.mensajeDeCarga({status: 500, message: 'Boom'}, 'base'), 'Boom');
  assert.equal(u.mensajeDeCarga({}, 'base'), 'base');
});

// ---- Completar ----

async function mountCompletar(detalle, options = {}) {
  const {mocks, toasts, runtime} = await baseMocks();
  const calls = {enviados: [], borrados: 0, guardados: 0, terminados: 0, copiados: []};
  Object.assign(mocks, {
    '../components/FormInput': {__esModule: true, default: native.TextInput, FormInputContainer: native.View},
    '../components/FechaInput': {__esModule: true, default: 'FechaInput'},
    '../services/definicionFormulario': runtime.definition,
    '../services/catalogoGeografico': runtime.load('./catalogoGeografico'),
    '../services/imagePicker': options.imagePicker || {}, '../services/documentPicker': {},
    '../utils/jpeg': {ERROR_NO_CONVERTIBLE: 'JPEG_NO_CONVERTIBLE', aJpeg: options.aJpeg || (async () => { throw new Error('aJpeg no esperado'); })},
    'expo-web-browser': {openBrowserAsync: async () => {}},
    'react-native-svg': {__esModule: true, default: 'Svg', Path: 'Path', Rect: 'Rect'},
    'expo-file-system/legacy': {documentDirectory: 'file:///test/', cacheDirectory: 'file:///cache/'},
    '../utils/teclado': {keyboardDismissModeFor: () => 'on-drag'},
    '../services/dispositivosBorrador': {
      leerBorrador: async () => options.borrador || null,
      guardarBorrador: async (owner, id, datos) => { calls.guardados += 1; calls.borrador = datos; },
      borrarBorrador: async () => { calls.borrados += 1; },
      copiarParaBorrador: async item => { calls.copiados.push(item); return {...item, uri: item.uri.startsWith('data:') ? item.uri : 'file:///borrador/' + item.fileName}; },
      borrarArchivoDelBorrador: async () => {},
    },
    '../services/dispositivosService': {
      getInspeccion: async () => detalle,
      enviarResultado: async (id, datos) => {
        calls.enviados.push([id, datos]);
        if (options.esperarEnvio) await options.esperarEnvio;
        return {success: true, envio: {estado: 'enviado'}};
      },
    },
  });
  const Screen = loadScreen('src/screens/DispositivoCompletarScreen.js', mocks);
  const ui = await render(Screen, {inspeccionId: detalle.id, onTerminar() { calls.terminados += 1; }});
  const escribir = async (label, valor) => {
    const input = ui.tree.root.findAllByType('TextInput').find(node => node.props.accessibilityLabel === label);
    assert.ok(input, 'Missing input ' + label);
    await renderer.act(async () => {input.props.onChangeText(valor);});
  };
  return {...ui, calls, toasts, escribir};
}

test('Completar: no envía sin criticidad ni con obligatorios vacíos, y muestra qué falta', async () => {
  const ui = await mountCompletar(inspeccion(1, 'Escuela A', {formulario: FORMULARIO}));
  try {
    await ui.pressButton('Confirmar y enviar');
    assert.equal(ui.calls.enviados.length, 0);
    const labels = ui.labels();
    assert.ok(labels.includes('Falta completar'));
    assert.ok(labels.some(label => label.startsWith('• Criticidad')));
    assert.ok(labels.includes('• Estado del techo: Este campo es obligatorio.'));
    assert.ok(labels.includes('• Cantidad de baños: Este campo es obligatorio.'));
    // El campo condicionado a «Malo» está oculto y no se exige.
    assert.equal(labels.some(label => label.includes('Detalle del daño')), false);

    await ui.press('Media');
    await ui.pressButton('Confirmar y enviar');
    assert.equal(ui.calls.enviados.length, 0);
    assert.equal(ui.labels().some(label => label.startsWith('• Criticidad')), false);
    assert.ok(ui.labels().includes('• Estado del techo: Este campo es obligatorio.'));
  } finally {await ui.close();}
});

test('Completar: el envío lleva las respuestas del formulario, la versión y borra el borrador', async () => {
  const ui = await mountCompletar(inspeccion(1, 'Escuela A', {formulario: FORMULARIO}));
  try {
    await ui.press('Alta');
    await ui.press('Malo');
    // Con «Malo» aparece y se exige el detalle del daño.
    await ui.pressButton('Confirmar y enviar');
    assert.equal(ui.calls.enviados.length, 0);
    assert.ok(ui.labels().includes('• Detalle del daño: Este campo es obligatorio.'));
    await ui.escribir('Cantidad de baños', '3');
    await ui.escribir('Detalle del daño', 'Filtración');
    await ui.escribir('Observaciones', 'Humedad');
    await ui.pressButton('Confirmar y enviar');
    assert.equal(ui.calls.enviados.length, 1);
    const [id, datos] = ui.calls.enviados[0];
    assert.equal(id, 1);
    assert.equal(datos.criticidad, 'ALTA');
    assert.equal(datos.observaciones, 'Humedad');
    assert.equal(datos.versionCapturada, 10);
    assert.deepEqual(JSON.parse(JSON.stringify(datos.respuestas)), {'cp-techo': 'Malo', 'cp-banios': 3, 'cp-dano': 'Filtración'});
    assert.deepEqual(JSON.parse(JSON.stringify(datos.archivos)), {});
    assert.equal(ui.calls.borrados, 1);
    assert.equal(ui.calls.terminados, 1);
    assert.ok(ui.toasts.some(value => value && value.type === 'success'));
  } finally {await ui.close();}
});

async function completar(ui) {
  await ui.press('Alta');
  await ui.press('Malo');
  await ui.escribir('Cantidad de baños', '3');
  await ui.escribir('Detalle del daño', 'Filtración');
}

test('Completar: si la pantalla se cerró durante el envío, onTerminar no corre (no saca al agente de otro relevamiento)', async () => {
  let liberar;
  const esperarEnvio = new Promise((resolve) => { liberar = resolve; });
  const ui = await mountCompletar(inspeccion(1, 'Escuela A', {formulario: FORMULARIO}), {esperarEnvio});
  await completar(ui);
  // Se dispara sin envolver en act: un act asíncrono abierto diferiría el desmontaje.
  const enVuelo = ui.button('Confirmar y enviar').props.onPress();
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(ui.calls.enviados.length, 1);
  await renderer.act(async () => { ui.tree.unmount(); });
  liberar();
  await enVuelo;
  assert.equal(ui.calls.terminados, 0);
});

test('Completar: con la pantalla montada, onTerminar corre al resolver un envío demorado', async () => {
  let liberar;
  const esperarEnvio = new Promise((resolve) => { liberar = resolve; });
  const ui = await mountCompletar(inspeccion(1, 'Escuela A', {formulario: FORMULARIO}), {esperarEnvio});
  try {
    await completar(ui);
    const enVuelo = ui.button('Confirmar y enviar').props.onPress();
    await new Promise((resolve) => setTimeout(resolve, 20));
    liberar();
    await enVuelo;
    assert.equal(ui.calls.terminados, 1);
  } finally {await ui.close();}
});

test('Completar: lo oculto por condición no se manda aunque se hubiera escrito', async () => {
  const ui = await mountCompletar(inspeccion(1, 'Escuela A', {formulario: FORMULARIO}));
  try {
    await ui.press('Baja');
    await ui.press('Malo');
    await ui.escribir('Detalle del daño', 'Filtración');
    await ui.press('Bueno');
    await ui.escribir('Cantidad de baños', '2');
    await ui.pressButton('Confirmar y enviar');
    const [, datos] = ui.calls.enviados[0];
    assert.deepEqual(JSON.parse(JSON.stringify(datos.respuestas)), {'cp-techo': 'Bueno', 'cp-banios': 2});
  } finally {await ui.close();}
});

test('Completar: sin formulario no hay campos y solo se exige la criticidad', async () => {
  const ui = await mountCompletar(inspeccion(1, 'Escuela A', {formulario: null}));
  try {
    assert.equal(ui.labels().some(label => label.includes('Estado del edificio') || label.includes('Estado del techo')), false);
    assert.deepEqual(ui.tree.root.findAllByType('TextInput').map(node => node.props.accessibilityLabel), ['Observaciones']);
    await ui.pressButton('Confirmar y enviar');
    assert.equal(ui.calls.enviados.length, 0);
    await ui.press('Media');
    await ui.pressButton('Confirmar y enviar');
    assert.equal(ui.calls.enviados.length, 1);
    const [, datos] = ui.calls.enviados[0];
    assert.equal(datos.criticidad, 'MEDIA');
    assert.equal('respuestas' in datos, false);
    assert.equal('versionCapturada' in datos, false);
  } finally {await ui.close();}
});

test('Completar: restaura el borrador guardado', async () => {
  const borrador = {criticidad: 'BAJA', observaciones: 'Sin novedades', valores: {'cp-techo': 'Bueno', 'cp-banios': '4'}, fotos: []};
  const ui = await mountCompletar(inspeccion(1, 'Escuela A', {formulario: FORMULARIO}), {borrador});
  try {
    await ui.pressButton('Confirmar y enviar');
    const [, datos] = ui.calls.enviados[0];
    assert.equal(datos.criticidad, 'BAJA');
    assert.equal(datos.observaciones, 'Sin novedades');
    assert.deepEqual(JSON.parse(JSON.stringify(datos.respuestas)), {'cp-techo': 'Bueno', 'cp-banios': 4});
  } finally {await ui.close();}
});

test('Utilidades: validación de fotos, dirección y mapa', () => {
  const {prepararAsset, direccionDe, mapaUrl} = loadPure('src/utils/dispositivos.js');
  assert.equal(prepararAsset({uri: 'blob:x', fileName: 'a.JPG', size: 100}).mimeType, 'image/jpeg');
  assert.equal(prepararAsset({uri: 'blob:x', mimeType: 'image/png'}).fileName.endsWith('.png'), true);
  assert.throws(() => prepararAsset({uri: 'x', fileName: 'a.heic'}), /JPG, PNG o WEBP/);
  assert.doesNotThrow(() => prepararAsset({uri: 'x', fileName: 'a.heic'}, {tipo: 'adjunto'}));
  assert.throws(() => prepararAsset({uri: 'x', fileName: 'a.pdf'}), /JPG, PNG o WEBP/);
  assert.throws(() => prepararAsset({uri: 'x', fileName: 'a.jpg', size: 6 * 1024 * 1024}), /5 MB/);
  assert.equal(direccionDe(edificio('X', {piso_departamento: '2B', codigo_postal: '3500'})), 'Calle 123 (2B), Resistencia, Chaco, CP 3500');
  assert.equal(mapaUrl({latitud: null, longitud: null}), null);
  assert.match(mapaUrl({latitud: -27.4, longitud: -58.9}), /query=-27\.4%2C-58\.9$/);
});

// B5c: el resumen «Falta completar» sigue el estado actual del formulario, no el del último intento.
test('Completar: al elegir la criticidad desaparece su faltante sin volver a enviar', async () => {
  const ui = await mountCompletar(inspeccion(1, 'Escuela A', {formulario: FORMULARIO}));
  try {
    assert.equal(ui.labels().includes('Falta completar'), false, 'antes de intentar enviar no se muestra');
    await ui.pressButton('Confirmar y enviar');
    assert.ok(ui.labels().some(label => label.startsWith('• Criticidad')));
    await ui.press('Alta');
    assert.equal(ui.labels().some(label => label.startsWith('• Criticidad')), false);
    assert.ok(ui.labels().includes('Falta completar'), 'siguen faltando los obligatorios');
    assert.ok(ui.labels().includes('• Estado del techo: Este campo es obligatorio.'));
    assert.equal(ui.calls.enviados.length, 0);
  } finally {await ui.close();}
});

test('Completar: el panel «Falta completar» se va cuando se completa lo último que faltaba', async () => {
  const ui = await mountCompletar(inspeccion(1, 'Escuela A', {formulario: FORMULARIO}));
  try {
    await ui.pressButton('Confirmar y enviar');
    await ui.press('Media');
    await ui.press('Bueno');
    assert.equal(ui.labels().includes('• Estado del techo: Este campo es obligatorio.'), false);
    assert.ok(ui.labels().includes('Falta completar'), 'falta la cantidad de baños');
    await ui.escribir('Cantidad de baños', '3');
    assert.equal(ui.labels().includes('Falta completar'), false);
    assert.equal(ui.labels().some(label => label.startsWith('•')), false);
  } finally {await ui.close();}
});

test('Completar: un campo que vuelve a quedar vacío vuelve a figurar como faltante', async () => {
  const ui = await mountCompletar(inspeccion(1, 'Escuela A', {formulario: FORMULARIO}));
  try {
    await ui.pressButton('Confirmar y enviar');
    await ui.press('Alta');
    await ui.press('Bueno');
    await ui.escribir('Cantidad de baños', '3');
    assert.equal(ui.labels().includes('Falta completar'), false);
    await ui.escribir('Cantidad de baños', '');
    assert.ok(ui.labels().includes('• Cantidad de baños: Este campo es obligatorio.'));
  } finally {await ui.close();}
});

// ---- FIRMA ----

const FORMULARIO_FIRMA = {version: 11, definicion: {version: 11, items: [{tipo: 'grupo', clave: 'g1', titulo: 'Cierre', canal: 'ambos', items: [
  {tipo_item: 'campo', clave: 'cp-techo', texto: 'Estado del techo', tipo: 'SELECTOR', opciones: ['Bueno', 'Malo'], obligatorio: true},
  {tipo_item: 'campo', clave: 'cp-firma', texto: 'Firma del director', tipo: 'FIRMA', opciones: [], obligatorio: true},
]}]}};
const pngFirma = (extra = {}) => ({uri: 'data:image/png;base64,iVBORw0KGgo=', fileName: 'firma-cp-firma.png', mimeType: 'image/png',
  size: 8, source: 'firma', firmante: {nombre: 'Ana Pérez', dni: '30123456'}, ...extra});
const campoFirma = (ui) => ui.tree.root.findAll(node => node.props && node.props.onFirmar && node.props.field
  && node.props.field.clave === 'cp-firma' && node.props.onQuitar)[0];

test('FIRMA: obligatoria sin firmar figura en «Falta completar» y no se envía', async () => {
  const ui = await mountCompletar(inspeccion(1, 'Escuela A', {formulario: FORMULARIO_FIRMA}));
  try {
    assert.ok(ui.labels().includes('Tocar para firmar'), 'no se dibuja como caja de texto');
    assert.equal(ui.tree.root.findAllByType('TextInput').some(n => n.props.accessibilityLabel === 'Firma del director'), false);
    await ui.press('Alta');
    await ui.press('Bueno');
    await ui.pressButton('Confirmar y enviar');
    assert.equal(ui.calls.enviados.length, 0);
    assert.ok(ui.labels().includes('• Firma del director: Falta la firma con el nombre y el DNI de quien firma.'), ui.labels().join('|'));
  } finally {await ui.close();}
});

test('FIRMA: el pad pide nombre y DNI válidos antes de confirmar', async () => {
  const ui = await mountCompletar(inspeccion(1, 'Escuela A', {formulario: FORMULARIO_FIRMA}));
  try {
    await ui.press('Tocar para firmar', 'TouchableOpacity');
    assert.ok(ui.labels().includes('Limpiar'));
    assert.ok(ui.labels().includes('Nombre y apellido *'));
    await ui.press('Confirmar firma', 'TouchableOpacity');
    assert.ok(ui.labels().includes('Firmá en el recuadro.'));
    const dni = ui.tree.root.findAllByType('TextInput').find(n => n.props.accessibilityLabel === 'DNI de quien firma');
    await renderer.act(async () => {dni.props.onChangeText('30.123.456x9');});
    assert.equal(dni.props.value, '30.123.456x9', '#1441: con una letra el campo muestra lo escrito (no se la borra)');
    await renderer.act(async () => {dni.props.onChangeText('30.123.456');});
    assert.equal(dni.props.value, '30123456', 'sin letras, solo dígitos y hasta 8');
    await ui.press('Cancelar', 'TouchableOpacity');
    assert.equal(ui.labels().includes('Limpiar'), false);
  } finally {await ui.close();}
});

test('FIRMA: la firma se guarda como archivo y el envío lleva respuestas {nombre, dni} y el PNG en archivos', async () => {
  const ui = await mountCompletar(inspeccion(1, 'Escuela A', {formulario: FORMULARIO_FIRMA}));
  try {
    await ui.press('Media');
    await ui.press('Bueno');
    await renderer.act(async () => {await campoFirma(ui).props.onFirmar(pngFirma());});
    assert.equal(ui.calls.copiados.length, 1, 'pasa por copiarParaBorrador como un archivo elegido');
    assert.ok(ui.labels().includes('Firmó: Ana Pérez · DNI 30123456'));
    assert.ok(ui.tree.root.findAllByType('Image').some(n => n.props.source.uri.startsWith('data:image/png')));
    await ui.pressButton('Confirmar y enviar');
    assert.equal(ui.calls.enviados.length, 1);
    const [, datos] = JSON.parse(JSON.stringify(ui.calls.enviados[0]));
    assert.deepEqual(datos.respuestas, {'cp-techo': 'Bueno', 'cp-firma': {nombre: 'Ana Pérez', dni: '30123456'}});
    assert.equal(datos.archivos['cp-firma'].fileName, 'firma-cp-firma.png');
    assert.equal(datos.archivos['cp-firma'].mimeType, 'image/png');
    assert.equal(datos.archivos['cp-firma'].uri, 'data:image/png;base64,iVBORw0KGgo=');
  } finally {await ui.close();}
});

test('FIRMA: una firma opcional a medias es un faltante', async () => {
  const formulario = JSON.parse(JSON.stringify(FORMULARIO_FIRMA));
  formulario.definicion.items[0].items[1].obligatorio = false;
  const borrador = {criticidad: 'BAJA', observaciones: '', fotos: [],
    valores: {'cp-techo': 'Bueno', 'cp-firma': pngFirma({firmante: {nombre: 'Ana', dni: '123'}})}};
  const ui = await mountCompletar(inspeccion(1, 'Escuela A', {formulario}), {borrador});
  try {
    await ui.pressButton('Confirmar y enviar');
    assert.equal(ui.calls.enviados.length, 0);
    assert.ok(ui.labels().includes('• Firma del director: Ingresá un DNI de 7 u 8 números (podés escribirlo con o sin puntos).'), ui.labels().join('|'));
  } finally {await ui.close();}
});

test('FIRMA: en la PWA la firma (data: URI) queda en el borrador; un archivo blob: no', async () => {
  const formulario = JSON.parse(JSON.stringify(FORMULARIO_FIRMA));
  formulario.definicion.items[0].items.push({tipo_item: 'campo', clave: 'cp-plano', texto: 'Plano', tipo: 'ARCHIVO', opciones: []});
  const borrador = {criticidad: 'BAJA', observaciones: '', fotos: [],
    valores: {'cp-plano': {uri: 'blob:http://x/1', fileName: 'plano.pdf', mimeType: 'application/pdf'}}};
  const ui = await mountCompletar(inspeccion(1, 'Escuela A', {formulario}), {borrador});
  await renderer.act(async () => {await campoFirma(ui).props.onFirmar(pngFirma());});
  await ui.close();
  const guardado = JSON.parse(JSON.stringify(ui.calls.borrador));
  assert.equal(guardado.valores['cp-firma'].uri, 'data:image/png;base64,iVBORw0KGgo=');
  assert.deepEqual(guardado.valores['cp-firma'].firmante, {nombre: 'Ana Pérez', dni: '30123456'});
  assert.equal(Object.hasOwn(guardado.valores, 'cp-plano'), false);
  assert.equal(guardado.sinArchivos, true);
});

test('claveAviso: el texto solo; con repetidos suma el orden y no hay claves duplicadas', () => {
  const u = loadPure('src/utils/dispositivos.js');
  const avisos = ['a', 'b', 'a', 'a'];
  const claves = avisos.map((_, i) => u.claveAviso(avisos, i));
  assert.deepEqual(claves, ['a', 'b', 'a#1', 'a#2']);
  assert.equal(new Set(claves).size, claves.length);
});

// Grupo repetible (issue 1499 del back): agregar y quitar filas, lo que falta con su fila y el envío
// con la forma del back.
const FORMULARIO_LOOP = {version: 12, definicion: {version: 12, items: [{tipo: 'grupo', clave: 'g-amb', titulo: 'Ambientes',
  canal: 'ambos', repetible: {etiqueta_fila: 'Ambiente', texto_boton: 'Agregar ambiente', maximo: 50}, items: [
    {tipo_item: 'campo', clave: 'cp-amb', texto: 'Nombre del ambiente', tipo: 'STRING', obligatorio: true, canal: 'ambos'},
    {tipo_item: 'campo', clave: 'cp-m2', texto: 'Metros', tipo: 'INT', canal: 'ambos'},
  ]}]}};

test('Completar: un grupo repetible agrega y quita filas, exige por fila y manda las filas', async () => {
  const ui = await mountCompletar(inspeccion(1, 'Escuela A', {formulario: FORMULARIO_LOOP}));
  try {
    assert.ok(ui.labels().includes('Todavía no hay filas cargadas.'));
    await ui.pressButton('Agregar ambiente');
    await ui.pressButton('Agregar ambiente');
    assert.ok(ui.labels().includes('Ambiente 1'));
    assert.ok(ui.labels().includes('Ambiente 2'));
    await ui.press('Baja');
    await ui.pressButton('Confirmar y enviar');
    assert.equal(ui.calls.enviados.length, 0);
    assert.ok(ui.labels().includes('• Nombre del ambiente (Ambiente 2): Este campo es obligatorio.'));

    await ui.escribir('Nombre del ambiente (Ambiente 1)', 'Cocina');
    await ui.escribir('Metros (Ambiente 1)', '12');
    // Quitar la segunda fila se lleva su faltante.
    const quitar = ui.tree.root.findAllByType('CustomButton').filter(node => node.props.title === 'Quitar');
    assert.equal(quitar.length, 2);
    await renderer.act(async () => {quitar[1].props.onPress();});
    assert.equal(ui.labels().includes('Ambiente 2'), false);

    await ui.pressButton('Confirmar y enviar');
    assert.equal(ui.calls.enviados.length, 1);
    const [, datos] = ui.calls.enviados[0];
    const [fila] = JSON.parse(JSON.stringify(datos.respuestas['g-amb']));
    assert.match(fila._fila, /^[0-9a-f-]{36}$/);
    assert.deepEqual({...fila, _fila: 'x'}, {_fila: 'x', 'cp-amb': 'Cocina', 'cp-m2': 12});
  } finally {await ui.close();}
});

// Fotos HEIC (iPhone): el backoffice no las puede mostrar, así que se convierten al elegirlas.
const formularioConFoto = () => {
  const formulario = JSON.parse(JSON.stringify(FORMULARIO_LOOP));
  formulario.definicion.items[0].items.push({tipo_item: 'campo', clave: 'cp-foto', texto: 'Foto del ambiente', tipo: 'ARCHIVO', opciones: [], canal: 'ambos'});
  return formulario;
};
const galeriaCon = (asset) => ({launchImageLibraryAsync: async () => ({canceled: false, assets: [asset]})});
const elegirFotoDelAmbiente = async (ui) => {
  await ui.pressButton('Agregar ambiente');
  const campo = ui.tree.root.findAll(node => node.props && node.props.onAbrirArchivo && node.props.field && node.props.field.etiqueta
    && node.props.field.etiqueta.includes('Foto del ambiente'))[0];
  assert.ok(campo, 'Falta el campo de la foto');
  await renderer.act(async () => {campo.props.onAbrirArchivo(campo.props.field);});
  const [, , opciones] = ui.toasts.at(-1);
  await renderer.act(async () => {await opciones.find(opcion => opcion.text === 'Galería').onPress();});
};
const HEIC = {uri: 'blob:x/1', fileName: 'IMG_1.HEIC', mimeType: 'image/heic', size: 900};

test('Completar: una foto HEIC de un ambiente se guarda convertida a JPG', async () => {
  const pedidas = [];
  const aJpeg = async (asset) => { pedidas.push(asset.fileName); return {...asset, uri: 'blob:x/2', fileName: 'IMG_1.jpg', name: 'IMG_1.jpg', mimeType: 'image/jpeg', fileSize: 500, size: 500}; };
  const ui = await mountCompletar(inspeccion(1, 'Escuela A', {formulario: formularioConFoto()}), {imagePicker: galeriaCon(HEIC), aJpeg});
  try {
    await elegirFotoDelAmbiente(ui);
    assert.deepEqual(pedidas, ['IMG_1.HEIC']);
    assert.equal(ui.calls.copiados.length, 1);
    assert.equal(ui.calls.copiados[0].fileName, 'IMG_1.jpg');
    assert.equal(ui.calls.copiados[0].mimeType, 'image/jpeg');
  } finally {await ui.close();}
});

test('Completar: si la foto HEIC no se puede convertir, avisa y no la guarda, en un ambiente y en Fotos', async () => {
  const aJpeg = async () => { throw Object.assign(new Error('x'), {code: 'JPEG_NO_CONVERTIBLE'}); };
  const ui = await mountCompletar(inspeccion(1, 'Escuela A', {formulario: formularioConFoto()}), {imagePicker: galeriaCon(HEIC), aJpeg});
  try {
    await elegirFotoDelAmbiente(ui);
    assert.match(ui.toasts.at(-1).message, /No se pudo convertir la foto de iPhone/);
    ui.toasts.length = 0;
    await ui.pressButton('Galería');
    assert.match(ui.toasts.at(-1).message, /No se pudo convertir la foto de iPhone/);
    assert.equal(ui.calls.copiados.length, 0);
  } finally {await ui.close();}
});

test('Completar: una foto JPG de un ambiente no pasa por la conversión', async () => {
  const jpg = {uri: 'blob:x/3', fileName: 'cocina.jpg', mimeType: 'image/jpeg', size: 900};
  const ui = await mountCompletar(inspeccion(1, 'Escuela A', {formulario: formularioConFoto()}), {imagePicker: galeriaCon(jpg)});
  try {
    await elegirFotoDelAmbiente(ui);
    assert.equal(ui.calls.copiados[0].fileName, 'cocina.jpg');
  } finally {await ui.close();}
});

test('esAssetHeic: por tipo o por nombre, en foto y en documento', () => {
  const {esAssetHeic} = loadPure('src/utils/dispositivos.js');
  assert.equal(esAssetHeic({fileName: 'IMG_1.HEIC'}), true);
  assert.equal(esAssetHeic({name: 'a.heif'}), true);
  assert.equal(esAssetHeic({name: 'a.jpg', mimeType: 'image/heic'}), true);
  assert.equal(esAssetHeic({uri: 'file:///x/a.heic?1'}), true);
  assert.equal(esAssetHeic({name: 'plano.pdf', mimeType: 'application/pdf'}), false);
  assert.equal(esAssetHeic({fileName: 'a.jpg', mimeType: 'image/jpeg'}), false);
  assert.equal(esAssetHeic(), false);
});
