// services/catalogoGeografico.js y CampoCatalogo (issue 1467 del back, Cambio 418).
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
const plano = v => JSON.parse(JSON.stringify(v));
const eq = (a, b) => assert.deepEqual(plano(a), plano(b));

const CATALOGOS = {provincias: ['Chaco', 'Corrientes'],
  localidades: {Chaco: ['Barranqueras', 'Resistencia', 'San Antonio', 'Machagai'], Corrientes: ['Goya']}};
const provincia = {clave: 'pg-1', tipo: 'SELECTOR', fuente_opciones: 'provincia'};
const localidad = {clave: 'pg-2', tipo: 'SELECTOR', fuente_opciones: 'localidad', depende_de: 'pg-1'};

test('conCapacidadCatalogos declara la capacidad por parámetro, con o sin query previa', async () => {
  const {load} = await setup();
  const g = load('./catalogoGeografico');
  assert.equal(g.conCapacidadCatalogos('/api/becas/relevamientos/5/'), '/api/becas/relevamientos/5/?capacidades=catalogos');
  assert.equal(g.conCapacidadCatalogos('/x/?a=1'), '/x/?a=1&capacidades=catalogos');
  assert.equal(g.conCapacidadCatalogos('/x/?capacidades=catalogos'), '/x/?capacidades=catalogos');
});

test('opcionesDelCatalogo: provincia trae las provincias, localidad las de la provincia elegida', async () => {
  const g = (await setup()).load('./catalogoGeografico');
  eq(g.opcionesDelCatalogo(provincia, CATALOGOS, ''), ['Chaco', 'Corrientes']);
  eq(g.opcionesDelCatalogo(localidad, CATALOGOS, 'Corrientes'), ['Goya']);
  eq(g.opcionesDelCatalogo(localidad, CATALOGOS, ''), []);
  eq(g.opcionesDelCatalogo(localidad, CATALOGOS, 'Texto libre viejo'), []);
});

test('sin catálogo, sin fuente, localidad sin provincia o en un grupo repetible: texto (null)', async () => {
  const g = (await setup()).load('./catalogoGeografico');
  assert.equal(g.opcionesDelCatalogo(provincia, null, ''), null);
  assert.equal(g.opcionesDelCatalogo(provincia, {provincias: ['Chaco']}, ''), null, 'catálogo incompleto');
  assert.equal(g.opcionesDelCatalogo({clave: 'x', tipo: 'STRING'}, CATALOGOS, ''), null);
  assert.equal(g.opcionesDelCatalogo({...localidad, depende_de: undefined}, CATALOGOS, 'Chaco'), null);
  assert.equal(g.opcionesDelCatalogo({...provincia, loop: 'l1'}, CATALOGOS, ''), null);
});

test('filtrarOpciones ignora tildes y mayúsculas y pone primero las que empiezan con el texto', async () => {
  const g = (await setup()).load('./catalogoGeografico');
  const lista = CATALOGOS.localidades.Chaco;
  eq(g.filtrarOpciones(lista, 'barran'), ['Barranqueras']);
  eq(g.filtrarOpciones(lista, 'RESISTENCIA'), ['Resistencia']);
  eq(g.filtrarOpciones(lista, 'r'), ['Resistencia', 'Barranqueras']);
  assert.equal(g.filtrarOpciones(lista, ''), lista);
  eq(g.filtrarOpciones(['Córdoba'], 'cordoba'), ['Córdoba']);
});

test('fueraDelCatalogo: un valor previo como texto se detecta sin perderse', async () => {
  const g = (await setup()).load('./catalogoGeografico');
  assert.equal(g.fueraDelCatalogo('Barranquera', CATALOGOS.localidades.Chaco), true);
  assert.equal(g.fueraDelCatalogo('Barranqueras', CATALOGOS.localidades.Chaco), false);
  assert.equal(g.fueraDelCatalogo('', CATALOGOS.localidades.Chaco), false);
});

test('dependientesDe, catalogosDe y sinCatalogos', async () => {
  const g = (await setup()).load('./catalogoGeografico');
  eq(g.dependientesDe([provincia, localidad], 'pg-1'), [localidad]);
  eq(g.dependientesDe([provincia, localidad], 'pg-9'), []);
  assert.equal(g.catalogosDe({items: []}, {catalogos: CATALOGOS}), CATALOGOS);
  assert.equal(g.catalogosDe({catalogos: {}}, null), null);
  eq(g.sinCatalogos({version: 3, catalogos: CATALOGOS}), {version: 3});
  assert.equal(g.sinCatalogos(undefined), undefined);
});

const definicionConCatalogo = () => ({version: 3, globales: [], requisitos: [], catalogos: CATALOGOS,
  items: [{tipo: 'grupo', clave: 'g', titulo: 'G', items: [{tipo_item: 'campo', ...provincia, texto: 'Provincia'}]}]});

