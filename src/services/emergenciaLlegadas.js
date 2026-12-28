import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Crypto from 'expo-crypto';
import { getBecasToken, getStoredBecasUser } from './becasApi';
import {
  aceptarDerivacion, agregarIntegrante, alojarFamilia, avisarALaMesa, avisarConCaso, buscarFamilia, cancelarIngreso, cerrarConDiferencia,
  completarFichaIntegrante, confirmarIntegrante, errorObsoleto, esConflictoDeEstado, esUuidEnUso, getDerivacionDetalle, getDerivacionesDispositivo, getIntegrante, getIntegrantes,
  getPlazas, idDeDerivacion, ingresarConCaso, ingresoDirecto, quitarIntegrante, rechazarDerivacion,
} from './emergenciaApi';
import { esSinModulo } from './sinModulo';
import { CANTIDADES, datosDelCaso, datosIniciales, erroresDelServidor, validarCaso } from '../utils/emergencia';
import { MENSAJE_DNI_INVALIDO, cleanDigits, isValidDni } from '../utils/dni';
import { SIN_DOCUMENTO_CLAVE, clavePersona, esCodigo, esClaveSinDocumento } from '../utils/sinDocumento';
import { CAMPOS_FICHA, SECCIONES_OPCIONALES, fichaDesdePlano } from '../utils/fichaEmergencia';
import { hayConexion } from './emergenciaKits';
import {
  PREFIJO_BORRADOR_FICHA, PREFIJO_PUERTA, PREFIJO_PUERTA_UUID, VIDA_BORRADOR_MS, enOrdenGuardado, escribirJson, huellaPuerta, leerJson,
  uuidVigente,
} from './emergenciaLimpieza';

// La red, como M3: en web `navigator.onLine`, en nativo NetInfo.
export { escucharRed, hayConexion } from './emergenciaKits';

// M2 · Llegada de familias (contrato-app-emergencia §13.1 a §13.10): buscar a la familia por DNI,
// aceptar o rechazar la derivación, los integrantes y «agregar persona» (parte 1); una persona con
// su ficha, el mapa de camas y «confirmar persona» (parte 2); y cerrar el ingreso (alojar, con
// diferencia, cancelar) y la familia sin derivación (ingresar igual, avisar a la mesa) (parte 3). Va SIN cola y sin
// lectura guardada: aceptar, confirmar y alojar trabajan sobre camas compartidas con toda la red
// (RU-3). Sin red la pantalla se bloquea con un aviso.
//
// El estado del recorrido es el del caso en el servidor, no el del teléfono: ante un 409 la app
// recarga la pantalla que corresponde a `estado_actual` (destinoPorEstado). El 409 de M2 no trae
// `code`; se distingue por `estado_actual`.

// ---- Textos ----
export const TEXTO_SIN_RED = 'Sin conexión: no podés buscar familias ni reservar camas. La llegada de familias necesita señal; probá cuando vuelva la red.';
export const TEXTO_ESPERAR = 'Hiciste muchas búsquedas seguidas. Esperá a que termine la cuenta para volver a buscar.';
export const TEXTO_ESPERAR_ACCION = 'El servidor pidió esperar antes de volver a intentar.';
export const TEXTO_REINTENTAR_LECTURA = 'No se pudo hablar con el servidor. Probá de nuevo.';
export const TEXTO_ACEPTAR_INCIERTO = 'No se pudo confirmar si la derivación se aceptó. «Reintentar» la vuelve a mandar: si ya había quedado aceptada, seguís con los integrantes.';
export const TEXTO_RECHAZAR_INCIERTO = 'No se pudo confirmar si el rechazo llegó. «Reintentar» lo vuelve a mandar: si ya había llegado, el caso figura de vuelta en la mesa.';
export const TEXTO_AGREGAR_INCIERTO = 'No se pudo confirmar si se sumó la persona. «Reintentar» manda el mismo pedido y no la suma dos veces.';
export const TEXTO_NO_ENCONTRADO = 'Esto ya no está disponible para vos. Se vuelve a cargar la lista de tus dispositivos.';
export const TEXTO_NO_DISPONIBLE = 'La derivación ya no está disponible.';
export const TEXTO_SESION = 'La sesión venció: volvé a entrar.';
export const TEXTO_ACEPTADA_ANTES = 'La derivación ya figura aceptada: seguís con los integrantes.';
export const TEXTO_RECHAZADA_ANTES = 'La derivación ya no está pendiente: el caso figura de vuelta en la mesa.';
export const TEXTO_UUID_EN_USO = 'Este pedido no se puede mandar: su identificador ya se usó en otro caso. Volvé a cargar los integrantes.';
export const DNI_INVALIDO = MENSAJE_DNI_INVALIDO;
export const FALTA_MOTIVO = 'Elegí el motivo del rechazo.';
export const FALTA_OBSERVACION = 'Con el motivo «Otro», contá qué pasó.';
export const MAX_OBSERVACION = 500;

// Por defecto: una lectura no espera más de 20 s, una acción 30 s. Mutable solo para los tests.
export const LIMITES = { lecturaMs: 20000, accionMs: 30000 };

// §13.4, en el orden de la tabla.
export const MOTIVOS_RECHAZO = [
  { valor: 'SIN_PLAZAS', titulo: 'Sin plazas' },
  { valor: 'NO_CUMPLE_PERFIL', titulo: 'No cumple perfil' },
  { valor: 'NO_LLEGO', titulo: 'No llegó' },
  { valor: 'OTRO', titulo: 'Otro' },
];

// ---- Normalización ----
const entero = (valor) => {
  const numero = Number(valor);
  return Number.isInteger(numero) && numero >= 0 ? numero : 0;
};
const textoPlano = (valor) => (typeof valor === 'string' ? valor : '');

// §9: solo los dispositivos donde el usuario admite familias (`admite: true`).
export const dispositivosQueAdmiten = (lista) => (Array.isArray(lista) ? lista : [])
  .filter((item) => item && item.id != null && item.admite === true)
  .map((item) => ({
    id: item.id,
    nombre: textoPlano(item.nombre) || `Dispositivo ${item.id}`,
    plazas_libres: entero(item.plazas_libres),
    derivaciones_pendientes: entero(item.derivaciones_pendientes),
  }));

export const normalizarCaso = (caso) => {
  if (!caso || typeof caso !== 'object' || caso.id == null) return null;
  return {
    id: caso.id,
    numero: textoPlano(caso.numero) || String(caso.id),
    estado: textoPlano(caso.estado),
    prioridad: textoPlano(caso.prioridad),
    total_declarado: entero(caso.total_declarado),
    // §19: solo si el responsable no tiene documento.
    ...(textoPlano(caso.codigo_sin_documento) ? { codigo_sin_documento: textoPlano(caso.codigo_sin_documento) } : {}),
  };
};

// Cambio 553 (aditivo): `{ id, nombre }` o `null` (sin la clave, sin edificio cargado o con un back anterior).
export const normalizarEdificio = (valor) => {
  if (!valor || typeof valor !== 'object' || Array.isArray(valor) || valor.id == null) return null;
  const nombre = textoPlano(valor.nombre).trim();
  return nombre ? { id: valor.id, nombre } : null;
};

const GRUPO = [
  ['menores_f', 'Menores (F)'], ['menores_m', 'Menores (M)'], ['adultos_f', 'Adultos (F)'], ['adultos_m', 'Adultos (M)'],
  ['mayores_f', 'Mayores (F)'], ['mayores_m', 'Mayores (M)'],
];
const ASISTENCIA = [['dependientes', 'Dependientes'], ['mayores_dependientes', 'Mayores dependientes'], ['lactantes', 'Lactantes']];
const NECESIDADES = {
  embarazo: 'Embarazo',
  electrodependiente: 'Electrodependiente',
  medicacion_critica: 'Medicación crítica',
  mascotas: 'Mascotas',
};

// `identidad_a_revisar` (Cambio 486): { nombre, apellido } tal como los cargó quien relevó cuando el DNI ya
// era de otra persona, mientras la mesa no lo revisó; null si no hay (o con un back anterior).
export const normalizarIdentidadARevisar = (valor) => {
  if (!valor || typeof valor !== 'object' || Array.isArray(valor)) return null;
  const nombre = textoPlano(valor.nombre).trim();
  const apellido = textoPlano(valor.apellido).trim();
  return nombre || apellido ? { nombre, apellido } : null;
};

export const textoIdentidadARevisar = (identidad) => {
  const quien = [identidad?.apellido, identidad?.nombre].filter(Boolean).join(', ');
  return `Identidad a revisar: el DNI ya figuraba con otra persona y quien relevó cargó ${quien || 'otros datos'}. No bloquea el ingreso; la mesa lo revisa.`;
};

const normalizarDerivacion = (derivacion) => {
  if (!derivacion || typeof derivacion !== 'object' || derivacion.id == null) return null;
  const responsable = derivacion.responsable && typeof derivacion.responsable === 'object' ? derivacion.responsable : {};
  const grupo = derivacion.grupo && typeof derivacion.grupo === 'object' ? derivacion.grupo : {};
  return {
    id: derivacion.id,
    estado: textoPlano(derivacion.estado),
    plazas_pedidas: entero(derivacion.plazas_pedidas),
    vence_en: derivacion.vence_en || null,
    vencida: derivacion.vencida === true,
    derivada_en: derivacion.derivada_en || null,
    derivada_por: textoPlano(derivacion.derivada_por),
    caso: normalizarCaso(derivacion.caso),
    responsable: {
      nombre: textoPlano(responsable.nombre),
      apellido: textoPlano(responsable.apellido),
      dni: textoPlano(responsable.dni),
      identidad_a_revisar: normalizarIdentidadARevisar(responsable.identidad_a_revisar),
    },
    grupo: Object.fromEntries([...GRUPO, ...ASISTENCIA].map(([clave]) => [clave, entero(grupo[clave])])),
    necesidades: (Array.isArray(derivacion.necesidades) ? derivacion.necesidades : []).filter((n) => typeof n === 'string'),
    telefono: textoPlano(derivacion.telefono),
    observaciones: textoPlano(derivacion.observaciones).trim(),
    // Cambio 553: el edificio al que va la familia; `null` si no viene (un solo edificio o back anterior).
    edificio: normalizarEdificio(derivacion.edificio),
  };
};

// Lo único que la guardia ve de un caso ajeno (RU-9): si está en otra institución, el back no la nombra.
const normalizarCasoAbierto = (caso) => {
  if (!caso || typeof caso !== 'object' || caso.id == null) return null;
  return {
    id: caso.id,
    numero: textoPlano(caso.numero),
    familia: textoPlano(caso.familia).trim(),
    personas: entero(caso.personas),
    estado: textoPlano(caso.estado),
    estado_texto: textoPlano(caso.estado_texto).trim(),
    derivada_a: textoPlano(caso.derivada_a).trim(),
    derivada_a_otra: caso.derivada_a_otra === true,
    en_este_dispositivo: caso.en_este_dispositivo === true,
  };
};

// §13.2 → { resultado, dni, plazas_libres, mensaje, derivacion, alojada_aca, alojada_en, alojada_desde }.
export const normalizarBusqueda = (payload) => {
  const datos = payload && typeof payload === 'object' ? payload : {};
  return {
    resultado: textoPlano(datos.resultado),
    dni: textoPlano(datos.dni),
    plazas_libres: entero(datos.plazas_libres),
    mensaje: textoPlano(datos.mensaje).trim(),
    derivacion: normalizarDerivacion(datos.derivacion),
    alojada_aca: typeof datos.alojada_aca === 'boolean' ? datos.alojada_aca : null,
    alojada_en: textoPlano(datos.alojada_en),
    alojada_desde: datos.alojada_desde || null,
    // Cambio 532 (aditivas): `null` con un back que no las manda.
    puede_ingresar_igual: typeof datos.puede_ingresar_igual === 'boolean' ? datos.puede_ingresar_igual : null,
    puede_avisar_a_la_mesa: typeof datos.puede_avisar_a_la_mesa === 'boolean' ? datos.puede_avisar_a_la_mesa : null,
    // Cambio 553 (aditivas): la familia ya está derivada a OTRO edificio del dispositivo (con `SIN_DERIVACION`).
    derivada_a_otro_edificio: datos.derivada_a_otro_edificio === true,
    edificio_derivado: normalizarEdificio(datos.edificio_derivado),
    // Cambio 579 (aditivas): el caso que la familia ya tiene abierto (con `SIN_DERIVACION`); `null` si no hay
    // o con un back que no lo manda.
    caso_abierto: normalizarCasoAbierto(datos.caso_abierto),
    puede_ingresar_con_caso: datos.puede_ingresar_con_caso === true,
  };
};

