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

const field = (clave, texto, extra = {}) => ({tipo_item: 'campo', clave, texto, tipo: 'STRING', origen: 'pregunta', ...extra});
const group = (clave, titulo, items, extra = {}) => ({tipo: 'grupo', clave, titulo, items, ...extra});

async function mount(items, options = {}) {
  const runtime = options.runtime || await setup();
  const atrasRef = {current: null};
  let cerrado = 0;
  let definition = {items, version: options.version || 3, acepta_respuestas: true, ...(options.catalogos ? {catalogos: options.catalogos} : {})};
  let submitted;
  const alerts = [];
  const detail = () => ({id: 1, estado: 'EN_CURSO', source: 'asignado', backend: 'django_becas',
    nombre: 'QA', fecha_asignada: '2020-01-01T00:00:00-03:00', fecha_hasta: '2099-12-31T23:59:59-03:00',
    definicion_formulario: definition, campos_definicion: runtime.definition.camposDelDiseno(definition)});
  const service = {
    getRelevamientoDetail: async () => ({success: true, detail: detail()}),
    getBecasFormularios: async () => ({records: []}), getFailedOperations: async () => options.failedOperation ? [options.failedOperation] : [], dniYaRelevado: async () => false,
    correctFailedFormulario: async (id, payload) => {assert.equal(id, options.failedOperation.local_id); submitted = payload; return {success: true, syncResult: {synced: 1}};},
    saveBecasFormulario: async payload => {submitted = payload; return {success: true, syncResult: {synced: 1}};},
  };
  const native = Object.fromEntries(['View','Text','ScrollView','TouchableOpacity','ActivityIndicator','Image','Pressable',
    'Modal','TextInput','KeyboardAvoidingView','FlatList'].map(name => [name, name]));
  // FlatList renderiza sus filas (el host de string no llama a renderItem).
  native.FlatList = ({data, renderItem}) => React.createElement('FlatList', {data}, (data || []).map((item, index) => React.createElement(React.Fragment, {key: index}, renderItem({item, index}))));
  Object.assign(native, {Platform: {OS: 'web'}, StyleSheet: {create: value => value, absoluteFillObject: {}}, Alert: {alert() {}}});
  const theme = {colors: new Proxy({}, {get: () => '#5059BC'})};
  const mocks = {
    react: React, 'react-native': native,
    '../components/FormInput': {__esModule:true, default:native.TextInput, FormInputContainer:native.View},
    '../services/definicionFormulario': runtime.definition,
    '../services/catalogoGeografico': runtime.load('./catalogoGeografico'),
    '../services/identityLookup': {...runtime.identity, consultarIdentidad: async () => {if (options.identityError) throw options.identityError; return {origen: 'padron', success: true,
      data: {dni: '30123456', sexo: 'F', nombre: 'Ana', apellido: 'Prueba', fecha_nacimiento: '1991-03-14'}};}},
    '../services/relevamientoService': {__esModule: true, default: service, validateFormularioAttachment: async () => {}},
    '../services/becasApi': {becasRequest: async () => ({})},
    '../services/becasBorrador': runtime.load('./becasBorrador'),
    '../theme/statusBadges': {relevamientoBadge: state => ({label: state}), casoBadge: state => ({label: state})},
    '../context/ThemeContext': {useTheme: () => ({theme, typography: {bold: 'Manrope', medium: 'Manrope', semibold: 'Manrope', regular: 'Manrope'}})},
    '../context/ToastContext': {useToast: () => ({showToast: value => alerts.push(value), showAlert: (...args) => alerts.push(args)})},
    '../hooks/useAssignmentClock': {__esModule: true, default: () => new Date()},
    '../utils/dates': runtime.dates,
    '../utils/teclado': {keyboardDismissModeFor: () => 'on-drag'},
    '../utils/dni': runtime.load('../utils/dni'),
    '@expo/vector-icons': {Ionicons: 'Ionicons'},
    '@react-native-community/netinfo': {__esModule: true, default: {fetch: async () => ({isConnected: true, isInternetReachable: true})}},
    '../services/conectividad': {hayRed: async () => true, hayRedEn: () => true, escucharReconexion: () => () => {}},
    '@react-native-community/datetimepicker': {__esModule: true, default: 'DateTimePicker', DateTimePickerAndroid: {open() {}}},
    '../hooks/useCameraPermissions': {__esModule:true, default: () => [{granted: true}, async () => ({granted: true})]},
    'expo-media-library': {}, '../services/imagePicker': {}, 'expo-constants': {},
    '@react-native-async-storage/async-storage': {__esModule: true, default: {getItem: async () => null}},
    '../services/reloj': {ahoraCorregido: () => new Date()}, '../services/documentPicker': {}, '../services/ubicacion': {posicionActual: async () => { throw new Error('sin GPS en tests'); }},
    'expo-location': {getForegroundPermissionsAsync: async () => ({status: 'denied'}), requestForegroundPermissionsAsync: async () => ({status: 'denied'})},
    'react-native-safe-area-context': {useSafeAreaInsets: () => ({top: 0, bottom: 0})},
    'react-native-svg': {__esModule: true, default: 'Svg', Path: 'Path'},
    'expo-file-system/legacy': {documentDirectory: 'file:///test/'}, 'expo-sharing': {}, 'expo-web-browser': {},
  };
  for (const name of ['Banner','CameraModal','CustomButton','AuthVisualBackground','WebDateInput']) mocks['../components/' + name] = {__esModule: true, default: name};
  const root = path.join(__dirname, '..');
  const tokenExports = {};
  const tokenCode = transformSync(fs.readFileSync(path.join(root, 'src/theme/tokens.js'), 'utf8'), {
    babelrc: false, configFile: false, plugins: ['@babel/plugin-transform-modules-commonjs'],
  }).code;
  vm.runInNewContext(tokenCode, {exports: tokenExports});
  mocks['../theme'] = tokenExports;
  const filename = path.join(root, 'src/screens/RelevamientoDetailScreen.js');
  const {code} = transformSync(fs.readFileSync(filename, 'utf8'), {
    filename, babelrc: false, configFile: false,
    plugins: ['@babel/plugin-transform-react-jsx', '@babel/plugin-transform-modules-commonjs'],
  });
  const module = {exports: {}};
  const context = vm.createContext({console, setTimeout, clearTimeout, setInterval: () => 0, clearInterval() {},
    requestAnimationFrame: () => 0, cancelAnimationFrame() {}});
  // Los componentes del formulario se cargan de verdad: son parte del render que se prueba.
  const screensDir = path.dirname(filename);
  const resolve = (dir, name) => {
    const key = name.startsWith('.') ? path.relative(screensDir, path.join(dir, name)).split(path.sep).join('/') : name;
    if (key.startsWith('../components/formulario/')) return load(path.join(screensDir, key + '.js'));
    if (key === '../components/BecasSinDocumento' && !mocks[key]) return {__esModule: true, default: ({children}) => children};
    if (key === '../utils/becasSinDocumento' && !mocks[key]) return {identificacionSinDocumento: () => ({}), personaSinDocumento: () => ({})};
    assert.ok(mocks[key], 'Missing screen mock: ' + key); return mocks[key];
  };
  const load = (file) => {
    const source = transformSync(fs.readFileSync(file, 'utf8'), {
      filename: file, babelrc: false, configFile: false,
      plugins: ['@babel/plugin-transform-react-jsx', '@babel/plugin-transform-modules-commonjs'],
    }).code;
    const loaded = {exports: {}};
    vm.runInContext('(function(require,module,exports){' + source + '\n})', context)(
      name => resolve(path.dirname(file), name), loaded, loaded.exports);
    return loaded.exports;
  };
  vm.runInContext('(function(require,module,exports){' + code + '\n})', context)(
    name => resolve(screensDir, name), module, module.exports);
  let tree;
  await renderer.act(async () => {tree = renderer.create(React.createElement(module.exports.default, {relevamientoId: 1, atrasRef, onClose() {cerrado += 1;}}));});
  const text = node => node.children.map(value => typeof value === 'string' ? value : typeof value === 'number' ? String(value) : text(value)).join('');
  const labels = () => tree.root.findAllByType('Text').map(text);
  const press = async (label, type = 'TouchableOpacity') => {
    const button = tree.root.findAllByType(type).find(node => node.findAllByType('Text').some(child => text(child) === label));
    assert.ok(button, 'Missing button ' + label);
    await renderer.act(async () => {await button.props.onPress();});
  };
  const identify = async () => {
    const dni = tree.root.findAllByType('TextInput').find(node => ['numeric', 'number-pad'].includes(node.props.keyboardType));
    assert.ok(dni);
    await renderer.act(async () => {dni.props.onChangeText('30123456');});
    await press('F', 'Pressable');
    await press('SIGUIENTE');
  };
  return {tree, labels, press, identify, alerts, runtime, atras: () => renderer.act(async () => {atrasRef.current();}), cerrado: () => cerrado,
    submitted: () => submitted,
    replaceDefinition: next => {definition = next;}, close: async () => renderer.act(async () => tree.unmount())};
}

