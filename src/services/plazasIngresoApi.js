// Ingresar a una persona en una cama (contrato §18): buscar a la persona, pedir el formulario de ingreso y
// confirmar. Solo con conexión, sin cola. La pantalla (PlazasIngresoScreen) arma el cuerpo con las funciones
// de acá y clasifica el error con clasificarErrorPlaza (plazasAccionesApi), por status y `code`.
import { becasRequest } from './becasApi';
import { BASE, conVerificacion, fechaNacimientoIso } from './emergenciaApi';
import { esCampoFirma, esLoop, firmanteDe, llevaArchivo } from './definicionFormulario';
import { MENSAJE_DNI_INVALIDO, cleanDigits, dniIngresadoValido, normalizeSex, parseDniCode } from '../utils/dni';
import { cuerpoVinculo } from './plazasVinculoApi';
import { cuerpoSinDocumento, documentoBuscado, validarSinDocumento } from '../utils/sinDocumento';

export const RUTAS_INGRESO = {
  persona: (dispositivoId) => `${BASE}dispositivos/${encodeURIComponent(dispositivoId)}/ingreso/persona/`,
  formulario: (dispositivoId) => `${BASE}dispositivos/${encodeURIComponent(dispositivoId)}/ingreso/formulario/`,
  ingresar: (dispositivoId) => `${BASE}dispositivos/${encodeURIComponent(dispositivoId)}/ingresar/`,
};

// El back acepta F, M o X (§18.3).
export const SEXOS_INGRESO = [{ valor: 'F', titulo: 'Femenino' }, { valor: 'M', titulo: 'Masculino' }, { valor: 'X', titulo: 'X' }];

const presente = (valor) => valor !== null && valor !== undefined && !(typeof valor === 'string' && valor.trim() === '');
const texto = (valor) => (presente(valor) ? String(valor).trim() : '');
// El DNI se valida con la regla única de utils/dni; la pantalla la toma de acá.
export { MENSAJE_DNI_INVALIDO, dniIngresadoValido };
export const soloDigitos = (valor) => String(valor ?? '').replace(/\D/g, '');

// ---- Lecturas y envío ----
export const buscarPersonaIngreso = (dispositivoId, dni, opciones = {}) => conVerificacion(
  () => becasRequest(`${RUTAS_INGRESO.persona(dispositivoId)}?dni=${encodeURIComponent(documentoBuscado(dni) || soloDigitos(dni))}`, opciones));

export const getFormularioIngreso = (dispositivoId, opciones = {}) => conVerificacion(
  () => becasRequest(RUTAS_INGRESO.formulario(dispositivoId), opciones));

// `{plaza_id, ciudadano_id | persona_nueva:{dni,nombre,apellido,sexo,fecha_nacimiento}, formulario?:{version,respuestas}, misma_familia?:true, vinculo?}`.
// Una de las dos formas de indicar a la persona, nunca las dos. El formulario solo si el paso 2 trajo uno.
export const cuerpoIngreso = ({ plazaId, ciudadanoId = null, personaNueva = null, formulario = null, mismaFamilia = false, vinculo = null } = {}) => {
  const cuerpo = { plaza_id: Number(plazaId) };
  // Solo desde una cama bloqueada por su pieza: confirma que es de la familia que ya está ahí.
  if (mismaFamilia === true) cuerpo.misma_familia = true;
  if (mismaFamilia === true && vinculo?.estadiaId != null && vinculo.tipo) cuerpo.vinculo = cuerpoVinculo(vinculo);
  if (presente(ciudadanoId)) {
    cuerpo.ciudadano_id = Number(ciudadanoId);
  } else if (personaNueva?.sin_documento) {
    // Sin documento: el código lo genera el servidor (§19).
    cuerpo.persona_nueva = { dni: '', nombre: texto(personaNueva.nombre), apellido: texto(personaNueva.apellido), ...cuerpoSinDocumento(personaNueva) };
  } else if (personaNueva) {
    cuerpo.persona_nueva = {
      dni: soloDigitos(personaNueva.dni),
      nombre: texto(personaNueva.nombre),
      apellido: texto(personaNueva.apellido),
      sexo: texto(personaNueva.sexo).toUpperCase(),
      fecha_nacimiento: fechaNacimientoIso(personaNueva.fecha_nacimiento),
    };
  }
  if (formulario && presente(formulario.version)) {
    cuerpo.formulario = { version: formulario.version, respuestas: formulario.respuestas || {} };
  }
  return cuerpo;
};

export const ingresarPersona = (dispositivoId, datos = {}, opciones = {}) => conVerificacion(
  () => becasRequest(RUTAS_INGRESO.ingresar(dispositivoId), { ...opciones, method: 'POST', body: cuerpoIngreso(datos) }));