// Lista de familias derivadas a la sede (GET dispositivos/{id}/derivaciones/): una lista simple, ya ordenada
// por vencimiento. Una fila sin `id` se descarta; cualquier otra cosa que no sea lista es lista vacía.
export const PRIORIDADES = { ALTA: ['Prioridad alta', 'danger'], MEDIA: ['Prioridad media', 'warning'], BAJA: ['Prioridad baja', 'gray'] };
export const normalizarListaDerivaciones = (payload) => (Array.isArray(payload) ? payload : [])
  .filter((fila) => fila && typeof fila === 'object' && fila.id != null)
  .map((fila) => ({
    id: fila.id,
    apellido: textoPlano(fila.apellido).trim(),
    personas: entero(fila.personas),
    caso_numero: textoPlano(fila.caso_numero),
    prioridad: textoPlano(fila.prioridad),
    vence_en: fila.vence_en || null,
    por_vencer: fila.por_vencer === true,
    edificio: normalizarEdificio(fila.edificio),
  }));

export const tituloDeFamilia = (fila) => (fila?.apellido ? `Familia ${fila.apellido}` : 'Familia sin apellido');
export const textoDePersonas = (n) => (n === 1 ? '1 persona' : `${n} personas`);

// Qué botones de M2-6 ofrece una búsqueda SIN_DERIVACION (§13.2): el back dice el alcance; la app solo
// suma las camas. Con un back que no manda las banderas (`null`) se ofrecen como antes.
// Con la familia derivada a otro edificio (Cambio 553) no se ofrece ninguna: «Avisar a la mesa» crearía un
// caso duplicado (el back lo rechaza con 400) y «Ingresar igual» también.
export const accionesSinDerivacion = (busqueda) => {
  if (busqueda?.derivada_a_otro_edificio === true) return { ingresar: false, avisar: false };
  // Con un caso abierto (Cambio 579) manda `puede_ingresar_con_caso`, que ya mira las camas: `puede_ingresar_igual`
  // solo dice el alcance y viene en `true` aunque la familia esté ingresada en otra institución.
  if (busqueda?.caso_abierto) {
    return { ingresar: busqueda.puede_ingresar_con_caso === true, avisar: busqueda.puede_avisar_a_la_mesa === true };
  }
  return {
    ingresar: busqueda?.puede_ingresar_igual !== false && (busqueda?.plazas_libres ?? 0) >= 1,
    avisar: busqueda?.puede_avisar_a_la_mesa !== false,
  };
};

// «Caso 2026-C-000184 · Familia Benítez · 7 personas» y cómo está, para la tarjeta del caso abierto.
export const resumenDelCasoAbierto = (caso) => [
  caso?.numero ? `Caso ${caso.numero}` : '', caso?.familia ? `Familia ${caso.familia}` : '',
  caso?.personas > 0 ? (caso.personas === 1 ? '1 persona' : `${caso.personas} personas`) : '',
].filter(Boolean).join(' · ');
export const situacionDelCasoAbierto = (caso) => [
  caso?.estado_texto, caso?.derivada_a || (caso?.derivada_a_otra ? 'Otra institución' : ''),
].filter(Boolean).join(' · ');

// Por qué no se ofrece ningún botón con un caso abierto.
export const TEXTO_CASO_EN_CURSO = 'El caso ya está en curso en otra institución: no se puede ingresar a la familia ni avisar a la mesa desde este dispositivo.';
export const TEXTO_CASO_SIN_ACCESO = 'Tu usuario no puede ingresar a la familia con este caso desde este dispositivo. Consultá con quien administra tu acceso.';
export const motivoSinAccionesConCaso = (caso) => (
  ['INGRESO_EN_CURSO', 'ALOJADO'].includes(caso?.estado) && !caso.en_este_dispositivo ? TEXTO_CASO_EN_CURSO : TEXTO_CASO_SIN_ACCESO);

// Lo que se confirma antes de mandar: lo que el back hace con cada estado (las mismas líneas que la web).
export const preguntaDelCasoAbierto = (accion, caso) => {
  const cancela = caso.estado === 'DERIVADO' ? ` La derivación a ${caso.derivada_a || 'otra institución'} se cancela.` : '';
  if (accion === 'avisar') return `El aviso se suma al caso ${caso.numero}: la mesa ve a la familia esperando en la puerta.${cancela}`;
  if (caso.estado === 'ALOJADO') {
    return `Las personas que llegaron se suman al caso ${caso.numero}. El ingreso vuelve a estar en curso para confirmar a las que faltan.`;
  }
  return `Se usa el caso ${caso.numero}, con las personas ya cargadas, y se reservan las camas libres que alcancen.${cancela}`;
};

export const textoDerivadaAOtroEdificio = (busqueda) => (busqueda?.mensaje
  || `La familia ya está derivada a ${busqueda?.edificio_derivado?.nombre ? `el edificio ${busqueda.edificio_derivado.nombre}` : 'otro edificio'} de este dispositivo.`);

// Qué pantalla sigue a una búsqueda (§13.2): 'derivacion' (PENDIENTE: aceptar o rechazar),
// 'integrantes' (ACEPTADA), 'sin_derivacion' o 'alojada'. Un resultado que no se entiende es
// 'desconocido' (se muestra el mensaje y nada más).
export const pasoDeBusqueda = (busqueda) => {
  if (busqueda?.resultado === 'DERIVACION' && busqueda.derivacion) {
    if (busqueda.derivacion.estado === 'ACEPTADA' && busqueda.derivacion.caso) return 'integrantes';
    if (busqueda.derivacion.estado === 'PENDIENTE') return 'derivacion';
  }
  if (busqueda?.resultado === 'SIN_DERIVACION') return 'sin_derivacion';
  if (busqueda?.resultado === 'ALOJADA') return 'alojada';
  return 'desconocido';
};

// «Rosa Benítez · DNI 30111222».
export const nombreDelResponsable = ({ nombre = '', apellido = '', dni = '' } = {}) => {
  const quien = [nombre, apellido].filter(Boolean).join(' ').trim() || 'Responsable sin nombre';
  return dni ? `${quien} · DNI ${dni}` : quien;
};

// «Menores (F): 2 · Menores (M): 3 · Adultos (F): 1 …», solo lo que no es 0.
// Con `responsable_aparte` las franjas son los acompañantes: el responsable va como una parte más.
export const resumenDelGrupo = (grupo = {}) => {
  const partes = GRUPO.filter(([clave]) => grupo[clave] > 0).map(([clave, titulo]) => `${titulo}: ${grupo[clave]}`);
  if (grupo.responsable_aparte === true) partes.push('Responsable: 1');
  return partes.length ? partes.join(' · ') : 'Sin detalle de personas';
};
export const resumenDeAsistencia = (grupo = {}) => ASISTENCIA
  .filter(([clave]) => grupo[clave] > 0).map(([clave, titulo]) => `${titulo}: ${grupo[clave]}`).join(' · ');

export const tituloDeNecesidad = (clave) => NECESIDADES[clave] || String(clave || '').replaceAll('_', ' ');

const ESTADOS_INTEGRANTE = {
  SIN_CONFIRMAR: ['Sin confirmar', 'gray'],
  CONFIRMADA: ['Confirmada', 'success'],
  EGRESADA: ['Egresada', 'info'],
};
export const estadoDeIntegrante = (estado) => {
  const valor = String(estado || '').toUpperCase();
  const [titulo, tono] = ESTADOS_INTEGRANTE[valor] || [valor ? valor.replaceAll('_', ' ').toLowerCase() : 'Sin estado', 'gray'];
  return { titulo, tono };
};

const personaDe = (valor) => (valor && typeof valor === 'object'
  ? {
    id: valor.id ?? null, nombre: textoPlano(valor.nombre), dni: textoPlano(valor.dni),
    ...(textoPlano(valor.codigo_sin_documento) ? { codigo_sin_documento: textoPlano(valor.codigo_sin_documento) } : {}),
  } : null);

const normalizarIntegrante = (fila) => {
  if (!fila || typeof fila !== 'object' || fila.n == null) return null;
  const responsable = personaDe(fila.responsable);
  const plaza = fila.plaza && typeof fila.plaza === 'object' ? fila.plaza : null;
  return {
    n: entero(fila.n),
    estado: textoPlano(fila.estado),
    ficha_completa: fila.ficha_completa === true,
    persona: personaDe(fila.persona),
    // Solo en la persona 1 (Cambio 520 del back): el responsable que cargó el caso, también sin confirmar.
    // `null` en las demás y con un back viejo, que no lo manda.
    responsable: responsable && (responsable.nombre || responsable.dni) ? responsable : null,
    plaza: plaza ? { id: plaza.id ?? null, codigo: textoPlano(plaza.codigo), nombre: textoPlano(plaza.nombre) } : null,
    parentesco: textoPlano(fila.parentesco),
    confirmada_en: fila.confirmada_en || null,
    egresado_en: fila.egresado_en || null,
    // Cambios 539 y 537 (aditivas): la clave de la fila y si «Quitar persona» corresponde.
    id: fila.id ?? null,
    puede_quitarse: fila.puede_quitarse === true,
    // Cambio 553 (aditiva): confirmada, sin egresar y de 18 años o más. Con un back anterior, `false`.
    es_adulto: fila.es_adulto === true,
    identidad_a_revisar: normalizarIdentidadARevisar(fila.identidad_a_revisar),
  };
};

// El número de la próxima persona que se suma: el mayor `n` de las filas + 1 (la numeración no se compacta:
// tras una baja hay huecos y `total_declarado + 1` mentiría). Sin filas cargadas, el contador + 1.
export const proximoNumero = ({ integrantes = [], total_declarado: total = 0 } = {}) => (
  integrantes.length ? Math.max(...integrantes.map((i) => i.n)) + 1 : (total || 0) + 1);

// Los adultos que se pueden elegir como adulto responsable de la persona `n`: los integrantes con `es_adulto`
// (Cambio 553), sin ella misma. Cada uno trae su `n` y el nombre con que se lo muestra.
export const adultosParaElegir = (integrantes = [], n = null) => (Array.isArray(integrantes) ? integrantes : [])
  .filter((i) => i?.es_adulto === true && String(i.n) !== String(n))
  .map((i) => ({ n: i.n, nombre: rotuloDeIntegrante(i).nombre }));

// Cómo se rotula una persona de la familia: la confirmada, con su nombre; la persona 1 sin confirmar,
// con el responsable que cargó el caso; si no, «Persona N». `dni`: el de quien se muestra, o ''.
export const rotuloDeIntegrante = (integrante) => {
  // Quien no tiene documento trae `codigo_sin_documento` (§19).
  const conCodigo = (rotulo, fuente) => (fuente?.codigo_sin_documento ? { ...rotulo, codigo: fuente.codigo_sin_documento } : rotulo);
  if (integrante?.persona?.nombre) {
    return conCodigo({ nombre: integrante.persona.nombre, dni: integrante.persona.dni || '', esResponsable: false }, integrante.persona);
  }
  const responsable = integrante?.responsable;
  if (responsable?.nombre || responsable?.dni) {
    return conCodigo({ nombre: `${responsable.nombre || `DNI ${responsable.dni}`} (responsable)`, dni: responsable.dni || '', esResponsable: true }, responsable);
  }
  return { nombre: `Persona ${integrante?.n ?? ''}`.trim(), dni: '', esResponsable: false };
};