test('screen refreshes the design for a new case and renders reordered groups and questions', async () => {
  const first = group('g-first', 'Grupo primero', [field('pg-1', 'Pregunta primera', {orden: 99}), field('rn-2', 'Pregunta segunda', {orden: 0})]);
  const second = group('g-second', 'Grupo segundo', [field('cp-extra', 'Campo propio')]);
  const ui = await mount([first, second]);
  try {
    ui.replaceDefinition({version: 4, acepta_respuestas: true, items: [second, {...first, items: [...first.items].reverse()}]});
    await ui.press('AGREGAR PERSONA');
    const labels = ui.labels();
    assert.ok(labels.indexOf('Grupo segundo') < labels.indexOf('Grupo primero'));
    await ui.identify();
    assert.ok(ui.labels().includes('Campo propio'));
    await ui.press('SIGUIENTE');
    const fields = ui.labels();
    assert.ok(fields.indexOf('Pregunta segunda') < fields.indexOf('Pregunta primera'));
    assert.equal(fields.includes('Preguntas globales'), false);
  } finally {await ui.close();}
});

test('screen evaluates live conditions and sends only visible answers on confirmation', async () => {
  const ui = await mount([group('g-data', 'Datos', [field('pg-1', 'Nivel', {tipo: 'SELECTOR', opciones: ['Sí','No']}),
    field('cp-hidden', 'Detalle condicional', {obligatorio: true, condicion: {reglas: [{fuente: 'pg-1', op: 'es', valor: 'Sí'}]}})])]);
  try {
    await ui.press('AGREGAR PERSONA'); await ui.identify();
    assert.equal(ui.labels().includes('Detalle condicional *'), false);
    await ui.press('Sí', 'Pressable');
    assert.equal(ui.labels().includes('Detalle condicional *'), true);
    await ui.press('SIGUIENTE');
    assert.ok(ui.alerts.some(args => args[0] === 'Revisá los datos'));
    await ui.press('No', 'Pressable');
    assert.equal(ui.labels().includes('Detalle condicional *'), false);
    await ui.press('SIGUIENTE'); await ui.press('CONFIRMAR CASO');
    assert.ok(ui.submitted());
    assert.equal(ui.submitted().respuestas['pg-1'], 'No');
    assert.equal(Object.hasOwn(ui.submitted().respuestas, 'cp-hidden'), false);
    assert.equal(ui.submitted().version_capturada, 3);
  } finally {await ui.close();}
});