// ---- Lector de DNI (el mismo parser y el mismo mapeo de sexo que el relevamiento) ----
// Lo que se leyó del código del DNI → `{dni, nombre, apellido, sexo, fecha_nacimiento}` (sexo F/M/X y fecha
// DD/MM/AAAA, el formato que circula en `FechaInput`; el cuerpo la pasa a AAAA-MM-DD). `null` si no es un DNI válido.
export const datosDeDniEscaneado = (data, type = '') => {
  const leido = parseDniCode(data, String(type || '').toUpperCase());
  if (!dniIngresadoValido(leido?.dni_numero)) return null;
  return {
    dni: cleanDigits(leido.dni_numero),
    nombre: leido.nombres || '',
    apellido: leido.apellido || '',
    sexo: normalizeSex(leido.dni_sexo),
    fecha_nacimiento: leido.fecha_nacimiento || '',
  };
};

// ---- Validación del alta en el teléfono (el back vuelve a validar) ----
// La app exige sexo y fecha de nacimiento aunque el back los acepta vacíos (decisión del PM).
export const validarPersonaNueva = (datos = {}, ahora = new Date()) => {
  if (datos.sin_documento) return validarSinDocumento(datos, ahora);
  const { dni, nombre, apellido, sexo, fecha_nacimiento } = datos;
  const errores = {};
  if (!dniIngresadoValido(dni)) errores.dni = [MENSAJE_DNI_INVALIDO];
  if (!presente(nombre)) errores.nombre = ['Falta el nombre.'];
  if (!presente(apellido)) errores.apellido = ['Falta el apellido.'];
  if (!SEXOS_INGRESO.some((s) => s.valor === texto(sexo).toUpperCase())) errores.sexo = ['Elegí el sexo.'];
  if (!presente(fecha_nacimiento)) {
    errores.fecha_nacimiento = ['Falta la fecha de nacimiento.'];
  } else {
    try {
      if (new Date(`${fechaNacimientoIso(fecha_nacimiento)}T00:00:00`).getTime() > ahora.getTime()) errores.fecha_nacimiento = ['La fecha de nacimiento no puede ser futura.'];
    } catch {
      errores.fecha_nacimiento = ['La fecha no es válida: tiene que ser DD/MM/AAAA.'];
    }
  }
  return errores;
};

// ---- Formulario de ingreso ----
// Archivos y firmas no se cargan desde la app en este paso (§18.2): el back ya omite los opcionales; si llegara
// alguno, se saca de la definición para que el renderizador no lo dibuje.
// `conservarFirma`: el egreso sí dibuja los campos FIRMA (solo los ARCHIVO se sacan).
const sinArchivos = (items, conservarFirma = false) => (Array.isArray(items) ? items : [])
  .filter((item) => !(item?.tipo_item === 'campo' && llevaArchivo({ tipo: item.tipo }) && !(conservarFirma && esCampoFirma({ tipo: item.tipo }))))
  .map((item) => (Array.isArray(item?.items) ? { ...item, items: sinArchivos(item.items, conservarFirma) } : item));

// Los nombres de lo que se sacó, también dentro de un grupo repetible: la pantalla avisa que no se carga desde la app.
const nombresSinDibujar = (items, conservarFirma) => (Array.isArray(items) ? items : []).flatMap((item) => {
  if (Array.isArray(item?.items)) return nombresSinDibujar(item.items, conservarFirma);
  if (item?.canal && !['app', 'ambos'].includes(item.canal)) return [];
  return sinArchivos([item], conservarFirma).length ? [] : [String(item.texto || '').trim()].filter(Boolean);
});
export const textoArchivosOmitidos = (nombres = []) => (nombres.length
  ? `Desde la app no se ${nombres.length === 1 ? 'puede cargar' : 'pueden cargar'} ${nombres.map((n) => `«${n}»`).join(', ')}. ${nombres.length === 1 ? 'Es opcional' : 'Son opcionales'}: podés seguir igual.`
  : '');

// `{definicion, version, requiere_archivo}` → lo que dibuja la pantalla. Sin formulario: null.
const formularioDe = (respuesta, conservarFirma) => {
  const f = respuesta?.formulario;
  if (!f || typeof f !== 'object') return null;
  const definicion = f.definicion && typeof f.definicion === 'object' ? f.definicion : {};
  return {
    version: f.version ?? definicion.version ?? null,
    requiereArchivo: f.requiere_archivo === true,
    archivosOmitidos: nombresSinDibujar(definicion.items, conservarFirma),
    definicion: { ...definicion, items: sinArchivos(definicion.items, conservarFirma) },
  };
};
export const formularioDeIngreso = (respuesta) => formularioDe(respuesta, false);