// §13.5 (también el cuerpo de aceptar, §13.3, que trae `integrantes`). `derivacion_id`: la derivación
// vigente del ingreso (Cambio 477), que se manda en los cierres; null con el back viejo, que no la trae.
export const normalizarIntegrantes = (payload) => {
  const datos = payload && typeof payload === 'object' ? payload : {};
  const integrantes = (Array.isArray(datos.integrantes) ? datos.integrantes : []).map(normalizarIntegrante).filter(Boolean)
    .sort((a, b) => a.n - b.n);
  const caso = normalizarCaso(datos.caso);
  const total = datos.total_declarado != null ? entero(datos.total_declarado) : (caso?.total_declarado ?? integrantes.length);
  return {
    caso,
    integrantes,
    confirmadas: datos.confirmadas != null ? entero(datos.confirmadas) : integrantes.filter((i) => i.estado !== 'SIN_CONFIRMAR').length,
    total_declarado: total,
    declaradas_al_relevar: datos.declaradas_al_relevar != null ? entero(datos.declaradas_al_relevar) : total,
    con_ficha_incompleta: entero(datos.con_ficha_incompleta),
    derivacion_id: idDeDerivacion(datos.derivacion && typeof datos.derivacion === 'object' ? datos.derivacion.id : null),
  };
};

// ¿La familia ya está alojada o el caso cerrado? M2-3 se muestra en modo lectura (§13.1).
export const ESTADOS_LECTURA = ['ALOJADO', 'CERRADO'];
export const esSoloLectura = (caso) => ESTADOS_LECTURA.includes(caso?.estado);

// Qué cierre ofrece M2-3 según el contador (§13.5): 'alojar' (N de N), 'diferencia' (algunas),
// 'cancelar' (ninguna). null en modo lectura.
export const cierreDisponible = ({ caso, confirmadas, total_declarado: total } = {}) => {
  if (!caso || esSoloLectura(caso)) return null;
  if (total > 0 && confirmadas >= total) return 'alojar';
  if (confirmadas > 0) return 'diferencia';
  return 'cancelar';
};

// «1 de 7 confirmadas».
export const textoDelContador = ({ confirmadas = 0, total_declarado: total = 0 } = {}) => `${confirmadas} de ${total} confirmadas`;
// «Llegaron 8 sobre 7 declaradas», o null si no creció.
export const textoDeCrecimiento = ({ total_declarado: total = 0, declaradas_al_relevar: declaradas = 0 } = {}) => (
  total > declaradas ? `Llegaron ${total} sobre ${declaradas} declaradas al relevar` : null);

// ---- Router de recarga por `estado_actual` (§13.1) ----
// - 'derivacion': DERIVADO, la derivación sigue pendiente → se vuelve a buscar por el DNI (trae la
//   derivación vigente, que puede ser otra).
// - 'integrantes': INGRESO_EN_CURSO, o ALOJADO/CERRADO en modo lectura.
// - 'buscar': EN_GESTION, NUEVO o cualquier otro → el caso volvió a la mesa; buscar de nuevo.
export const destinoPorEstado = (estado) => {
  const valor = String(estado || '').toUpperCase();
  if (valor === 'DERIVADO') return 'derivacion';
  if (valor === 'INGRESO_EN_CURSO' || ESTADOS_LECTURA.includes(valor)) return 'integrantes';
  return 'buscar';
};

// ---- Validación de cliente ----
export const validarDni = (texto) => (isValidDni(texto) ? null : DNI_INVALIDO);

export const validarRechazo = ({ motivo, observacion } = {}) => {
  const errores = {};
  if (!MOTIVOS_RECHAZO.some((m) => m.valor === motivo)) errores.motivo = [FALTA_MOTIVO];
  if (motivo === 'OTRO' && !String(observacion || '').trim()) errores.observacion = [FALTA_OBSERVACION];
  return errores;
};

// ---- Errores ----
const detalleDe = (error) => {
  const detail = error?.payload && typeof error.payload === 'object' ? error.payload.detail : null;
  return typeof detail === 'string' && detail.trim() ? detail.trim() : null;
};

// 400 VALIDACION → { <campo>: [..], generales: [..] }. `non_field_errors` y lo que no es un campo de
// la pantalla van a `generales`.
export const erroresDeLlegada = (payload, campos = []) => {
  const errores = {};
  Object.entries(erroresDelServidor(payload)).forEach(([clave, mensajes]) => {
    if (campos.includes(clave)) errores[clave] = mensajes;
    else if (Array.isArray(mensajes)) errores.generales = [...(errores.generales || []), ...mensajes];
  });
  return errores;
};

// Por status y `code` (nunca por el texto). `tipo`:
// - obsoleto: el pedido era de otra sesión (se ignora).
// - sin_red: no salió (no hay conexión).
// - sesion: 401.  - sin_modulo: 403 SIN_MODULO (emergenciaApi ya pasó por verificarSinModulo).
// - conflicto: 409 con estado_actual → `destino` (destinoPorEstado) y `detail`.
// - uuid_en_uso: 409 UUID_EN_USO (agregar persona).
// - no_encontrado: 404 → recargar «mis dispositivos».
// - validacion: 400 VALIDACION → `errores` por campo (`campos`) y generales.
// - espera: 429 → `espera` en ms (Retry-After), o null.
// - reintentable: red, timeout, 5xx, página HTML del WAF → el pedido pudo haber llegado.
// - rechazo: cualquier otro.
export const clasificarErrorLlegada = (error, { campos = [] } = {}) => {
  const status = Number(error?.status || 0);
  const detalle = detalleDe(error);
  if (error?.obsoleto) return { tipo: 'obsoleto', mensaje: error.message };
  if (error?.code === 'SIN_RED') return { tipo: 'sin_red', mensaje: TEXTO_SIN_RED };
  if (status === 401) return { tipo: 'sesion', mensaje: TEXTO_SESION };
  if (esSinModulo(error)) {
    return { tipo: 'sin_modulo', mensaje: detalle || 'Tu usuario no admite familias en ningún dispositivo.', verificacion: error?.verificacionSinModulo ?? null };
  }
  if (esUuidEnUso(error)) return { tipo: 'uuid_en_uso', mensaje: TEXTO_UUID_EN_USO };
  if (esConflictoDeEstado(error)) {
    const estadoActual = error.payload.estado_actual;
    return { tipo: 'conflicto', mensaje: detalle || 'El caso cambió. Se recarga la pantalla.', estadoActual, destino: destinoPorEstado(estadoActual) };
  }
  if (status === 404 && !error?.unexpectedHtml) return { tipo: 'no_encontrado', mensaje: TEXTO_NO_ENCONTRADO };
  if (status === 400 && !error?.unexpectedHtml && error?.payload?.code === 'VALIDACION') {
    const errores = erroresDeLlegada(error.payload, campos);
    return { tipo: 'validacion', mensaje: detalle || 'El servidor rechazó el pedido.', errores: Object.keys(errores).length ? errores : { generales: [detalle || 'El servidor rechazó el pedido.'] } };
  }
  if (status === 429 && !error?.unexpectedHtml) {
    return { tipo: 'espera', mensaje: TEXTO_ESPERAR_ACCION, espera: Number(error?.retryAfter) > 0 ? Number(error.retryAfter) : null };
  }
  if (error?.network === true || error?.unexpectedHtml === true || !status || status >= 500 || status === 408 || status === 429) {
    return { tipo: 'reintentable', mensaje: TEXTO_REINTENTAR_LECTURA, espera: Number(error?.retryAfter) > 0 ? Number(error.retryAfter) : null };
  }
  return { tipo: 'rechazo', mensaje: detalle || error?.message || 'El servidor rechazó el pedido.' };
};

// ---- Sesión ----
// Cada pantalla abre su sesión al montarse: el usuario y el token de ese momento. Todo lo que pide
// sale con ese token, y una respuesta que llega con otra sesión ya abierta se descarta (`obsoleto`).
const crearError = (code, message, extra = {}) => Object.assign(new Error(message), { code, ...extra });
export const abrirSesion = async () => {
  const [user, token] = await Promise.all([getStoredBecasUser(), getBecasToken()]);
  if (user?.id == null || !token) throw crearError('SIN_SESION', 'No hay sesión iniciada.');
  return { owner: String(user.id), token };
};
const sigueLaSesion = async (sesion) => (await getBecasToken()) === sesion.token;

// Corre `pedido(opciones)` con el token y el tiempo máximo de la sesión, y descarta la respuesta (o el
// error) si la sesión cambió mientras tanto. Un error sale con `clasificacion`.
const conSesion = async (sesion, pedido, { timeoutMs, campos = [], exigeRed = true } = {}) => {
  if (!sesion?.token) throw Object.assign(errorObsoleto(), { clasificacion: { tipo: 'obsoleto', mensaje: 'Sin sesión.' } });
  if (exigeRed && !await hayConexion()) {
    throw crearError('SIN_RED', TEXTO_SIN_RED, { clasificacion: { tipo: 'sin_red', mensaje: TEXTO_SIN_RED } });
  }
  // Si ya entró otra persona, no sale nada: una acción de la sesión anterior no se manda (ni con su
  // propio token). Después de la respuesta se vuelve a mirar (una sesión que cambió en el medio).
  if (!await sigueLaSesion(sesion)) throw Object.assign(errorObsoleto(), { clasificacion: { tipo: 'obsoleto', mensaje: 'La sesión cambió.' } });
  let respuesta;
  try {
    respuesta = await pedido({ token: sesion.token, timeoutMs });
  } catch (error) {
    const obsoleto = error?.obsoleto || !await sigueLaSesion(sesion);
    const clasificacion = obsoleto ? { tipo: 'obsoleto', mensaje: 'La sesión cambió.' } : clasificarErrorLlegada(error, { campos });
    error.clasificacion = clasificacion;
    throw error;
  }
  if (!await sigueLaSesion(sesion)) throw Object.assign(errorObsoleto(), { clasificacion: { tipo: 'obsoleto', mensaje: 'La sesión cambió.' } });
  return respuesta;
};

// ---- Acciones ----
// §13.2. Valida el DNI antes de pedir nada (un 400 `dni` igual se muestra en el campo).
export const buscar = async (sesion, dispositivoId, dni) => {
  const limpio = clavePersona(dni);
  // Se valida lo escrito, no lo limpio: «9000141A» no es 9000141 (#1441). El código de quien no tiene documento vale.
  if (!esCodigo(dni) && validarDni(dni)) {
    throw crearError('VALIDACION_LOCAL', DNI_INVALIDO, { clasificacion: { tipo: 'validacion', mensaje: DNI_INVALIDO, errores: { dni: [DNI_INVALIDO] } } });
  }
  try {
    const payload = await conSesion(sesion, (op) => buscarFamilia(dispositivoId, limpio, op), { timeoutMs: LIMITES.lecturaMs, campos: ['dni'] });
    const busqueda = normalizarBusqueda(payload);
    // La familia ya tiene derivación (la del ingreso directo, o la mesa derivó el aviso) o está alojada:
    // un envío de la puerta de ese DNI que había quedado sin resultado ya no tiene a qué volver.
    if (['DERIVACION', 'ALOJADA'].includes(busqueda.resultado)) {
      await olvidarPuerta(sesion, dispositivoId, limpio).catch(() => {});
    }
    return busqueda;
  } catch (error) {
    // El 429 de acá es el tope de búsquedas por DNI (§13.2): se dice con ese texto.
    if (error.clasificacion?.tipo === 'espera') error.clasificacion.mensaje = TEXTO_ESPERAR;
    throw error;
  }
};