test('verified identity is read-only while linked contact remains editable', async () => {
  const ui = await mount([group('g-datos', 'Datos personales', [
    field('pg-1', 'Nombre acreditado', {origen: 'legajo', vinculo: 'nombre'}),
    field('pg-2', 'Correo de contacto', {origen: 'legajo', vinculo: 'email'})])]);
  try {
    await ui.press('AGREGAR PERSONA'); await ui.identify();
    assert.ok(ui.labels().includes('Ana'));
    const inputs = ui.tree.root.findAllByType('TextInput');
    assert.equal(inputs.some(node => node.props.value === 'Ana'), false);
    const contact = inputs.find(node => node.props.accessibilityLabel === 'Correo de contacto');
    assert.ok(contact);
    await renderer.act(async () => contact.props.onChangeText('qa@example.com'));
    await ui.press('SIGUIENTE'); await ui.press('CONFIRMAR CASO');
    assert.equal(ui.submitted().respuestas['pg-1'], 'Ana');
    assert.equal(ui.submitted().respuestas['pg-2'], 'qa@example.com');
  } finally {await ui.close();}
});

test('deceased identity still blocks constructor navigation and submission', async () => {
  const error = Object.assign(new Error('Fallecido'), {status: 404, payload: {fallecido: true}});
  const ui = await mount([group('g-datos', 'Datos', [field('pg-1', 'Pregunta')])], {identityError: error});
  try {
    await ui.press('AGREGAR PERSONA'); await ui.identify();
    assert.ok(ui.labels().includes('La persona figura como fallecida en la Base de Personas'));
    const groupButton = ui.tree.root.findAllByType('TouchableOpacity').find(node =>
      node.findAllByType('Text').some(child => child.children.includes('Datos')));
    assert.equal(groupButton.props.disabled, true);
    assert.equal(ui.submitted(), undefined);
  } finally {await ui.close();}
});