test('el detalle se pide con la capacidad, se guarda con el catálogo y se usa sin conexión', async () => {
  const r = await setup();
  const urls = [];
  r.setFetch(async (url) => { urls.push(String(url)); return response(200, {id: 1, nombre: 'QA', estado: 'EN_CURSO',
    fecha_asignada: '2020-01-01T00:00:00-03:00', fecha_hasta: '2099-12-31T23:59:59-03:00', definicion_formulario: definicionConCatalogo()}); });
  const online = await r.service.getRelevamientoDetail(1);
  assert.ok(online.success, JSON.stringify(online));
  assert.ok(urls.some(url => url.includes('/api/becas/relevamientos/1/') && url.includes('capacidades=catalogos')), urls.join('\n'));
  eq(online.detail.definicion_formulario.catalogos, CATALOGOS);
  r.setOnline(false);
  const offline = await r.service.getRelevamientoDetail(1);
  assert.ok(offline.success && offline.detail.offline);
  eq(offline.detail.definicion_formulario.catalogos, CATALOGOS, 'el catálogo viaja con la definición guardada');
});

test('una definición guardada sin catálogo sigue funcionando (el campo queda como texto)', async () => {
  const r = await setup();
  const sinCatalogo = definicionConCatalogo(); delete sinCatalogo.catalogos;
  r.setFetch(async () => response(200, {id: 1, nombre: 'QA', estado: 'EN_CURSO', definicion_formulario: sinCatalogo}));
  const detalle = await r.service.getRelevamientoDetail(1);
  assert.equal(r.load('./catalogoGeografico').catalogosDe(detalle.detail.definicion_formulario), null);
});

// CampoCatalogo: accesibilidad y valor previo fuera del catálogo.
const native = {View: 'View', Text: 'Text', Pressable: 'Pressable', Modal: 'Modal', FlatList: ({data, renderItem}) => React.createElement('FlatList', {data}, (data || []).map((item, index) => React.createElement(React.Fragment, {key: index}, renderItem({item, index})))), StyleSheet: {create: v => v}};
const theme = {colors: new Proxy({}, {get: () => '#111827'})};
function cargarCampo() {
  const root = path.join(__dirname, '..');
  const cargar = (relative, mocks) => {
    const filename = path.join(root, relative);
    const {code} = transformSync(fs.readFileSync(filename, 'utf8'), {filename, babelrc: false, configFile: false,
      plugins: ['@babel/plugin-transform-react-jsx', '@babel/plugin-transform-modules-commonjs']});
    const module = {exports: {}};
    vm.runInContext('(function(require,module,exports){' + code + '\n})', vm.createContext({console}))(
      name => { assert.ok(mocks[name], 'Missing mock: ' + name); return mocks[name]; }, module, module.exports);
    return module.exports;
  };
  const geo = cargar('src/services/catalogoGeografico.js', {});
  return cargar('src/components/formulario/CampoCatalogo.js', {
    react: React, 'react-native': native, '@expo/vector-icons': {Ionicons: 'Ionicons'},
    '../FormInput': {__esModule: true, default: 'TextInput'},
    '../../context/ThemeContext': {useTheme: () => ({theme, typography: new Proxy({}, {get: () => 'M'})})},
    '../../theme': {fontSizes: new Proxy({}, {get: () => 14}), radii: new Proxy({}, {get: () => 8})},
    '../../services/catalogoGeografico': geo,
  }).default;
}
const texto = n => n.children.map(v => (typeof v === 'string' ? v : texto(v))).join('');

test('CampoCatalogo: botón accesible, valor previo fuera del catálogo visible y conservado', async () => {
  const CampoCatalogo = cargarCampo();
  const cambios = [];
  let tree;
  await renderer.act(async () => {
    tree = renderer.create(React.createElement(CampoCatalogo, {field: {etiqueta: 'Localidad', requerido: true}, value: 'Barranquera',
      onChange: v => cambios.push(v), opciones: CATALOGOS.localidades.Chaco}));
  });
  const abrir = tree.root.findAllByType('Pressable')[0];
  assert.equal(abrir.props.accessibilityRole, 'button');
  assert.equal(abrir.props.accessibilityLabel, 'Localidad: Barranquera');
  assert.ok(tree.root.findAllByType('Text').some(n => texto(n).includes('no está en el catálogo')));
  eq(cambios, [], 'no se borra solo');
  await renderer.act(async () => {abrir.props.onPress();});
  const opcion = tree.root.findAllByType('Pressable').find(n => n.props.accessibilityLabel === 'Barranqueras');
  await renderer.act(async () => {opcion.props.onPress();});
  eq(cambios, ['Barranqueras']);
  await renderer.act(async () => tree.unmount());
});

test('CampoCatalogo: la lista sale virtualizada y no pinta 8000 opciones juntas', async () => {
  const CampoCatalogo = cargarCampo();
  const muchas = Array.from({length: 8779}, (_, i) => 'Loc ' + i);
  let tree;
  await renderer.act(async () => {tree = renderer.create(React.createElement(CampoCatalogo,
    {field: {etiqueta: 'Localidad'}, value: '', onChange() {}, opciones: muchas}));});
  await renderer.act(async () => {tree.root.findAllByType('Pressable')[0].props.onPress();});
  const lista = tree.root.findByType(native.FlatList);
  assert.equal(lista.props.data.length, 8779);
  assert.ok(lista.props.initialNumToRender <= 30, 'FlatList pinta de a pocas');
  await renderer.act(async () => tree.unmount());
});
