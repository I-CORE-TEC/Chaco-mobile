// Personas sin documento: validación en el teléfono, cuerpo del envío y el código que reemplaza al DNI.
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {setup} = require('./helpers/mobile-runtime.cjs');

let mod;
const cargar = async () => { mod ??= (await setup()).load('../utils/sinDocumento'); return mod; };
const plano = (valor) => JSON.parse(JSON.stringify(valor));
const DATOS = {nombre: 'Ana', apellido: 'Paz', sexo: 'F', fecha_nacimiento: '01/05/2010', provincia_nacimiento: 'Chaco'};

test('exige nombre, apellido, sexo, fecha y dónde nació', async () => {
  const {validarSinDocumento} = await cargar();
  assert.deepEqual(Object.keys(validarSinDocumento({})).sort(),
    ['apellido', 'fecha_nacimiento', 'nombre', 'provincia_nacimiento', 'sexo']);
  assert.deepEqual(plano(validarSinDocumento(DATOS)), {});
  assert.deepEqual(plano(validarSinDocumento({...DATOS, provincia_nacimiento: '', pais_nacimiento: 'Paraguay'})), {});
});

test('el cuerpo no lleva DNI y manda la provincia o el país, nunca los dos', async () => {
  const {cuerpoSinDocumento} = await cargar();
  assert.deepEqual(plano(cuerpoSinDocumento({...DATOS, localidad_nacimiento: ' Fontana ', otra_persona: false})), {
    sin_documento: true, sexo: 'F', fecha_nacimiento: '2010-05-01', provincia_nacimiento: 'Chaco',
    localidad_nacimiento: 'Fontana', pais_nacimiento: '', otra_persona: false,
  });
  const extranjera = plano(cuerpoSinDocumento({...DATOS, pais_nacimiento: 'Paraguay'}));
  assert.equal(extranjera.provincia_nacimiento, '');
  assert.equal(extranjera.localidad_nacimiento, '');
});

test('reconoce el código y lo deja en mayúsculas', async () => {
  const {esCodigo, documentoBuscado, rotuloDocumento} = await cargar();
  assert.equal(esCodigo(' mf97ba-1 '), true);
  assert.equal(esCodigo('30111222'), false);
  assert.equal(documentoBuscado('mf97ba-1'), 'MF97BA-1');
  assert.equal(documentoBuscado('30.111.222'), '30111222');
  assert.equal(documentoBuscado('9000141A'), '');
  assert.equal(rotuloDocumento('30111222', ''), 'DNI 30.111.222');
  assert.equal(rotuloDocumento('', 'MF97BA-1'), 'Sin documento · MF97BA-1');
});

test('las provincias son las 24 del catálogo del servidor', async () => {
  const {PROVINCIAS} = await cargar();
  assert.equal(PROVINCIAS.length, 24);
  assert.ok(PROVINCIAS.includes('Chaco'));
  assert.ok(PROVINCIAS.includes('Ciudad Autónoma de Buenos Aires'));
});