test('integer fields explain the type, show inline errors and block continuing until corrected', async () => {
  const ui = await mount([group('g-numeros', 'Datos', [field('cp-num', 'Cantidad', {tipo: 'INT'})])]);
  try {
    await ui.press('AGREGAR PERSONA'); await ui.identify();
    const input = () => ui.tree.root.findAllByType('TextInput').find(n => n.props.placeholder === 'Ej.: 12');
    assert.ok(input());
    assert.equal(input().props.inputMode, 'numeric');
    assert.ok(ui.labels().includes('Número entero, sin letras ni decimales.'));
    await renderer.act(async () => input().props.onChangeText('12abc'));
    assert.equal(input().props['aria-invalid'], true);
    assert.ok(ui.labels().includes('Ingresá un número entero, sin letras ni decimales.'));
    await ui.press('SIGUIENTE');
    assert.ok(ui.alerts.some(args => args[0] === 'Revisá los datos' && args[1].includes('Cantidad: Ingresá un número entero')));
    await renderer.act(async () => input().props.onChangeText('0'));
    assert.equal(input().props['aria-invalid'], false);
    await ui.press('SIGUIENTE'); await ui.press('CONFIRMAR CASO');
    assert.equal(ui.submitted().respuestas['cp-num'], '0');
  } finally { await ui.close(); }
});


test('correction opens rejected email step and preserves captured identity and other answers', async () => {
  const items = [group('g-persona', 'Persona', [
    field('cp-nombre', 'Nombre', {origen: 'legajo', vinculo: 'nombre'}),
    field('cp-apellido', 'Apellido', {origen: 'legajo', vinculo: 'apellido'}),
  ]), group('g-contacto', 'Contacto', [
    field('cp-email', 'Correo', {origen: 'legajo', vinculo: 'email'}),
    field('cp-otro', 'Otra respuesta'),
  ])];
  const operation = {local_id: 'original-local-id', last_error_code: 'ALTA_INVALIDA',
    last_error: 'email_contacto: Introduzca una dirección de correo electrónico válida.',
    payload: {definicion_formulario: {items, version: 3, acepta_respuestas: true},
      datos_identificacion: {dni: '24459124', sexo: 'F', origen: 'manual'},
      respuestas: {'cp-nombre': 'Ana', 'cp-apellido': 'Prueba', 'cp-email': 'mal', 'cp-otro': 'Respuesta guardada'},
      email_contacto: 'mal', capturado_en: '2026-10-20T15:00:00Z'}};
  const ui = await mount(items, {failedOperation: operation});
  try {
    const correct = ui.tree.root.findAllByType('CustomButton').find(n => n.props.title === 'Corregir');
    assert.ok(correct);
    await renderer.act(async () => correct.props.onPress());
    assert.equal(ui.labels().includes('Identificacion'), false);
    const email = () => ui.tree.root.findAllByType('TextInput').find(n => n.props.accessibilityLabel === 'Correo');
    assert.equal(email().props.value, 'mal');
    assert.equal(email().props.inputMode, 'email');
    assert.equal(email().props.autoCapitalize, 'none');
    assert.ok(ui.labels().some(t => t.includes('Ingresá un correo electrónico válido')));
    await ui.press('SIGUIENTE');
    assert.ok(ui.alerts.some(args => args[1].includes('Correo: Ingresá un correo electrónico válido')));
    await renderer.act(async () => email().props.onChangeText('qa@example.com'));
    assert.equal(email().props['aria-invalid'], false);
    await ui.press('SIGUIENTE'); await ui.press('CONFIRMAR CASO');
    const payload = ui.submitted();
    assert.ok(payload);
    assert.equal(payload.datos_identificacion.nombre, 'Ana');
    assert.equal(payload.datos_identificacion.apellido, 'Prueba');
    assert.equal(payload.datos_identificacion.dni, '24459124');
    assert.equal(payload.respuestas['cp-otro'], 'Respuesta guardada');
    assert.equal(payload.email_contacto, 'qa@example.com');
    assert.equal(payload.capturado_en, operation.payload.capturado_en);
  } finally { await ui.close(); }
});