// `{clave: valor}` como las inspecciones: texto como viene, entero como número, lo vacío no se manda; los
// campos de archivo o firma nunca viajan.
export const respuestasDeIngreso = (campos = [], efectivas = {}, grupos = []) => {
  const respuestas = {};
  for (const campo of campos) {
    if (llevaArchivo(campo) || esCampoFirma(campo)) continue;
    const valor = efectivas[campo.clave];
    const vacio = valor === null || valor === undefined || valor === '' || (Array.isArray(valor) && !valor.length);
    if (vacio) continue;
    respuestas[campo.clave] = campo.tipo === 'INT' && /^-?\d+$/.test(String(valor).trim()) ? Number(valor) : valor;
  }
  // Grupo repetible (issue 1499 del back): las filas viajan `[{_fila, <campo>: valor}]` con el mismo
  // criterio por celda.
  for (const grupo of grupos.filter(esLoop)) {
    const filas = efectivas[grupo.clave];
    if (!Array.isArray(filas)) continue;
    const campos = grupo.items.filter((item) => item.tipo !== 'texto');
    respuestas[grupo.clave] = filas.map((fila) => ({ _fila: fila._fila, ...respuestasDeIngreso(campos, fila) }));
  }
  return respuestas;
};

// El egreso usa el mismo formulario del constructor (§15), pero dibuja los campos FIRMA: `requiere_archivo` ya
// viene `true` solo si falta un ARCHIVO obligatorio.
export const formularioDeEgreso = (respuesta) => formularioDe(respuesta, true);

// Imagen de la firma como data URL. En web la imagen ya es un data URL; en nativo es un archivo en caché y
// `leerBase64(uri)` (inyectado por la pantalla) lo lee.
export const firmaADataUrl = async (item, leerBase64) => {
  const uri = item?.dataUri || item?.uri || '';
  if (!uri) return item;
  if (String(uri).startsWith('data:')) return { ...item, dataUri: uri };
  const base64 = await leerBase64(uri);
  return { ...item, dataUri: `data:image/png;base64,${base64}` };
};

// Como `respuestasDeIngreso`, y el campo FIRMA viaja `{firma: <data URL PNG>, firmante: {nombre, dni}}` (solo si
// hay trazo); los ARCHIVO nunca viajan.
export const respuestasDeEgreso = (campos = [], efectivas = {}, grupos = []) => {
  const respuestas = respuestasDeIngreso(campos, efectivas, grupos);
  const conFirma = (destino, lista, valores) => {
    for (const campo of lista) {
      if (!esCampoFirma(campo)) continue;
      const valor = valores[campo.clave];
      const imagen = valor?.dataUri || (String(valor?.uri || '').startsWith('data:') ? valor.uri : '');
      if (imagen) destino[campo.clave] = { firma: imagen, firmante: firmanteDe(valor) };
    }
  };
  conFirma(respuestas, campos, efectivas);
  for (const grupo of grupos.filter(esLoop)) {
    const campos = grupo.items.filter((item) => item.tipo !== 'texto');
    (respuestas[grupo.clave] || []).forEach((fila, indice) => conFirma(fila, campos, efectivas[grupo.clave][indice] || {}));
  }
  return respuestas;
};

// El mensaje de «persona ya alojada» del paso 1 (alojamiento.mensaje), o '' si puede seguir.
export const bloqueoDePersona = (respuesta) => (respuesta?.encontrada === true && respuesta?.alojada === true
  ? (texto(respuesta?.alojamiento?.mensaje) || 'La persona ya figura alojada. Registrá el egreso o el traslado antes de alojarla de nuevo.')
  : '');

// Fuera del padrón el back dice `puede_dar_de_alta`; un back viejo no lo manda y vale `true` (como hoy: el POST rechaza con 403).
export const normalizarBusquedaPersona = (respuesta) => {
  const r = respuesta && typeof respuesta === 'object' ? respuesta : { encontrada: false };
  return { ...r, puedeDarDeAlta: r.puede_dar_de_alta !== false };
};

export const TEXTO_SIN_PERMISO_ALTA = 'La persona no está en el padrón y no tenés permiso para darla de alta.';

// Qué muestra el paso del DNI: 'persona' (está en el padrón), 'alta' (formulario de alta), 'sin_permiso' (aviso) o null (sin buscar).
export const vistaDePersona = (respuesta) => {
  if (!respuesta) return null;
  if (respuesta.encontrada === true) return 'persona';
  return normalizarBusquedaPersona(respuesta).puedeDarDeAlta ? 'alta' : 'sin_permiso';
};