export const TEXTO_CASO_INCIERTO = 'No se pudo confirmar si quedó registrado. Buscá a la familia de nuevo para ver cómo está el caso.';
// §13.10.1. «Ingresar con este caso» y «Avisar a la mesa» sobre el caso abierto, solo con el DNI. No llevan
// `uuid_cliente`: si el resultado queda incierto no se reintenta, se busca de nuevo (mientras tanto la mesa pudo
// derivarla otra vez y un reenvío cancelaría esa derivación). Devuelve { caso, reservadas, faltantes }.
export const resolverCasoAbierto = async (sesion, dispositivoId, dni, accion) => {
  const limpio = clavePersona(dni);
  const pedido = accion === 'avisar' ? avisarConCaso : ingresarConCaso;
  try {
    const payload = await conSesion(sesion, (op) => pedido(dispositivoId, limpio, op), { timeoutMs: LIMITES.accionMs, campos: ['plazas'] });
    // Un envío de la puerta de ese DNI que había quedado sin resultado ya no tiene a qué volver.
    await olvidarPuerta(sesion, dispositivoId, limpio).catch(() => {});
    return { caso: normalizarCaso(payload?.caso), reservadas: entero(payload?.reservadas), faltantes: entero(payload?.faltantes) };
  } catch (error) {
    if (error.clasificacion?.tipo === 'reintentable') error.clasificacion.mensaje = TEXTO_CASO_INCIERTO;
    if (error.clasificacion?.tipo === 'espera') error.clasificacion.mensaje = TEXTO_ESPERAR;
    throw error;
  }
};

const crearUuid = () => String(Crypto.randomUUID()).toLowerCase();

// ¿Sigue incierta la acción después de este error? Un transitorio (red, timeout, 5xx, WAF) la deja
// incierta: el pedido pudo haber llegado. Una respuesta del back sobre el estado (400, 409, 404) dice
// en qué quedó y la destraba. Lo demás (sin red, 401, 403, 429, otro rechazo) no dice nada del pedido
// anterior: queda como estaba.
const PRUEBAN_ESTADO = ['validacion', 'conflicto', 'no_encontrado'];
const sigueIncierto = (tipo, previo) => tipo === 'reintentable' || (previo && !PRUEBAN_ESTADO.includes(tipo));

// La lista de familias derivadas a la sede (GET dispositivos/{id}/derivaciones/). Devuelve { filas, falla }: una lista
// vacía es `filas: []` sin falla (solo el buscador); una falla de lectura (5xx, timeout, red, página HTML) es
// `falla: { mensaje }` para ofrecer «Reintentar». Sin red, sin módulo, 404, sesión vencida o sesión cambiada no son
// una falla de la lista: la pantalla ya lo dice por su cuenta (banner, 403 del buscador) y queda solo el buscador.
export const cargarDerivaciones = async (sesion, dispositivoId) => {
  try {
    const payload = await conSesion(sesion, (op) => getDerivacionesDispositivo(dispositivoId, op), { timeoutMs: LIMITES.lecturaMs });
    return { filas: normalizarListaDerivaciones(payload), falla: null };
  } catch (error) {
    const tipo = error?.clasificacion?.tipo;
    if (tipo === 'reintentable' || tipo === 'rechazo') return { filas: [], falla: { mensaje: TEXTO_REINTENTAR_LECTURA } };
    return { filas: [], falla: null };
  }
};

// Al tocar una fila: la derivación completa (GET derivaciones/{id}/), con la misma forma que la búsqueda por DNI.
// `identidad_a_revisar` llega siempre null por este camino: es «sin dato», la pantalla no dice nada de eso.
// `plazas_libres` queda en null: el detalle no lo trae, y el del dispositivo queda viejo tras aceptar una familia.
// - 200 con la derivación pendiente → { busqueda }.
// - 404 (JSON o página HTML) y 200 que ya no es PENDIENTE → error 'no_encontrado'; 409 → 'conflicto' (con el detail).
// Todo error sale con `clasificacion`; el de sesión cambiada ('obsoleto') se relanza tal cual.
export const cargarDetalleDerivacion = async (sesion, fila) => {
  try {
    const payload = await conSesion(sesion, (op) => getDerivacionDetalle(fila.id, op), { timeoutMs: LIMITES.lecturaMs });
    const derivacion = normalizarDerivacion(payload);
    if (!derivacion || derivacion.estado !== 'PENDIENTE') {
      throw crearError('NO_PENDIENTE', TEXTO_NO_DISPONIBLE, { clasificacion: { tipo: 'no_encontrado', mensaje: TEXTO_NO_DISPONIBLE } });
    }
    return { busqueda: { resultado: 'DERIVACION', dni: '', plazas_libres: null, mensaje: '', derivacion } };
  } catch (error) {
    if (error?.clasificacion?.tipo === 'obsoleto') throw error;
    if (Number(error?.status) === 404) {
      throw Object.assign(error, { clasificacion: { tipo: 'no_encontrado', mensaje: TEXTO_NO_DISPONIBLE } });
    }
    throw error;
  }
};

// §13.3. Aceptar NO es idempotente. `incierto`: un intento anterior de esta pantalla salió sin que se
// supiera si llegó. Devuelve:
// - { resultado: 'aceptada', caso, reservadas, faltantes, mensaje, integrantes } con el 200;
// - { resultado: 'ya_aceptada', caso: { id }, mensaje } con un 409 INGRESO_EN_CURSO tras un intento
//   incierto: el primero llegó (o otra guardia la aceptó): es lo mismo que el 200, se sigue a los
//   integrantes.
// Cualquier otro error sale con `clasificacion`; los transitorios con `incierto: true`.
export const aceptar = async (sesion, derivacion, { incierto = false } = {}) => {
  try {
    const payload = await conSesion(sesion, (op) => aceptarDerivacion(derivacion.id, { uuid_cliente: crearUuid() }, op),
      { timeoutMs: LIMITES.accionMs, campos: ['plazas'] });
    const datos = normalizarIntegrantes(payload);
    return {
      resultado: 'aceptada',
      caso: datos.caso || derivacion.caso,
      reservadas: entero(payload?.reservadas),
      faltantes: entero(payload?.faltantes),
      mensaje: textoPlano(payload?.mensaje).trim(),
      integrantes: datos,
    };
  } catch (error) {
    const c = error.clasificacion;
    if (incierto && c?.tipo === 'conflicto' && c.estadoActual === 'INGRESO_EN_CURSO') {
      return { resultado: 'ya_aceptada', caso: derivacion.caso, mensaje: TEXTO_ACEPTADA_ANTES, detalle: c.mensaje };
    }
    if (c?.tipo === 'reintentable') c.mensaje = TEXTO_ACEPTAR_INCIERTO;
    error.incierto = sigueIncierto(c?.tipo, incierto);
    throw error;
  }
};

// §13.4. Rechazar tampoco es idempotente: tras un intento incierto, el 409 con el caso de vuelta en la
// mesa (EN_GESTION o NUEVO) es «se hizo». Devuelve { resultado: 'rechazada' | 'ya_rechazada', caso_estado }.
export const rechazar = async (sesion, derivacion, { motivo, observacion } = {}, { incierto = false } = {}) => {
  const errores = validarRechazo({ motivo, observacion });
  if (Object.keys(errores).length) {
    throw crearError('VALIDACION_LOCAL', 'Hay datos para corregir.', { clasificacion: { tipo: 'validacion', mensaje: 'Corregí lo marcado.', errores } });
  }
  try {
    const payload = await conSesion(sesion, (op) => rechazarDerivacion(derivacion.id, { motivo, observacion }, op),
      { timeoutMs: LIMITES.accionMs, campos: ['motivo', 'observacion'] });
    return { resultado: 'rechazada', caso_estado: textoPlano(payload?.caso_estado) || 'EN_GESTION' };
  } catch (error) {
    const c = error.clasificacion;
    if (incierto && c?.tipo === 'conflicto' && c.destino === 'buscar') {
      return { resultado: 'ya_rechazada', caso_estado: c.estadoActual, mensaje: TEXTO_RECHAZADA_ANTES, detalle: c.mensaje };
    }
    if (c?.tipo === 'reintentable') c.mensaje = TEXTO_RECHAZAR_INCIERTO;
    error.incierto = sigueIncierto(c?.tipo, incierto);
    throw error;
  }
};

// §13.5.
export const cargarIntegrantes = async (sesion, casoId) => normalizarIntegrantes(
  await conSesion(sesion, (op) => getIntegrantes(casoId, op), { timeoutMs: LIMITES.lecturaMs }));

// «Agregar persona» (§13.5): idempotente por `uuid_cliente`. El uuid nace al mandar y se guarda en
// AsyncStorage (por usuario y caso) hasta saber el resultado, como la recepción abierta de M3: volver,
// re-entrar, la recarga del router o cerrar la app no lo cambian, y el reintento con el mismo uuid
// devuelve la misma fila (no suma una persona fantasma).
// - Se olvida con 2xx y con las respuestas que dicen en qué quedó: 400 VALIDACION, 404 y 409.
// - Se conserva con red, timeout, 5xx, página del WAF, 429, 403 y 401: el pedido pudo haber llegado.
const CLAVE_AGREGAR = 'emergencia_llegadas_agregar';
const claveAgregar = (owner) => `${CLAVE_AGREGAR}:${owner}`;
let colaAgregar = Promise.resolve();
const enOrdenAgregar = (tarea) => {
  const resultado = colaAgregar.then(tarea, tarea);
  colaAgregar = resultado.catch(() => {});
  return resultado;
};
const leerAgregar = async (owner) => {
  try {
    const crudo = await AsyncStorage.getItem(claveAgregar(owner));
    const valor = crudo ? JSON.parse(crudo) : {};
    return valor && typeof valor === 'object' && !Array.isArray(valor) ? valor : {};
  } catch {
    return {};
  }
};
const modificarAgregar = (owner, cambio) => enOrdenAgregar(async () => {
  const todas = await leerAgregar(owner);
  const resultado = cambio(todas);
  if (Object.keys(todas).length) await AsyncStorage.setItem(claveAgregar(owner), JSON.stringify(todas));
  else await AsyncStorage.removeItem(claveAgregar(owner));
  return resultado;
});

// El uuid de un «Agregar persona» sin resultado en este caso, o null.
export const agregarPendiente = async (sesion, casoId) => {
  if (!sesion?.owner) return null;
  const todas = await enOrdenAgregar(() => leerAgregar(sesion.owner));
  return typeof todas[String(casoId)] === 'string' ? todas[String(casoId)] : null;
};

// Se olvida el pendiente de un caso que ya no admite altas (la familia alojada o el caso cerrado).
export const olvidarAgregarPendiente = async (sesion, casoId) => {
  if (!sesion?.owner) return;
  await modificarAgregar(sesion.owner, (todas) => { delete todas[String(casoId)]; });
};

const RESUELVEN_AGREGAR = ['validacion', 'no_encontrado', 'conflicto', 'uuid_en_uso'];

export const agregarPersona = async (sesion, casoId) => {
  const id = String(casoId);
  const uuid = await modificarAgregar(sesion.owner, (todas) => {
    if (typeof todas[id] !== 'string') todas[id] = crearUuid();
    return todas[id];
  });
  const olvidar = () => modificarAgregar(sesion.owner, (todas) => { if (todas[id] === uuid) delete todas[id]; });
  try {
    const payload = await conSesion(sesion, (op) => agregarIntegrante(casoId, { uuid_cliente: uuid }, op),
      { timeoutMs: LIMITES.accionMs });
    await olvidar();
    return { integrante: normalizarIntegrante(payload?.integrante), total_declarado: entero(payload?.total_declarado), uuid };
  } catch (error) {
    const tipo = error.clasificacion?.tipo;
    if (RESUELVEN_AGREGAR.includes(tipo)) await olvidar();
    if (tipo === 'reintentable') error.clasificacion.mensaje = TEXTO_AGREGAR_INCIERTO;
    error.uuid = uuid;
    throw error;
  }
};