test('DNI del apoderado: input numérico de 8 caracteres, error inline y bloqueo hasta corregir', async () => {
  const ui = await mount([group('g-apoderado', 'Apoderado', [field('pg-9', 'DNI del apoderado', {origen: 'persona_vinculada', vinculo: 'dni'})])]);
  try {
    await ui.press('AGREGAR PERSONA'); await ui.identify();
    const input = () => ui.tree.root.findAllByType('TextInput').find(n => n.props.accessibilityLabel === 'DNI del apoderado');
    assert.equal(input().props.maxLength, 12, 'deja pegar «34.333.333» entero');
    assert.equal(input().props.inputMode, 'numeric');
    await renderer.act(async () => input().props.onChangeText('343.333.333'));
    assert.equal(input().props.value, '343.333.333', 'más de 8 dígitos: se deja como está (no pasa a ser otro DNI) y la validación lo rechaza');
    await renderer.act(async () => input().props.onChangeText('343333333'));
    assert.equal(input().props.value, '343333333');
    await renderer.act(async () => input().props.onChangeText('3433'));
    assert.ok(ui.labels().includes('Ingresá un DNI de 7 u 8 números (podés escribirlo con o sin puntos).'));
    await ui.press('SIGUIENTE');
    assert.ok(ui.alerts.some(args => args[0] === 'Revisá los datos' && args[1].includes('DNI del apoderado: Ingresá un DNI de 7 u 8 números')));
    // #1441: con letras el campo muestra lo escrito y se rechaza con el mismo mensaje (no pasa como 3433333).
    ui.alerts.length = 0;
    await renderer.act(async () => input().props.onChangeText('3433333A'));
    assert.equal(input().props.value, '3433333A');
    assert.ok(ui.labels().includes('Ingresá un DNI de 7 u 8 números (podés escribirlo con o sin puntos).'));
    await ui.press('SIGUIENTE');
    assert.ok(ui.alerts.some(args => args[0] === 'Revisá los datos' && args[1].includes('Ingresá un DNI de 7 u 8 números (podés escribirlo con o sin puntos).')));
    await renderer.act(async () => input().props.onChangeText('34.333.333'));
    await ui.press('SIGUIENTE'); await ui.press('CONFIRMAR CASO');
    assert.equal(ui.submitted().apoderado_dni, '34333333');
    assert.equal(ui.submitted().respuestas['pg-9'], '34333333');
  } finally { await ui.close(); }
});

test('la tarjeta de envíos fallidos muestra cuándo fue el último intento', async () => {
  const items = [group('g', 'G', [field('cp-1', 'Algo')])];
  const operation = {local_id: 'x', last_error_code: 'ALTA_INVALIDA', last_error: 'apoderado_dni: DNI inválido',
    updated_at: '2026-10-22T21:05:00Z', payload: {definicion_formulario: {items, version: 3, acepta_respuestas: true}}};
  const ui = await mount(items, {failedOperation: operation});
  try {
    assert.ok(ui.labels().some(t => t.startsWith('Último intento: ') && /2026|22/.test(t)), ui.labels().join('|'));
  } finally { await ui.close(); }
});

// Regresión del render de campos antes de extraerlo a un componente compartido con
// Dispositivos: cada tipo de campo, y el árbol dibujado exacto contra una foto guardada.
test('screen renders every field type and sends their answers', async () => {
  const ui = await mount([group('g-tipos', 'Todos los tipos', [
    {tipo: 'texto', clave: 'tx-1', texto: 'Ver https://example.test/guia antes de seguir'},
    field('cp-sel', 'Estado del techo', {tipo: 'SELECTOR', opciones: ['Bueno', 'Malo'], obligatorio: true}),
    field('cp-mul', 'Servicios', {tipo: 'SELECTOR_MULTIPLE', opciones: ['Agua', 'Luz', 'Gas']}),
    field('cp-bus', 'Localidad', {tipo: 'SELECTOR', presentacion: 'BUSCADOR', opciones: ['Resistencia', 'Barranqueras', 'Fontana']}),
    field('cp-fec', 'Fecha de visita', {tipo: 'DATE'}),
    field('cp-arc', 'Foto del frente', {tipo: 'ARCHIVO'}),
    field('cp-int', 'Cantidad de aulas', {tipo: 'INT'}),
    field('cp-txa', 'Descripción', {tipo: 'TEXTAREA'}),
    field('cp-obs', 'Observaciones generales'),
  ])]);
  try {
    await ui.press('AGREGAR PERSONA'); await ui.identify();
    const card = ui.tree.root.findAllByType('Text').filter(node => node.children.includes('Todos los tipos'))
      .map(node => node.parent).find(node => node.findAllByType('TextInput').length);
    assert.ok(card, 'no se encontró la tarjeta del grupo');
    const snapshotFile = require('node:path').join(__dirname, 'fixtures', 'render-campos-becas.json');
    // Solo lo que se dibuja: los componentes intermedios no cuentan, así extraer el
    // render a otro componente no cambia la foto.
    const serialize = (node) => {
      if (typeof node === 'string' || typeof node === 'number') return [node];
      const children = node.children.flatMap(serialize);
      if (typeof node.type !== 'string') return children;
      const props = Object.fromEntries(Object.entries(node.props).filter(([key, value]) => key !== 'children' && typeof value !== 'function'));
      return [{type: node.type, props, children}];
    };
    const actual = JSON.stringify(serialize(card), null, 1);
    if (process.env.UPDATE_SNAPSHOTS) require('node:fs').writeFileSync(snapshotFile, actual + '\n');
    assert.equal(actual + '\n', require('node:fs').readFileSync(snapshotFile, 'utf8').replace(/\r\n/g, '\n'), 'el render de campos de Becas cambió');

    const labels = ui.labels();
    for (const label of ['Estado del techo *', 'Servicios', 'Localidad', 'Fecha de visita', 'Foto del frente',
      'Cantidad de aulas', 'Descripción', 'Observaciones generales', 'Tocar para sacar una foto o elegir un archivo']) {
      assert.ok(labels.includes(label), 'falta ' + label);
    }
    assert.ok(ui.tree.root.findAllByType('Text').some(node => node.props.accessibilityRole === 'link'));
    const inputs = () => ui.tree.root.findAllByType('TextInput');
    const input = predicate => inputs().find(predicate);
    const fecha = () => ui.tree.root.findAllByType('WebDateInput').find(node => node.props.label === 'Fecha de visita');
    assert.ok(fecha(), 'fecha en web usa el input date');
    const search = input(node => node.props.accessibilityLabel === 'Buscar opciones de Localidad');
    await renderer.act(async () => search.props.onChangeText('barr'));
    assert.equal(ui.labels().includes('Resistencia'), false, 'el buscador filtra');
    await ui.press('Barranqueras', 'Pressable');
    await ui.press('Malo', 'Pressable');
    await ui.press('Agua', 'Pressable'); await ui.press('Gas', 'Pressable'); await ui.press('Agua', 'Pressable');
    const icons = ui.tree.root.findAllByType('Ionicons').map(node => node.props.name);
    assert.ok(icons.includes('checkbox') && icons.includes('square-outline'));
    await renderer.act(async () => fecha().props.onSelect('05/11/2026'));
    const texts = inputs().filter(node => ['Ej.: 12', 'Ingresá texto'].includes(node.props.placeholder));
    const [aulas, descripcion, observaciones] = texts;
    assert.equal(aulas.props.keyboardType, 'numeric');
    assert.equal(descripcion.props.multiline, true);
    assert.equal(observaciones.props.multiline, true, 'un campo de observaciones es multilínea');
    await renderer.act(async () => aulas.props.onChangeText('12'));
    await renderer.act(async () => descripcion.props.onChangeText('Edificio de dos plantas'));
    await ui.press('SIGUIENTE'); await ui.press('CONFIRMAR CASO');
    const respuestas = ui.submitted().respuestas;
    assert.equal(respuestas['cp-sel'], 'Malo');
    assert.deepEqual([...respuestas['cp-mul']], ['Gas']);
    assert.equal(respuestas['cp-bus'], 'Barranqueras');
    assert.equal(respuestas['cp-fec'], '2026-11-05');
    assert.equal(respuestas['cp-int'], '12');
    assert.equal(respuestas['cp-txa'], 'Edificio de dos plantas');
  } finally {await ui.close();}
});

