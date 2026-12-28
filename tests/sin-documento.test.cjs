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

test('la puerta y la búsqueda identifican por código o por «sin documento» sin confundirlos con un DNI', async () => {
  const {clavePersona, SIN_DOCUMENTO_CLAVE} = await cargar();
  assert.equal(clavePersona('30.111.222'), '30111222');
  assert.equal(clavePersona('mf97ba-1'), 'MF97BA-1');
  assert.equal(clavePersona(SIN_DOCUMENTO_CLAVE), SIN_DOCUMENTO_CLAVE);
  assert.equal(clavePersona(''), '');
});

test('con su código, una persona ya registrada no vuelve a pedir nombre ni dónde nació', async () => {
  const r = (await setup()).load('../utils/emergencia');
  const datos = {...r.datosIniciales(), traslado: 'BOMBEROS', adultos_f: 1, direccion: 'Calle 1', sin_documento: true, dni: 'mf97ba-1'};
  assert.deepEqual(plano(r.validarCaso(datos)), {});
  const caso = r.datosDelCaso(datos);
  assert.equal(caso.dni, 'MF97BA-1');
  assert.ok(!('sin_documento' in caso));
  assert.deepEqual(Object.keys(r.validarCaso({...datos, sin_documento: true, dni: '30111222', sexo: 'F', nombre: 'a', apellido: 'b',
    fecha_nacimiento: '01/05/2010', provincia_nacimiento: 'Chaco'})), ['dni']);
});

test('reservar y prestar aceptan el código en el lugar del DNI', async () => {
  const s = (await setup()).load('plazasAccionesApi');
  assert.deepEqual(plano(s.validarAccionPlaza('reservar', {dni: 'mf97ba-1'})), {});
  assert.equal(s.cuerpoAccionPlaza('reservar', {dni: 'mf97ba-1'}).dni, 'MF97BA-1');
});

test('confirmar a una persona sin documento pide nacimiento y no DNI; con código no pide nada más', async () => {
  const f = (await setup()).load('../utils/fichaEmergencia');
  const base = {parentesco: 'HIJO', sin_documento: true};
  const errores = f.validarConfirmacion(base, {plazaId: 3});
  for (const campo of ['nombre', 'apellido', 'sexo', 'fecha_nacimiento', 'provincia_nacimiento']) assert.ok(errores[campo], campo);
  assert.ok(!errores.dni);
  const conCodigo = f.validarConfirmacion({...base, dni: 'MF97BA-1'}, {plazaId: 3});
  assert.ok(!conCodigo.dni && !conCodigo.nombre && !conCodigo.provincia_nacimiento);
  const armada = f.seccionDesdePlano({...base, dni: '', nombre: 'a', provincia_nacimiento: 'Chaco', otra_persona: true}, 'datos_personales');
  assert.equal(armada.sin_documento, true);
  assert.equal(armada.provincia_nacimiento, 'Chaco');
  assert.equal(f.seccionDesdePlano({dni: 'mf97ba-1', sin_documento: true}, 'datos_personales').dni, 'MF97BA-1');
});

test('entregar insumos acepta el código: se busca y se manda tal cual', async () => {
  const s = (await setup()).load('stockApi');
  assert.equal(s.dniValido('mf97ba-1'), true);
  assert.equal(s.dniLimpio('mf97ba-1'), 'MF97BA-1');
  assert.equal(s.momentoBusquedaDni('MF97BA-1'), 'pausa');
  assert.equal(s.armarQueryPersona({dni: 'mf97ba-1'}), '?dni=MF97BA-1');
  assert.equal(s.armarEntrega({uuid_cliente: 'u', dni: 'mf97ba-1', lineas: []}).dni, 'MF97BA-1');
});

test('Becas: el caso viaja sin DNI, con su nacimiento, y se puede volver a corregir', async () => {
  const s = (await setup()).load('../utils/becasSinDocumento');
  const persona = {sin_documento: true, dni_numero: 'SIN-DOCUMENTO', nombres: ' Ana ', apellido: 'Sosa', dni_sexo: 'f', fecha_nacimiento: '02/03/1997', provincia_nacimiento: 'Chaco'};
  const viaja = plano(s.identificacionSinDocumento(persona));
  assert.deepEqual(viaja, {sin_documento: true, sexo: 'F', fecha_nacimiento: '1997-03-02', nombre: 'Ana', apellido: 'Sosa', nacimiento: {provincia: 'Chaco'}, origen: 'manual'});
  assert.ok(!('dni' in viaja));
  const vuelta = plano(s.personaSinDocumento(viaja));
  assert.equal(vuelta.dni_numero, 'SIN-DOCUMENTO');
  assert.equal(vuelta.provincia_nacimiento, 'Chaco');
  assert.deepEqual(plano(s.personaSinDocumento({dni: '30111222'})), {});
});