// «Quitar persona» (§13.5): sin uuid. Repetirla con el mismo `id` es seguro (200 con `ya_estaba_quitada`).
export const quitarPersona = async (sesion, casoId, integrante) => {
  let payload;
  try {
    payload = await conSesion(sesion, (op) => quitarIntegrante(casoId, integrante.n, { id: integrante.id }, op),
      { timeoutMs: LIMITES.accionMs, campos: ['orden'] });
  } catch (error) {
    // 400 `orden` (§13.5): el mensaje del back dice por qué no se puede quitar; se muestra tal cual.
    const orden = error?.status === 400 && error?.payload && typeof error.payload === 'object' ? error.payload.orden : null;
    const mensaje = (Array.isArray(orden) ? orden : [orden]).find((m) => typeof m === 'string' && m.trim());
    if (mensaje && error.clasificacion && ['validacion', 'rechazo'].includes(error.clasificacion.tipo)) {
      error.clasificacion = { tipo: 'rechazo', mensaje: mensaje.trim() };
    }
    throw error;
  }
  return { n: entero(payload?.n ?? integrante.n), total_declarado: entero(payload?.total_declarado), ya_estaba_quitada: payload?.ya_estaba_quitada === true };
};

// ---- Parte 2: una persona y su ficha (§13.6), el mapa de camas (§13.7) y confirmar (§13.8) ----

export const TEXTO_CONFIRMAR_INCIERTO = 'No se pudo saber si la persona quedó confirmada. «Reintentar confirmar» manda el mismo pedido: si ya había llegado, no la confirma dos veces ni toma otra cama.';
export const TEXTO_FICHA_INCIERTA = 'No se pudo saber si la ficha se guardó. «Reintentar» manda lo mismo: guardarla dos veces no cambia nada.';
export const TEXTO_PERSONA_NO_ENCONTRADA = 'Esa persona ya no está en la familia, o el caso ya no es de tu dispositivo. Se vuelven a cargar los integrantes.';

// La fila de §13.6: la de §13.5 más `ficha` (el Formulario 2 guardado, `{}` sin confirmar) y
// `secciones_incompletas`.
export const normalizarPersona = (payload) => {
  const fila = normalizarIntegrante(payload);
  if (!fila) return null;
  const ficha = payload.ficha && typeof payload.ficha === 'object' && !Array.isArray(payload.ficha) ? payload.ficha : {};
  return {
    ...fila,
    ficha,
    secciones_incompletas: (Array.isArray(payload.secciones_incompletas) ? payload.secciones_incompletas : [])
      .filter((s) => typeof s === 'string'),
  };
};

// §13.7. La app mira solo `elegible` para dejar elegir; `estado` da el texto propio.
const ESTADOS_CAMA = {
  RESERVADA_FAMILIA: ['Reservada para esta familia', 'warning'],
  LIBRE: ['Libre', 'success'],
  OCUPADA: ['Ocupada', 'gray'],
  FUERA_SERVICIO: ['Fuera de servicio', 'danger'],
  RESERVADA: ['Reservada para otra persona', 'gray'],
};
export const estadoDeCama = (estado) => {
  const [titulo, tono] = ESTADOS_CAMA[String(estado || '').toUpperCase()] || ['No disponible', 'gray'];
  return { titulo, tono };
};

export const normalizarMapa = (payload) => {
  const datos = payload && typeof payload === 'object' ? payload : {};
  const sectores = (Array.isArray(datos.sectores) ? datos.sectores : []).map((item) => {
    if (!item || typeof item !== 'object' || !item.sector || item.sector.id == null) return null;
    const plazas = (Array.isArray(item.plazas) ? item.plazas : []).filter((p) => p && p.id != null).map((p) => ({
      id: p.id,
      codigo: textoPlano(p.codigo) || String(p.id),
      nombre: textoPlano(p.nombre) || textoPlano(p.codigo) || `Cama ${p.id}`,
      estado: textoPlano(p.estado),
      elegible: p.elegible === true,
      detalle: textoPlano(p.detalle).trim(),
    }));
    return {
      sector: { id: item.sector.id, nombre: textoPlano(item.sector.nombre) || `Sector ${item.sector.id}`, perfil: textoPlano(item.sector.perfil),
        // Cambio 553: el edificio del sector; `null` si no viene.
        edificio: normalizarEdificio(item.sector.edificio) },
      plazas,
      total: item.total != null ? entero(item.total) : plazas.length,
      libres: entero(item.libres),
      reservadas_familia: entero(item.reservadas_familia),
    };
  }).filter(Boolean);
  return { caso: datos.caso ?? null, sectores };
};

export const camasElegibles = (mapa) => (mapa?.sectores || []).flatMap((s) => s.plazas.filter((p) => p.elegible));
export const buscarCama = (mapa, id) => (id == null ? null
  : (mapa?.sectores || []).flatMap((s) => s.plazas).find((p) => String(p.id) === String(id)) || null);

// La cama que se propone (§13.7): la primera guardada para esta familia, en el orden del mapa (sectores
// por nombre, camas por código). Sin ninguna (la persona se agregó, o ya se usaron todas), ninguna: la
// guardia elige una libre.
export const camaPorDefecto = (mapa) => (mapa?.sectores || []).flatMap((s) => s.plazas)
  .find((p) => p.elegible && p.estado === 'RESERVADA_FAMILIA') || null;

// ¿Sigue sirviendo la cama elegida con este mapa? Si no, la que se propone en su lugar (o null).
export const revisarCama = (mapa, plazaId) => {
  const actual = buscarCama(mapa, plazaId);
  if (actual?.elegible) return { plaza: actual, cambio: false };
  return { plaza: camaPorDefecto(mapa), cambio: plazaId != null, anterior: actual };
};

// §13.6.
export const cargarPersona = async (sesion, casoId, n) => {
  const persona = normalizarPersona(await conSesion(sesion, (op) => getIntegrante(casoId, n, op), { timeoutMs: LIMITES.lecturaMs }));
  if (!persona) {
    throw crearError('RESPUESTA', 'El servidor no devolvió a la persona.', { clasificacion: { tipo: 'rechazo', mensaje: 'El servidor no devolvió a la persona. Probá de nuevo.' } });
  }
  return persona;
};

// §13.7.
export const cargarCamas = async (sesion, dispositivoId, casoId) => normalizarMapa(
  await conSesion(sesion, (op) => getPlazas(dispositivoId, casoId, op), { timeoutMs: LIMITES.lecturaMs }));

// Los campos del 400 de confirmar y completar que van a un campo de la pantalla: los de la ficha (con
// su nombre plano), `plaza`, y el «sin datos» de cada sección. `orden` y lo demás van a generales.
const CAMPOS_PERSONA = [...CAMPOS_FICHA, 'plaza', ...SECCIONES_OPCIONALES.map((s) => `${s}_sin_datos`)];

// «Confirmar persona» (§13.8): idempotente por `uuid_cliente`. Como «Agregar persona», el uuid nace al
// mandar y se guarda en AsyncStorage por usuario, caso y persona hasta saber el resultado: volver,
// re-entrar, la recarga del router o cerrar la app no lo cambian, y el reintento con el mismo uuid
// devuelve la misma fila (no confirma dos veces ni toma otra cama, aunque se haya elegido otra).
// - Se olvida con 2xx y con las respuestas que dicen en qué quedó: 400 VALIDACION (la persona no se
//   confirmó: el reenvío con el mismo uuid habría dado 200), 404 y 409 (otra guardia la confirmó, o el
//   caso ya no está en curso).
// - Se conserva con red, timeout, 5xx, página del WAF, 429, 403 y 401: el pedido pudo haber llegado.
const CLAVE_CONFIRMAR = 'emergencia_llegadas_confirmar';
const claveConfirmar = (owner) => `${CLAVE_CONFIRMAR}:${owner}`;
const idPersona = (casoId, n) => `${casoId}:${n}`;
const leerMapa = async (clave) => {
  try {
    const crudo = await AsyncStorage.getItem(clave);
    const valor = crudo ? JSON.parse(crudo) : {};
    return valor && typeof valor === 'object' && !Array.isArray(valor) ? valor : {};
  } catch {
    return {};
  }
};
const modificarMapa = (clave, cambio) => enOrdenGuardado(async () => {
  const todas = await leerMapa(clave);
  const resultado = cambio(todas);
  if (Object.keys(todas).length) await AsyncStorage.setItem(clave, JSON.stringify(todas));
  else await AsyncStorage.removeItem(clave);
  return resultado;
});

// El uuid de un «Confirmar persona» sin resultado para esa persona, o null.
export const confirmarPendiente = async (sesion, casoId, n) => {
  if (!sesion?.owner) return null;
  const todas = await enOrdenGuardado(() => leerMapa(claveConfirmar(sesion.owner)));
  const uuid = todas[idPersona(casoId, n)];
  return typeof uuid === 'string' ? uuid : null;
};

// Se olvida cuando el servidor ya muestra a la persona confirmada (el pendiente ya no tiene a qué volver).
export const olvidarConfirmarPendiente = async (sesion, casoId, n) => {
  if (!sesion?.owner) return;
  await modificarMapa(claveConfirmar(sesion.owner), (todas) => { delete todas[idPersona(casoId, n)]; });
};

const RESUELVEN_CONFIRMAR = ['validacion', 'no_encontrado', 'conflicto', 'uuid_en_uso'];

// `plano`: la ficha aplanada de la pantalla (utils/fichaEmergencia); se manda anidada, con las ocho
// secciones (las 4 a 8 solo con lo que se haya cargado). Devuelve
// { integrante, confirmadas, total_declarado, reserva_liberada, uuid, otraCama } — `otraCama` es la
// cama con la que el servidor dice que quedó, si no es la elegida (el reenvío de un envío anterior que
// había llegado con otra): la pantalla lo avisa.
export const confirmarPersona = async (sesion, casoId, n, { plano, plazaId } = {}) => {
  const id = idPersona(casoId, n);
  const clave = claveConfirmar(sesion.owner);
  let nuevo = false;
  const uuid = await modificarMapa(clave, (todas) => {
    if (typeof todas[id] !== 'string') {
      todas[id] = crearUuid();
      nuevo = true;
    }
    return todas[id];
  });
  const olvidar = () => modificarMapa(clave, (todas) => { if (todas[id] === uuid) delete todas[id]; });
  try {
    const payload = await conSesion(sesion, (op) => confirmarIntegrante(casoId, n,
      { uuid_cliente: uuid, plaza_id: plazaId, ficha: fichaDesdePlano(plano) }, op),
    { timeoutMs: LIMITES.accionMs, campos: CAMPOS_PERSONA });
    await olvidar();
    const integrante = normalizarIntegrante(payload?.integrante);
    const otraCama = integrante?.plaza && String(integrante.plaza.id) !== String(plazaId) ? integrante.plaza : null;
    return {
      integrante,
      confirmadas: entero(payload?.confirmadas),
      total_declarado: entero(payload?.total_declarado),
      reserva_liberada: payload?.reserva_liberada === true,
      uuid,
      otraCama,
    };
  } catch (error) {
    const tipo = error.clasificacion?.tipo;
    // Sin red no salió nada: un uuid recién nacido no queda como pendiente (uno de antes, sí).
    if (RESUELVEN_CONFIRMAR.includes(tipo) || (tipo === 'sin_red' && nuevo)) await olvidar();
    if (tipo === 'reintentable') error.clasificacion.mensaje = TEXTO_CONFIRMAR_INCIERTO;
    error.uuid = uuid;
    throw error;
  }
};

// «Completar la ficha» (§13.6): las secciones 4 a 8 de `secciones` (las que cambiaron). Es un reemplazo
// por sección: repetirlo deja lo mismo, así que tras un corte se reintenta igual, sin uuid.
// Devuelve { ficha_completa, secciones_incompletas }.
export const completarFicha = async (sesion, casoId, n, { plano, secciones = SECCIONES_OPCIONALES } = {}) => {
  const validas = secciones.filter((s) => SECCIONES_OPCIONALES.includes(s));
  try {
    const payload = await conSesion(sesion, (op) => completarFichaIntegrante(casoId, n, { ficha: fichaDesdePlano(plano, validas) }, op),
      { timeoutMs: LIMITES.accionMs, campos: CAMPOS_PERSONA });
    return {
      ficha_completa: payload?.ficha_completa === true,
      secciones_incompletas: (Array.isArray(payload?.secciones_incompletas) ? payload.secciones_incompletas : []).filter((s) => typeof s === 'string'),
    };
  } catch (error) {
    if (error.clasificacion?.tipo === 'reintentable') error.clasificacion.mensaje = TEXTO_FICHA_INCIERTA;
    throw error;
  }
};