test('FIRMA se dibuja como recuadro de firma, se exige y viaja con la imagen y el firmante', async () => {
  const ui = await mount([group('g-cierre', 'Cierre', [
    field('pg-5', 'Firma del titular', {tipo: 'FIRMA', obligatorio: true, id: 5}),
  ])]);
  try {
    await ui.press('AGREGAR PERSONA'); await ui.identify();
    assert.ok(ui.labels().includes('Firma del titular *'));
    assert.ok(ui.labels().includes('Tocar para firmar'));
    assert.equal(ui.tree.root.findAllByType('TextInput').some(node => node.props.accessibilityLabel === 'Firma del titular'), false,
      'no se dibuja como caja de texto');
    await ui.press('SIGUIENTE');
    assert.ok(ui.alerts.some(args => Array.isArray(args) && String(args[1]).includes(
      'Firma del titular: Falta la firma con el nombre y el DNI de quien firma.')), 'el faltante se avisa como los demás');
    assert.equal(ui.labels().includes('CONFIRMAR CASO'), false, 'no avanza sin firma');
    const campo = () => ui.tree.root.findAll(node => node.props && node.props.onFirmar && node.props.onQuitar
      && node.props.field && node.props.field.clave === 'pg-5')[0];
    assert.ok(campo(), 'no se encontró el campo de firma');
    const png = {uri: 'data:image/png;base64,iVBORw0KGgo=', fileName: 'firma-pg-5.png', mimeType: 'image/png', size: 8,
      firmante: {nombre: 'Ana Pérez', dni: '30123456'}};
    await renderer.act(async () => {await campo().props.onFirmar(png);});
    assert.ok(ui.labels().includes('Firmó: Ana Pérez · DNI 30123456'));
    await ui.press('SIGUIENTE');
    assert.ok(ui.labels().includes('Firmó: Ana Pérez · DNI 30123456'), 'el resumen muestra quién firmó');
    await ui.press('CONFIRMAR CASO');
    const payload = ui.submitted();
    assert.ok(payload, 'se guardó');
    // La pantalla entrega el valor local completo; la cola (relevamientoService) lo parte en
    // adjunto + { nombre, dni } — cubierto en tests/firma.test.cjs.
    assert.equal(payload.respuestas['pg-5'].fileName, 'firma-pg-5.png');
    assert.deepEqual({...payload.respuestas['pg-5'].firmante}, {nombre: 'Ana Pérez', dni: '30123456'});
    assert.equal(payload.data.globales['5'].uri, png.uri);
  } finally {await ui.close();}
});

// Provincia y Localidad del catálogo (issue 1467 del back, Cambio 418).
const CATALOGOS = {provincias: ['Chaco', 'Corrientes'],
  localidades: {Chaco: ['Barranqueras', 'Resistencia', 'Machagai'], Corrientes: ['Goya', 'Paso de los Libres']}};
const camposGeo = () => [group('g-geo', 'Domicilio', [
  field('pg-10', 'Provincia', {tipo: 'SELECTOR', fuente_opciones: 'provincia'}),
  field('pg-11', 'Localidad', {tipo: 'SELECTOR', fuente_opciones: 'localidad', depende_de: 'pg-10'})])];

async function abrirGeo(ui) {
  await ui.press('AGREGAR PERSONA'); await ui.identify();
}
const boton = (ui, etiqueta) => ui.tree.root.findAllByType('Pressable').find(node => node.props.accessibilityLabel === etiqueta);
const elegir = async (ui, campo, opcion) => {
  const abrir = ui.tree.root.findAllByType('Pressable').find(node => String(node.props.accessibilityLabel || '').startsWith(campo + ':'));
  assert.ok(abrir, 'Missing selector ' + campo);
  await renderer.act(async () => {abrir.props.onPress();});
  await renderer.act(async () => {boton(ui, opcion).props.onPress();});
};

test('Provincia y Localidad son desplegables del catálogo, la localidad se filtra por la provincia y se vacía al cambiarla', async () => {
  const ui = await mount(camposGeo(), {catalogos: CATALOGOS});
  try {
    await abrirGeo(ui);
    assert.ok(boton(ui, 'Provincia: sin elegir'));
    assert.ok(boton(ui, 'Localidad: sin elegir').props.accessibilityState.disabled, 'sin provincia no hay localidades');
    await elegir(ui, 'Provincia', 'Chaco');
    await renderer.act(async () => {boton(ui, 'Localidad: sin elegir').props.onPress();});
    const buscador = ui.tree.root.findAllByType('TextInput').find(node => node.props.accessibilityLabel === 'Buscar Localidad');
    await renderer.act(async () => {buscador.props.onChangeText('barran');});
    assert.ok(boton(ui, 'Barranqueras'));
    assert.equal(boton(ui, 'Goya'), undefined);
    assert.equal(boton(ui, 'Resistencia'), undefined, 'la búsqueda filtra la lista');
    await renderer.act(async () => {boton(ui, 'Barranqueras').props.onPress();});
    assert.ok(boton(ui, 'Localidad: Barranqueras'));
    await elegir(ui, 'Provincia', 'Corrientes');
    assert.ok(boton(ui, 'Localidad: sin elegir'), 'al cambiar la provincia la localidad se borra');
    await renderer.act(async () => {boton(ui, 'Localidad: sin elegir').props.onPress();});
    assert.ok(boton(ui, 'Goya'));
    assert.equal(boton(ui, 'Barranqueras'), undefined);
    await renderer.act(async () => {boton(ui, 'Goya').props.onPress();});
    await ui.press('SIGUIENTE'); await ui.press('CONFIRMAR CASO');
    assert.equal(ui.submitted().respuestas['pg-10'], 'Corrientes');
    assert.equal(ui.submitted().respuestas['pg-11'], 'Goya');
    assert.equal(Object.hasOwn(ui.submitted().definicion_formulario, 'catalogos'), false, 'el catálogo no viaja en cada caso encolado');
  } finally {await ui.close();}
});

test('sin catálogo guardado Provincia y Localidad siguen como texto libre', async () => {
  const ui = await mount(camposGeo());
  try {
    await abrirGeo(ui);
    assert.equal(boton(ui, 'Provincia: sin elegir'), undefined);
    const entrada = ui.tree.root.findAllByType('TextInput').find(node => node.props.accessibilityLabel === 'Provincia');
    assert.ok(entrada, 'campo de texto');
    await renderer.act(async () => {entrada.props.onChangeText('Chaco');});
    await ui.press('SIGUIENTE'); await ui.press('CONFIRMAR CASO');
    assert.equal(ui.submitted().respuestas['pg-10'], 'Chaco');
  } finally {await ui.close();}
});

// ---- Borrador, Atrás y confirmación al salir ----