// ---- Borrador de la ficha en curso ----
// La ficha es larga y la familia está en la puerta: lo tipeado se guarda en el teléfono (AsyncStorage,
// por usuario, caso y persona) para no perderlo si la guardia vuelve atrás, el router recarga por un
// 409 o se cierra la app. NO es una lectura guardada (sin red la pantalla igual se bloquea) ni una
// cola: solo lo que la guardia escribió y todavía no se mandó con éxito. Se borra al confirmar o
// guardar, cuando el servidor dice que ya no aplica (404, 409, 403, la persona ya confirmada para un
// borrador de confirmación), con el logout y al abrir el módulo con otro usuario
// (`emergenciaLimpieza`), y vence a las 48 h.
// - 'confirmar': el plano entero y la cama (la persona no tiene ficha en el servidor que pisar).
// - 'completar': SOLO las secciones tocadas y su `base` (utils/fichaEmergencia `borradorDeCompletar`):
//   al recuperarlas se ponen sobre la ficha de ahora del servidor (`recuperarSobre`).
const claveBorrador = (owner) => `${PREFIJO_BORRADOR_FICHA}${owner}`;
export { VIDA_BORRADOR_MS };

const vigente = (borrador, modo) => !!borrador && typeof borrador === 'object' && borrador.modo === modo
  && Date.now() - Number(borrador.guardado_en || 0) < VIDA_BORRADOR_MS
  && (modo === 'confirmar' ? !!borrador.plano && typeof borrador.plano === 'object'
    : !!borrador.secciones && typeof borrador.secciones === 'object');

export const guardarBorradorFicha = async (sesion, casoId, n, { modo, plano, plazaId = null, secciones, base }) => {
  if (!sesion?.owner) return;
  await modificarMapa(claveBorrador(sesion.owner), (todas) => {
    Object.keys(todas).forEach((k) => { if (!(Date.now() - Number(todas[k]?.guardado_en || 0) < VIDA_BORRADOR_MS)) delete todas[k]; });
    const id = idPersona(casoId, n);
    if (modo === 'completar') {
      // Nada tocado respecto de la ficha del servidor: no hay borrador.
      if (!secciones || !Object.keys(secciones).length) delete todas[id];
      else todas[id] = { modo, secciones, base: base || {}, guardado_en: Date.now() };
    } else {
      todas[id] = { modo, plano, plaza_id: plazaId, guardado_en: Date.now() };
    }
  });
};

// El borrador de esa persona si es del mismo modo y no venció; si no, null (y el que no sirve se borra).
// 'confirmar' → { plano, plazaId }; 'completar' → { secciones, base }.
export const leerBorradorFicha = async (sesion, casoId, n, modo) => {
  if (!sesion?.owner) return null;
  const id = idPersona(casoId, n);
  return modificarMapa(claveBorrador(sesion.owner), (todas) => {
    const borrador = todas[id];
    if (!vigente(borrador, modo)) {
      delete todas[id];
      return null;
    }
    return modo === 'confirmar' ? { plano: borrador.plano, plazaId: borrador.plaza_id ?? null }
      : { secciones: borrador.secciones, base: borrador.base || {} };
  });
};

export const borrarBorradorFicha = async (sesion, casoId, n) => {
  if (!sesion?.owner) return;
  await modificarMapa(claveBorrador(sesion.owner), (todas) => { delete todas[idPersona(casoId, n)]; });
};

// ---- Parte 3: cerrar el ingreso (§13.9) ----
// Alojar, cerrar con diferencia y cancelar NO son idempotentes (no llevan uuid): como aceptar y
// rechazar, si un envío queda incierto (red, timeout, 5xx, WAF) el reintento que recibe 409 con el
// estado que esa acción produce es «se hizo» —o lo hizo otra guardia: el `detail` del servidor lo dice—.
// - Alojar y diferencia producen ALOJADO (o CERRADO si ya no quedaba nadie con estadía abierta).
// - Cancelar produce EN_GESTION (o NUEVO si era un ingreso directo).
// Sin intento incierto, un 409 es un conflicto común: el router recarga por `estado_actual`.
//
// La derivación vista (Cambio 477): los tres mandan `derivacion`, el id que trajo integrantes al abrir la
// pantalla (el mismo en el primer envío y en cada reintento). Si ya no es la vigente, el back responde 409
// sin escribir, con el `detail` «El ingreso del caso … cambió…» y el estado de hoy; ese chequeo va antes
// que el de estado. El 409 no trae `code` y la app no compara el `detail`: sale como cualquier conflicto y
// el router decide por `destino` (el de `estado_actual`, §13.1).
// Supuesto (back actual): en alojar y diferencia ese 409 no puede venir con ALOJADO/CERRADO —no hay reabrir
// un ingreso alojado ni desconfirmar personas—, así que tras un incierto ALOJADO sigue siendo «se hizo».
// Ventana de rollback: si la app recibió un id (back nuevo) y el back vuelve a la versión vieja, el campo se
// ignora y el reintento de cancelar sale sin la relectura (como cualquier cierre sin uuid de antes).

export const MAX_AULA = 80;
export const MAX_TARJETA = 40;
export const MAX_MOTIVO_CANCELAR = 200;

// §13.9, en el orden del contrato (los rótulos son los del back, `MotivoDiferencia`).
export const MOTIVOS_DIFERENCIA = [
  { valor: 'QUEDO_CON_FAMILIARES', titulo: 'Quedó con familiares' },
  { valor: 'NO_LLEGO', titulo: 'No llegó al centro' },
  { valor: 'DERIVADO_A_SALUD', titulo: 'Derivado a salud' },
  { valor: 'OTRO', titulo: 'Otro (también: no sabe su número de DNI)' },
];

export const FALTA_MOTIVO_DIFERENCIA = 'Elegí por qué llegaron menos personas.';
export const FALTA_MOTIVO_CANCELAR = 'Contá por qué se cancela el ingreso.';
export const FALTA_TARJETA = 'Indicá el número de la tarjeta familiar entregada.';
export const largo = (maximo) => `Hasta ${maximo} caracteres.`;

export const TEXTO_ALOJAR_INCIERTO = 'No se pudo saber si la familia quedó alojada. «Reintentar» lo vuelve a mandar: si ya había llegado, el caso figura alojado y se muestra en lectura.';
export const TEXTO_DIFERENCIA_INCIERTA = 'No se pudo saber si el ingreso se cerró. «Reintentar» lo vuelve a mandar: si ya había llegado, el caso figura alojado y se muestra en lectura.';
export const TEXTO_CANCELAR_INCIERTO = 'No se pudo saber si el ingreso se canceló. «Reintentar» lo vuelve a mandar: si ya había llegado, el caso figura de vuelta en la mesa.';
export const TEXTO_YA_ALOJADA = 'La familia ya figura alojada: se muestra en lectura.';
export const NOTA_REVISAR_ALOJAMIENTO = 'Revisá los datos de alojamiento en la ficha: si lo cerró otra guardia, lo que cargaste acá no se guardó.';
export const TEXTO_CONFIRMAR_REENVIO_CANCELAR = 'No sabemos si la cancelación llegó. El ingreso figura en curso, sin nadie confirmado. ¿Cancelarlo?';
export const TEXTO_INGRESO_CAMBIO = 'El ingreso cambió mientras tanto (el caso volvió a entrar o ya hay personas confirmadas): no se vuelve a cancelar. Revisá los integrantes.';
export const TEXTO_DERIVACION_CAMBIO = 'El ingreso cambió: la derivación que viste ya no es la vigente. Recargá la pantalla.';
export const TEXTO_REINTENTO_OTRO_INGRESO = 'Este reintento no hizo nada: el ingreso anterior ya terminó y ahora hay otro.';
export const TEXTO_YA_CANCELADO = 'El ingreso ya figura cancelado: el caso está de vuelta en la mesa.';

const texto = (valor) => String(valor ?? '').trim();
const agregarError = (errores, campo, mensaje) => { errores[campo] = [...(errores[campo] || []), mensaje]; };

// Las mismas reglas que el servicio del back (emergencia_cierre): ayudan antes de mandar; el back decide.
export const validarAlojar = ({ aula, tarjeta_entregada: entregada, tarjeta_numero: numero } = {}) => {
  const errores = {};
  if (texto(aula).length > MAX_AULA) agregarError(errores, 'aula', largo(MAX_AULA));
  if (entregada === true && !texto(numero)) agregarError(errores, 'tarjeta_numero', FALTA_TARJETA);
  if (entregada === true && texto(numero).length > MAX_TARJETA) agregarError(errores, 'tarjeta_numero', largo(MAX_TARJETA));
  return errores;
};
export const validarDiferencia = ({ motivo, observacion } = {}) => {
  const errores = {};
  if (!MOTIVOS_DIFERENCIA.some((m) => m.valor === motivo)) agregarError(errores, 'motivo', FALTA_MOTIVO_DIFERENCIA);
  if (motivo === 'OTRO' && !texto(observacion)) agregarError(errores, 'observacion', FALTA_OBSERVACION);
  if (texto(observacion).length > MAX_OBSERVACION) agregarError(errores, 'observacion', largo(MAX_OBSERVACION));
  return errores;
};
export const validarCancelar = ({ motivo } = {}) => {
  const errores = {};
  if (!texto(motivo)) agregarError(errores, 'motivo', FALTA_MOTIVO_CANCELAR);
  else if (texto(motivo).length > MAX_MOTIVO_CANCELAR) agregarError(errores, 'motivo', largo(MAX_MOTIVO_CANCELAR));
  return errores;
};

// §13.9 → { estado, total_alojado (null al cancelar), liberadas }.
export const normalizarCierre = (payload) => {
  const datos = payload && typeof payload === 'object' ? payload : {};
  return {
    estado: textoPlano(datos.estado),
    total_alojado: datos.total_alojado == null ? null : entero(datos.total_alojado),
    liberadas: entero(datos.liberadas),
  };
};

// «Se liberaron 2 camas», o null si no se liberó ninguna.
export const textoDeLiberadas = (liberadas) => {
  const n = entero(liberadas);
  if (!n) return null;
  return n === 1 ? 'Se liberó 1 cama reservada.' : `Se liberaron ${n} camas reservadas.`;
};

// El sector que se propone al alojar (§13.9): el de la mayoría de las camas de la familia (las de los
// integrantes confirmados, buscadas en el mapa); sin ninguna ubicable, el sector con camas guardadas para
// la familia; si no, ninguno (el sector es opcional).
export const sectorDeLaFamilia = (mapa, integrantes = []) => {
  const sectores = mapa?.sectores || [];
  const cuenta = new Map();
  (integrantes || []).forEach((integrante) => {
    const id = integrante?.plaza?.id;
    if (id == null) return;
    const sector = sectores.find((s) => s.plazas.some((p) => String(p.id) === String(id)));
    if (sector) cuenta.set(sector.sector.id, (cuenta.get(sector.sector.id) || 0) + 1);
  });
  if (cuenta.size) {
    // Empate: el primero en el orden del mapa (por nombre).
    let elegido = null;
    sectores.forEach((s) => {
      const n = cuenta.get(s.sector.id) || 0;
      if (n && (elegido === null || n > cuenta.get(elegido))) elegido = s.sector.id;
    });
    return elegido;
  }
  return sectores.find((s) => s.reservadas_familia > 0)?.sector.id ?? null;
};

const ESTADOS_ALOJADA = ['ALOJADO', 'CERRADO'];
const ESTADOS_EN_LA_MESA = ['EN_GESTION', 'NUEVO'];
const ESTADOS_OTRA_DERIVACION = ['INGRESO_EN_CURSO', 'DERIVADO'];

const crearErrorLocal = (errores) => crearError('VALIDACION_LOCAL', 'Hay datos para corregir.', {
  clasificacion: { tipo: 'validacion', mensaje: 'Corregí lo marcado.', errores },
});