const disenoConTexto = [group('g-data', 'Datos', [field('pg-1', 'Ocupación')])];
const ultimaAlerta = ui => ui.alerts.filter(Array.isArray).at(-1);
const responder = (ui, texto) => renderer.act(async () => {
  await ultimaAlerta(ui)[2].find(boton => boton.text === texto).onPress?.();
});
const escribir = (ui, etiqueta, valor) => renderer.act(async () => {
  ui.tree.root.findAllByType('TextInput').find(node => node.props.accessibilityLabel === etiqueta).props.onChangeText(valor);
});
const ocupacion = ui => ui.tree.root.findAllByType('TextInput').find(node => node.props.accessibilityLabel === 'Ocupación')?.props.value;

test('Atrás con una persona a medio cargar confirma, guarda el borrador y «Continuar» lo recupera', async () => {
  const ui = await mount(disenoConTexto);
  let otra;
  try {
    await ui.press('AGREGAR PERSONA'); await ui.identify();
    await escribir(ui, 'Ocupación', 'Albañil');
    await ui.atras();
    assert.equal(ultimaAlerta(ui)[0], '¿Salir sin enviar?');
    assert.equal(ui.cerrado(), 0);
    await responder(ui, 'Seguir cargando');
    assert.equal(ocupacion(ui), 'Albañil');
    await ui.atras(); await responder(ui, 'Salir');
    assert.equal(ocupacion(ui), undefined, 'vuelve al detalle, no sale de la app');
    assert.equal(ui.cerrado(), 0);
    await ui.atras();
    assert.equal(ui.cerrado(), 1, 'desde el detalle, Atrás vuelve a la lista');

    otra = await mount(disenoConTexto, {runtime: ui.runtime});
    await otra.press('AGREGAR PERSONA');
    assert.equal(ultimaAlerta(otra)[0], 'Tenés una carga sin terminar');
    assert.match(ultimaAlerta(otra)[1], /Prueba Ana, DNI 30123456/);
    await responder(otra, 'Continuar');
    assert.equal(ocupacion(otra), 'Albañil');
    await otra.press('SIGUIENTE'); await otra.press('CONFIRMAR CASO');
    assert.equal(otra.submitted().respuestas['pg-1'], 'Albañil');
    assert.equal(otra.submitted().datos_identificacion.dni, '30123456');
    assert.equal(await ui.runtime.load('./becasBorrador').leerBorradorBecas(1), null, 'enviado: sin borrador');
  } finally {await otra?.close(); await ui.close();}
  assert.equal(await ui.runtime.load('./becasBorrador').leerBorradorBecas(1), null, 'cerrar la pantalla no lo revive');
});

test('sin nada cargado Atrás vuelve al detalle sin preguntar', async () => {
  const ui = await mount(disenoConTexto);
  try {
    await ui.press('AGREGAR PERSONA'); await ui.atras();
    assert.equal(ui.alerts.length, 0);
    assert.ok(ui.labels().includes('AGREGAR PERSONA'));
  } finally {await ui.close();}
});

test('cerrar la pantalla guarda lo último tipeado y «Empezar de nuevo» borra el borrador', async () => {
  const ui = await mount(disenoConTexto);
  await ui.press('AGREGAR PERSONA'); await ui.identify();
  await escribir(ui, 'Ocupación', 'Docente');
  await ui.close();
  const borradores = ui.runtime.load('./becasBorrador');
  assert.equal((await borradores.leerBorradorBecas(1)).valores['pg-1'], 'Docente');
  const otra = await mount(disenoConTexto, {runtime: ui.runtime});
  try {
    await otra.press('AGREGAR PERSONA'); await responder(otra, 'Empezar de nuevo');
    assert.equal(await borradores.leerBorradorBecas(1), null);
    await otra.identify();
    assert.ok(!ocupacion(otra));
  } finally {await otra.close();}
});

test('si el formulario cambió de versión se recupera la persona pero no las respuestas', async () => {
  const ui = await mount(disenoConTexto);
  await ui.press('AGREGAR PERSONA'); await ui.identify();
  await escribir(ui, 'Ocupación', 'Docente');
  await ui.close();
  const otra = await mount(disenoConTexto, {runtime: ui.runtime, version: 4});
  try {
    await otra.press('AGREGAR PERSONA'); await responder(otra, 'Continuar');
    assert.ok(!ocupacion(otra));
    assert.ok(otra.alerts.some(aviso => /El formulario cambió/.test(aviso.message || '')));
    await otra.press('SIGUIENTE'); await otra.press('CONFIRMAR CASO');
    assert.equal(otra.submitted().datos_identificacion.dni, '30123456');
    assert.equal(otra.submitted().version_capturada, 4);
  } finally {await otra.close();}
});