// Lo común a los tres cierres. `produce`: los `estado_actual` que deja esa acción (su 409 tras un intento
// incierto es «se hizo»). Devuelve { resultado: 'hecho' | 'ya_hecho', estado, total_alojado, liberadas,
// detalle? }; los errores salen con `clasificacion` y `incierto`.
// Con `derivacion`, un 409 INGRESO_EN_CURSO o DERIVADO solo puede ser el de la derivación vieja: los tres
// cierres necesitan el ingreso en curso con la derivación ya aceptada, así que con la misma derivación el
// back no da 409 con esos estados. Ninguno de los dos está en `produce`: salen como conflicto y el router
// decide por `destino` (integrantes o volver a buscar). Sin `detail`, el texto propio.
const cerrarIngreso = async (sesion, pedido, { incierto, campos, produce, textoIncierto, textoYaHecho, nota = null, derivacion = null }) => {
  try {
    const payload = await conSesion(sesion, pedido, { timeoutMs: LIMITES.accionMs, campos });
    return { resultado: 'hecho', ...normalizarCierre(payload) };
  } catch (error) {
    const c = error.clasificacion;
    if (derivacion !== null && c?.tipo === 'conflicto' && ESTADOS_OTRA_DERIVACION.includes(c.estadoActual) && !detalleDe(error)) {
      c.mensaje = TEXTO_DERIVACION_CAMBIO;
    }
    if (incierto && c?.tipo === 'conflicto' && produce.includes(c.estadoActual)) {
      return { resultado: 'ya_hecho', estado: c.estadoActual, total_alojado: null, liberadas: 0, mensaje: textoYaHecho, detalle: c.mensaje, destino: c.destino, nota };
    }
    if (c?.tipo === 'reintentable') c.mensaje = textoIncierto;
    error.incierto = sigueIncierto(c?.tipo, incierto);
    throw error;
  }
};

// «Familia alojada» (M2-5): con N de N confirmadas. 400 `non_field_errors` si falta confirmar a alguien.
// `derivacion` (opciones, en los tres): el `derivacion_id` de integrantes, o null con el back viejo.
export const alojar = async (sesion, casoId, datos = {}, { incierto = false, derivacion = null } = {}) => {
  const errores = validarAlojar(datos);
  if (Object.keys(errores).length) throw crearErrorLocal(errores);
  const id = idDeDerivacion(derivacion);
  return cerrarIngreso(sesion, (op) => alojarFamilia(casoId, { ...datos, derivacion: id }, op), {
    incierto, derivacion: id, campos: ['sector', 'aula', 'tarjeta_numero'], produce: ESTADOS_ALOJADA,
    textoIncierto: TEXTO_ALOJAR_INCIERTO, textoYaHecho: TEXTO_YA_ALOJADA, nota: NOTA_REVISAR_ALOJAMIENTO,
  });
};

// «Cerrar con diferencia» (RN-3.9): al menos una confirmada y falta alguien.
export const cerrarDiferencia = async (sesion, casoId, { motivo, observacion } = {}, { incierto = false, derivacion = null } = {}) => {
  const errores = validarDiferencia({ motivo, observacion });
  if (Object.keys(errores).length) throw crearErrorLocal(errores);
  const id = idDeDerivacion(derivacion);
  return cerrarIngreso(sesion, (op) => cerrarConDiferencia(casoId, { motivo, observacion, derivacion: id }, op), {
    incierto, derivacion: id, campos: ['motivo', 'observacion'], produce: ESTADOS_ALOJADA,
    textoIncierto: TEXTO_DIFERENCIA_INCIERTA, textoYaHecho: TEXTO_YA_ALOJADA,
  });
};

// «Cancelar el ingreso»: sin nadie confirmado; libera todas las camas y el caso vuelve a la mesa.
// El reintento de un cancelar incierto podría cancelar OTRO ingreso del mismo caso (el primero llegó, la
// mesa volvió a derivar acá y otra guardia aceptó).
// - Con `derivacion` (back con el Cambio 477): el reintento sale directo con ese id. No hace falta releer
//   ni volver a preguntar: el back no cancela un ingreso que la guardia no vio.
//   · 409 EN_GESTION/NUEVO → «se hizo». Se muestra `textoYaHecho`, no el `detail`: con la derivación
//     cambiada el detail es el de «cambió… Recargá la pantalla», que contradice el resultado.
//   · 409 INGRESO_EN_CURSO/DERIVADO → hay otra derivación, y eso prueba que el ingreso que vio la guardia
//     ya terminó (lo canceló este teléfono, otra guardia o la mesa): no se sabe si fue este cancelar, solo
//     que el reintento no hizo nada. Conflicto con TEXTO_REINTENTO_OTRO_INGRESO + el detail; el router
//     decide por `destino`.
//   · 400 `non_field_errors` (ya hay alguien confirmado): no hay nada que reintentar acá; sale como
//     conflicto a integrantes con el mensaje del servidor.
// - Sin `derivacion` (back viejo, que no la expone): antes de reenviar se relee: con el caso ya en la mesa
//   es «se hizo» sin reenviar; si cambió (otro estado o personas confirmadas), no se reenvía. Si sigue en
//   curso sin nadie confirmado no se puede distinguir de un ingreso nuevo: NO se reenvía solo; sale un
//   error `confirmar_reenvio` para que la guardia vuelva a confirmar con el estado real, y recién con
//   `reconfirmado: true` se manda.
export const cancelar = async (sesion, casoId, { motivo } = {}, { incierto = false, reconfirmado = false, derivacion = null } = {}) => {
  const errores = validarCancelar({ motivo });
  if (Object.keys(errores).length) throw crearErrorLocal(errores);
  const id = idDeDerivacion(derivacion);
  if (incierto && !reconfirmado && id === null) {
    let actual;
    try {
      actual = await cargarIntegrantes(sesion, casoId);
    } catch (error) {
      const c = error.clasificacion;
      if (c?.tipo === 'conflicto' && ESTADOS_EN_LA_MESA.includes(c.estadoActual)) {
        return { resultado: 'ya_hecho', estado: c.estadoActual, total_alojado: null, liberadas: 0, mensaje: TEXTO_YA_CANCELADO, detalle: c.mensaje, destino: c.destino, nota: null };
      }
      if (c?.tipo === 'reintentable') c.mensaje = TEXTO_CANCELAR_INCIERTO;
      error.incierto = sigueIncierto(c?.tipo, true);
      throw error;
    }
    if (actual.caso?.estado !== 'INGRESO_EN_CURSO' || actual.confirmadas > 0) {
      throw crearError('INGRESO_CAMBIO', TEXTO_INGRESO_CAMBIO, {
        incierto: false,
        clasificacion: { tipo: 'conflicto', mensaje: TEXTO_INGRESO_CAMBIO, estadoActual: actual.caso?.estado || '', destino: 'integrantes' },
      });
    }
    throw crearError('CONFIRMAR_REENVIO', TEXTO_CONFIRMAR_REENVIO_CANCELAR, {
      incierto: true,
      clasificacion: { tipo: 'confirmar_reenvio', mensaje: TEXTO_CONFIRMAR_REENVIO_CANCELAR },
    });
  }
  try {
    const r = await cerrarIngreso(sesion, (op) => cancelarIngreso(casoId, { motivo, derivacion: id }, op), {
      incierto, derivacion: id, campos: ['motivo'], produce: ESTADOS_EN_LA_MESA,
      textoIncierto: TEXTO_CANCELAR_INCIERTO, textoYaHecho: TEXTO_YA_CANCELADO,
    });
    return r.resultado === 'ya_hecho' && id !== null ? { ...r, detalle: null } : r;
  } catch (error) {
    const c = error.clasificacion;
    if (id === null || !c) throw error;
    if (incierto && c.tipo === 'conflicto' && ESTADOS_OTRA_DERIVACION.includes(c.estadoActual)) {
      c.mensaje = [TEXTO_REINTENTO_OTRO_INGRESO, detalleDe(error)].filter(Boolean).join(' ');
    } else if (c.tipo === 'validacion' && c.errores?.generales?.length) {
      error.clasificacion = { tipo: 'conflicto', mensaje: c.errores.generales.join('\n'), estadoActual: 'INGRESO_EN_CURSO', destino: 'integrantes' };
      error.incierto = false;
    }
    throw error;
  }
};

// ---- Parte 3: sin derivación (§13.10, M2-6) ----
// «Ingresar igual» y «Avisar a la mesa» mandan el mismo Formulario 1 (sin hora, fotos ni GPS; la
// dirección y la localidad son opcionales: valen las del dispositivo) y son idempotentes por
// `uuid_cliente`. El contrato deja encolar el ingreso directo sin señal, pero M2 en la app va con
// conexión (plan: «M2 sin conexión se bloquea con aviso»): se manda en el momento y, si queda
// incierto, se reintenta a mano con el MISMO uuid.
// El envío sin resultado se guarda en AsyncStorage por usuario, dispositivo y el DNI BUSCADO (la
// pantalla no deja cambiarlo) —{ accion, uuid, datos, creado_en }—: volver, re-entrar o cerrar la app no
// lo cambian, y mientras exista la pantalla solo ofrece reintentar ESA acción (la otra, con otro uuid,
// crearía un segundo caso). Lo tipeado tiene datos personales: lo borra el logout / la sesión vencida /
// perder el módulo, y vence a las 48 h; ahí queda solo el uuid, sin datos y sin el DNI en claro, 7 días
// (`emergenciaLimpieza`). Con ese uuid solo, el reintento manda el uuid y el DNI: el back busca el uuid
// antes de validar, así que si el primero llegó devuelve el caso; si no llegó contesta 400 y hay que
// volver a cargar los datos (sin riesgo: no se creó nada).
// - Se olvida con 2xx, 400 VALIDACION y 409 UUID_EN_USO (no se creó nada con ese uuid), y con un 404 si
//   el uuid es recién nacido. Un 404 con un uuid de antes NO lo olvida: el back resuelve el alcance del
//   dispositivo antes de mirar el uuid, así que el primer envío pudo haber creado el caso.
// - Se conserva con red, timeout, 5xx, página del WAF, 429, 403 y 401: el pedido pudo haber llegado.
// - Se olvida también cuando la búsqueda de ese DNI ya trae una derivación o la familia alojada.
export const ACCIONES_PUERTA = ['ingresar', 'avisar'];
export const TEXTO_INGRESAR_INCIERTO = 'No se pudo saber si el ingreso llegó. «Reintentar» manda el mismo pedido: si ya había llegado, no crea otro caso.';
export const TEXTO_AVISAR_INCIERTO = 'No se pudo saber si el aviso llegó. «Reintentar» manda el mismo pedido: si ya había llegado, no crea otro caso.';
export const TEXTO_REINGRESAR = 'El envío anterior no había llegado al servidor: no se creó ningún caso. Cargá los datos de la familia de nuevo.';

// El Formulario 1 de la puerta empieza con el DNI buscado.
const dniQueViaja = (clave) => (esClaveSinDocumento(clave) ? '' : clave);
export const datosDeLaPuerta = (dni = '') => {
  const clave = clavePersona(dni);
  return { ...datosIniciales(), dni: dniQueViaja(clave), sin_documento: esClaveSinDocumento(clave) };
};

// validarCaso (M1) sin lo que en la puerta es opcional: la dirección (vale la del dispositivo) y nombre
// y apellido (si la persona ya está en el legajo alcanza con el DNI; si no, el back los pide en un 400
// por campo). El largo de la dirección sí se controla.
export const validarPuerta = (datos = {}) => {
  const errores = validarCaso({ ...datos, direccion: texto(datos.direccion) || '-' });
  // Sin documento no hay legajo del que tomar el nombre: se piden.
  if (datos.sin_documento !== true) {
    delete errores.nombre;
    delete errores.apellido;
  }
  return errores;
};

// Los campos del 400 que van a un campo de la pantalla (los demás, `dispositivo` incluido, a generales).
export const CAMPOS_FORMULARIO_PUERTA = [
  'traslado', 'traslado_otro', 'dni', 'nombre', 'apellido', 'fecha_nacimiento', 'telefono', 'documento_extraviado',
  ...CANTIDADES.map((c) => c.clave), 'dependientes', 'mayores_dependientes', 'lactantes',
  'sexo', 'provincia_nacimiento', 'localidad_nacimiento', 'pais_nacimiento', 'otra_persona',
  'embarazo', 'electrodependiente', 'medicacion_critica', 'mascotas', 'direccion', 'localidad', 'observaciones', 'total',
];
// `persona_registrada` no es un campo: es la persona que ya tiene ese DNI (la pantalla pregunta «¿Es esa persona?»).
export const CAMPOS_PUERTA_400 = [...CAMPOS_FORMULARIO_PUERTA, 'plazas', 'persona_registrada'];

const clavePuerta = (owner) => `${PREFIJO_PUERTA}${owner}`;
const clavePuertaUuid = (owner) => `${PREFIJO_PUERTA_UUID}${owner}`;
const idPuerta = (dispositivoId, dni) => `${dispositivoId}:${clavePersona(dni)}`;
const pendienteConDatos = (p) => uuidVigente(p) && !!p.datos && typeof p.datos === 'object'
  && Date.now() - Number(p.guardado_en || 0) < VIDA_BORRADOR_MS;
const huellaOSinHuella = (dispositivoId, dni) => huellaPuerta(dispositivoId, dni).catch(() => null);

// Lee el pendiente (con datos, o el uuid solo) de las dos tiendas. Corre dentro de la cola de guardado.
const leerPendiente = async (owner, dispositivoId, dni, huella) => {
  const p = (await leerJson(clavePuerta(owner)))[idPuerta(dispositivoId, dni)];
  if (pendienteConDatos(p)) return { accion: p.accion, uuid: p.uuid, datos: p.datos, creado_en: Number(p.creado_en || p.guardado_en) };
  if (uuidVigente(p)) return { accion: p.accion, uuid: p.uuid, datos: null, creado_en: Number(p.creado_en || p.guardado_en) };
  if (!huella) return null;
  const h = (await leerJson(clavePuertaUuid(owner)))[huella];
  return uuidVigente(h) ? { accion: h.accion, uuid: h.uuid, datos: null, creado_en: Number(h.creado_en) } : null;
};

// El envío de la puerta sin resultado para esa familia en ese dispositivo: { accion, uuid, datos }, con
// `datos: null` si lo tipeado ya se borró (logout, 48 h) y queda solo el uuid; o null.
export const puertaPendiente = async (sesion, dispositivoId, dni) => {
  if (!sesion?.owner || !clavePersona(dni)) return null;
  const huella = await huellaOSinHuella(dispositivoId, dni);
  const p = await enOrdenGuardado(() => leerPendiente(sesion.owner, dispositivoId, dni, huella));
  return p ? { accion: p.accion, uuid: p.uuid, datos: p.datos } : null;
};

// Se olvida el pendiente de esa familia en ese dispositivo (las dos tiendas). Con `uuid`, solo si es ese.
export const olvidarPuerta = async (sesion, dispositivoId, dni, uuid = null) => {
  if (!sesion?.owner || !clavePersona(dni)) return;
  const huella = await huellaOSinHuella(dispositivoId, dni);
  await enOrdenGuardado(async () => {
    const id = idPuerta(dispositivoId, dni);
    const todas = await leerJson(clavePuerta(sesion.owner));
    if (todas[id] && (!uuid || todas[id].uuid === uuid)) {
      delete todas[id];
      await escribirJson(clavePuerta(sesion.owner), todas);
    }
    if (huella) {
      const sinDatos = await leerJson(clavePuertaUuid(sesion.owner));
      if (sinDatos[huella] && (!uuid || sinDatos[huella].uuid === uuid)) {
        delete sinDatos[huella];
        await escribirJson(clavePuertaUuid(sesion.owner), sinDatos);
      }
    }
  });
};

export const nuevaClaveSinDocumento = () => `${SIN_DOCUMENTO_CLAVE}:${crearUuid()}`;

// Las familias sin documento con un envío sin resultado en ese dispositivo: no se pueden buscar, se listan.
export const puertasSinDocumentoPendientes = async (sesion, dispositivoId) => {
  if (!sesion?.owner) return [];
  const prefijo = `${dispositivoId}:`;
  const todas = await enOrdenGuardado(() => leerJson(clavePuerta(sesion.owner)));
  return Object.entries(todas)
    .filter(([id, p]) => id.startsWith(prefijo) && esClaveSinDocumento(id.slice(prefijo.length)) && pendienteConDatos(p))
    .map(([id, p]) => ({
      clave: id.slice(prefijo.length), accion: p.accion,
      nombre: [texto(p.datos.apellido), texto(p.datos.nombre)].filter(Boolean).join(', ') || 'Sin nombre',
    }));
};

const tituloAccion = (accion) => (accion === 'ingresar' ? 'Ingresar igual' : 'Avisar a la mesa');

// Manda el cuerpo de la puerta y normaliza; los errores salen con `clasificacion` (local o del pedido).
const mandarPuerta = async (sesion, dispositivoId, accion, cuerpo, uuid) => {
  const llamar = accion === 'ingresar' ? ingresoDirecto : avisarALaMesa;
  const payload = await conSesion(sesion, (op) => llamar(dispositivoId, cuerpo, op), { timeoutMs: LIMITES.accionMs, campos: CAMPOS_PUERTA_400 });
  if (accion === 'avisar') return { accion, caso: normalizarCaso(payload?.caso), uuid };
  const integrantes = normalizarIntegrantes(payload);
  return { accion, caso: integrantes.caso, reservadas: entero(payload?.reservadas), faltantes: entero(payload?.faltantes), integrantes, uuid };
};

const respondioElServidor = (error) => Number(error?.status) > 0 && !error?.unexpectedHtml;

// ¿Este error dice que con ese uuid no se creó nada? 400 VALIDACION y 409 UUID_EN_USO siempre; 404 solo
// con un uuid recién nacido (con uno de antes, el primer envío pudo haber llegado).
const resuelvePuerta = (tipo, nuevo) => tipo === 'validacion' || tipo === 'uuid_en_uso' || (tipo === 'no_encontrado' && nuevo);

// `accion`: 'ingresar' o 'avisar'. `datos`: el Formulario 1 de la pantalla (claves de utils/emergencia).
// `dni`: el DNI buscado, que es la clave del pendiente y el que viaja (lo de `datos.dni` no cuenta).
// Devuelve, con el 2xx:
// - ingresar → { accion, caso, reservadas, faltantes, integrantes, uuid };
// - avisar → { accion, caso, uuid }.
// Los errores salen con `clasificacion`, `incierto` (queda un envío sin resultado) y `uuid`.
export const enviarPuerta = async (sesion, dispositivoId, accion, datos = {}, { dni } = {}) => {
  if (!ACCIONES_PUERTA.includes(accion)) throw new Error(`Acción desconocida: ${accion}`);
  const dniClave = clavePersona(dni ?? datos.dni);
  const conDni = { ...datos, dni: dniQueViaja(dniClave), ...(esClaveSinDocumento(dniClave) ? { sin_documento: true } : {}) };
  const errores = validarPuerta(conDni);
  if (Object.keys(errores).length) throw crearErrorLocal(errores);
  const owner = sesion.owner;
  const id = idPuerta(dispositivoId, dniClave);
  const huella = await huellaOSinHuella(dispositivoId, dniClave);
  let nuevo = false;
  const uuid = await enOrdenGuardado(async () => {
    const previo = await leerPendiente(owner, dispositivoId, dniClave, huella);
    if (previo && previo.accion !== accion) {
      throw crearError('OTRA_ACCION_PENDIENTE', 'Hay otro envío de esta familia sin resultado.', {
        clasificacion: { tipo: 'rechazo', mensaje: `Primero reintentá «${tituloAccion(previo.accion)}»: ese envío todavía no tiene resultado.` },
      });
    }
    if (!previo) nuevo = true;
    const todas = await leerJson(clavePuerta(owner));
    todas[id] = { accion, uuid: previo?.uuid || crearUuid(), datos: conDni, guardado_en: Date.now(), creado_en: previo?.creado_en || Date.now() };
    await escribirJson(clavePuerta(owner), todas);
    if (huella) {
      // El uuid sin datos pasa a tener datos otra vez (los recién cargados): una sola copia.
      const sinDatos = await leerJson(clavePuertaUuid(owner));
      if (sinDatos[huella]) {
        delete sinDatos[huella];
        await escribirJson(clavePuertaUuid(owner), sinDatos);
      }
    }
    return todas[id].uuid;
  });
  try {
    const r = await mandarPuerta(sesion, dispositivoId, accion, { ...datosDelCaso(conDni), uuid_cliente: uuid }, uuid);
    await olvidarPuerta(sesion, dispositivoId, dniClave, uuid);
    return r;
  } catch (error) {
    if (!error.clasificacion) {
      // FECHA_INVALIDA de emergenciaApi (antes de mandar nada): va al campo.
      const campo = error?.campo === 'fecha_nacimiento' ? 'fecha_nacimiento' : null;
      error.clasificacion = campo ? { tipo: 'validacion', mensaje: error.message, errores: { [campo]: [error.message] } }
        : { tipo: 'rechazo', mensaje: error?.message || 'No se pudo mandar.' };
    }
    const tipo = error.clasificacion.tipo;
    // Sin red o con un error local no salió nada: un uuid recién nacido no queda como pendiente (uno de
    // antes, sí: el primer envío pudo haber llegado).
    const respondio = respondioElServidor(error);
    const noSalio = tipo === 'sin_red' || (!respondio && ['validacion', 'rechazo'].includes(tipo));
    if ((respondio && resuelvePuerta(tipo, nuevo)) || (nuevo && noSalio)) await olvidarPuerta(sesion, dispositivoId, dniClave, uuid);
    if (tipo === 'reintentable') error.clasificacion.mensaje = accion === 'ingresar' ? TEXTO_INGRESAR_INCIERTO : TEXTO_AVISAR_INCIERTO;
    error.incierto = !!await puertaPendiente(sesion, dispositivoId, dniClave).catch(() => null);
    error.uuid = uuid;
    throw error;
  }
};

// El reintento de un envío de la puerta cuyo Formulario 1 ya se borró del teléfono (logout, 48 h): manda
// solo el uuid y el DNI buscado. Si el primero había llegado, el back devuelve el caso (200); si no,
// contesta 400 (el formulario vacío no es válido): no se creó nada, el uuid se olvida y el error sale con
// `reingresar: true` y TEXTO_REINGRESAR. Mismo resultado y mismas reglas que enviarPuerta.
export const reintentarPuertaSinDatos = async (sesion, dispositivoId, dni) => {
  const dniClave = clavePersona(dni);
  const previo = await puertaPendiente(sesion, dispositivoId, dniClave);
  if (!previo) {
    throw crearError('SIN_PENDIENTE', 'No hay un envío para reintentar.', { clasificacion: { tipo: 'rechazo', mensaje: 'No hay un envío para reintentar.' } });
  }
  const { accion, uuid } = previo;
  try {
    const r = await mandarPuerta(sesion, dispositivoId, accion, { uuid_cliente: uuid, dni: dniQueViaja(dniClave) }, uuid);
    await olvidarPuerta(sesion, dispositivoId, dniClave, uuid);
    return r;
  } catch (error) {
    const tipo = error.clasificacion?.tipo;
    if (respondioElServidor(error) && resuelvePuerta(tipo, false)) await olvidarPuerta(sesion, dispositivoId, dniClave, uuid);
    if (tipo === 'validacion') {
      error.reingresar = true;
      error.clasificacion = { ...error.clasificacion, mensaje: TEXTO_REINGRESAR, errores: { generales: [TEXTO_REINGRESAR] } };
    }
    if (tipo === 'reintentable') error.clasificacion.mensaje = accion === 'ingresar' ? TEXTO_INGRESAR_INCIERTO : TEXTO_AVISAR_INCIERTO;
    error.incierto = !!await puertaPendiente(sesion, dispositivoId, dniClave).catch(() => null);
    error.uuid = uuid;
    error.accion = accion;
    throw error;
  }
};
