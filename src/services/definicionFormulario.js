import { aplicar, estaVacio, evaluarFila, loopsDe } from './condiciones';
import { dateKey } from '../utils/dates';
import { DNI_MAXLENGTH_TECLEADO, MENSAJE_DNI_INVALIDO, dniIngresadoValido, tecleadoDniSinBorrar } from '../utils/dni';

// Solo con items cargados: un back que manda `items: []` (diseño sin armar) cae al
// camino legacy (globales/requisitos) en vez de dejar el formulario vacío.
export const usaConstructor = definition => Array.isArray(definition?.items) && definition.items.length > 0;

// Contrato de cupo: el back manda `cupo_completo`/`cupo_disponible` (null si es viejo).
// `sinEnviar` son las cargas locales que todavía no descontaron del cupo del back.
// Un detalle guardado por la versión anterior trae `cupo_disponible: 0` y
// `cupo_completo: false` aunque el back no mandara esas claves; el back nuevo, sin
// disponible, manda `cupo_completo: true`. Un disponible <= 0 sin eso no es confiable.
export const cupoDisponibleConfiable = (detail) => {
  const disponible = detail?.cupo_disponible;
  if (typeof disponible !== 'number' || !Number.isFinite(disponible)) return null;
  return disponible <= 0 && detail?.cupo_completo !== true ? null : disponible;
};

export const cupoCompleto = (detail, formulariosCount = 0, sinEnviar = 0) => {
  const cupoMaximo = Number(detail?.cupo_maximo || 0);
  const disponible = cupoDisponibleConfiable(detail);
  return detail?.cupo_completo === true
    || (cupoMaximo > 0 && disponible != null && disponible - sinEnviar <= 0)
    // Piso: el disponible del detalle se lee una vez y queda viejo al sincronizar las
    // cargas locales; el cálculo de siempre nunca deja cargar de más.
    || (cupoMaximo > 0 && formulariosCount >= cupoMaximo);
};

// Reabrir solo desde FINALIZADO y con la ventana todavía abierta (hora corregida).
export const puedeReabrir = (detail, ahora = new Date()) => {
  if (String(detail?.estado || '').toUpperCase() !== 'FINALIZADO') return false;
  const hasta = detail?.fecha_hasta ? new Date(detail.fecha_hasta) : null;
  return !!hasta && !Number.isNaN(hasta.getTime()) && hasta.getTime() > ahora.getTime();
};

// DNI duplicado: `avisar` deja seguir con este aviso (RECHAZADO o BAJA).
export const avisoDuplicado = estado => 'Este DNI tiene un caso '
  + (String(estado || '').toUpperCase() === 'BAJA' ? 'dado de baja' : 'rechazado')
  + ' en este relevamiento. Podés seguir; el back lo marca para revisión.';

// personas/consultar solo acepta F/M: con X se va directo a carga manual.
export const consultaPadronPermitida = sexo => ['F', 'M'].includes(String(sexo || '').toUpperCase());

export const sinGpsObservado = (definition, payload) => definition?.requiere_gps === true
  && !(String(payload?.gps_lat ?? '').trim() && String(payload?.gps_lng ?? '').trim());
const enApp = item => item?.activo !== false && (!item?.canal || ['app', 'ambos'].includes(item.canal));
export const esIdentidad = field => field.origen === 'legajo'
  && ['dni', 'nombre', 'apellido', 'fecha_nacimiento', 'genero'].includes(field.vinculo);

export const normalizarCampo = field => ({
  ...field,
  id: field.clave,
  original_id: field.id,
  scope: field.clave.startsWith('pg-') ? 'globales' : field.clave.startsWith('rn-') ? 'requisitos' : 'propios',
  etiqueta: field.texto || field.clave,
  requerido: Boolean(field.obligatorio),
});

export const gruposDelDiseno = definition => (definition?.items || [])
  .filter(enApp)
  .map((group, index) => ({
    ...group,
    stepId: index + 2,
    items: (group.items || []).filter(enApp).map(item => item.tipo === 'texto' ? item : normalizarCampo(item)),
  }));

// Los campos de una respuesta por campo: los de un grupo repetible no entran (sus valores
// van en las filas del loop, ver `evaluarDiseno`).
export const camposDelDiseno = definition => gruposDelDiseno(definition)
  .filter(group => !esLoop(group))
  .flatMap(group => group.items.filter(item => item.tipo !== 'texto'));

// ── Grupo repetible (loop, issue 1499 del back; análisis 1492) ─────────────────────────
// La persona agrega N filas con las mismas preguntas. En la pantalla cada celda es un campo
// más, con clave `<loop>::<fila>::<campo>` en `valores`, así que se dibuja, se valida, se
// guarda en el borrador y adjunta archivos como cualquier otro; la lista de filas (sus
// `_fila`, uuid) vive en `valores[<loop>]`. Al servidor viaja la forma del back:
// `{<loop>: [{_fila, <campo>: valor}]}`.
export const MAXIMO_FILAS = 50;
export const ETIQUETA_FILA_DEFECTO = 'Fila';
export const TEXTO_BOTON_DEFECTO = 'Agregar otro';
const SEPARADOR_CELDA = '::';
export const esLoop = group => Boolean(group?.repetible) && typeof group.repetible === 'object';
export const claveDeCelda = (loop, fila, campo) => [loop, fila, campo].join(SEPARADOR_CELDA);
export const partesDeCelda = clave => {
  const partes = String(clave || '').split(SEPARADOR_CELDA);
  return partes.length === 3 && partes.every(Boolean) ? { loop: partes[0], fila: partes[1], campo: partes[2] } : null;
};
export const etiquetaDeFila = (group, numero) => `${group?.repetible?.etiqueta_fila || ETIQUETA_FILA_DEFECTO} ${numero}`;
export const textoBotonDeFila = group => group?.repetible?.texto_boton || TEXTO_BOTON_DEFECTO;
export const maximoDeFilas = group => Math.min(Number(group?.repetible?.maximo) || MAXIMO_FILAS, MAXIMO_FILAS);
export const filasDelLoop = (group, valores) => (Array.isArray(valores?.[group.clave]) ? valores[group.clave] : [])
  .filter(id => typeof id === 'string' && id);

// Las celdas de una fila que se va a quitar, para borrarlas de `valores` (y sus archivos).
export const celdasDeLaFila = (group, fila, valores) => Object.keys(valores || {})
  .filter(clave => clave.startsWith(group.clave + SEPARADOR_CELDA + fila + SEPARADOR_CELDA));

// El `_fila` de una fila nueva: un uuid v4 (el back rechaza la fila con otro formato). Sin
// `crypto.randomUUID` (Hermes) se arma con Math.random: solo tiene que ser único en el caso.
export const nuevoIdDeFila = () => {
  const nativo = globalThis.crypto?.randomUUID?.();
  if (nativo) return String(nativo).toLowerCase();
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = Math.floor(Math.random() * 16);
    return (c === 'x' ? r : (r % 4) + 8).toString(16);
  });
};

// Agregar o quitar una fila: transformaciones puras de `valores` (la pantalla las pasa a su
// setState). Quitar borra también las celdas de la fila; los archivos los borra la pantalla.
export const conFilaAgregada = (valores, group, id) => {
  const filas = filasDelLoop(group, valores);
  if (filas.length >= maximoDeFilas(group)) return valores;
  return { ...valores, [group.clave]: [...filas, id] };
};
export const sinFila = (valores, group, id) => {
  const next = { ...valores, [group.clave]: filasDelLoop(group, valores).filter(fila => fila !== id) };
  for (const clave of celdasDeLaFila(group, id, valores)) delete next[clave];
  return next;
};

// Lo que guardó el servidor o el borrador en la forma del back → `valores` de la pantalla.
export const valoresDesdeRespuestas = (definition, respuestas = {}) => {
  const valores = {};
  for (const group of gruposDelDiseno(definition).filter(esLoop)) {
    const filas = (Array.isArray(respuestas?.[group.clave]) ? respuestas[group.clave] : [])
      .filter(fila => fila && typeof fila === 'object' && !Array.isArray(fila) && fila._fila);
    valores[group.clave] = filas.map(fila => String(fila._fila));
    for (const fila of filas) {
      for (const [campo, valor] of Object.entries(fila)) {
        // El marcador de un archivo ya subido no es un valor: el archivo vuelve aparte.
        if (campo !== '_fila' && !valor?.archivo_adjunto) valores[claveDeCelda(group.clave, String(fila._fila), campo)] = valor;
      }
    }
  }
  return valores;
};

// Unas respuestas en la forma del back, con los loops pasados a celdas: lo que la pantalla
// pone en `valores` al recuperar una carga.
export const respuestasAplanadas = (definition, respuestas = {}) => {
  const loops = new Set(gruposDelDiseno(definition).filter(esLoop).map(group => group.clave));
  return {
    ...Object.fromEntries(Object.entries(respuestas || {}).filter(([clave]) => !loops.has(clave))),
    ...valoresDesdeRespuestas(definition, respuestas),
  };
};
// Las claves de `valores` que pertenecen al formulario: los campos sueltos, los loops y sus celdas.
export const clavesVigentes = definition => [
  ...camposDelDiseno(definition).map(campo => campo.clave),
  ...gruposDelDiseno(definition).filter(esLoop).map(group => group.clave),
];

// Las filas de un loop en la forma del back, con los valores tal como están en la pantalla.
const filasCrudas = (group, valores) => filasDelLoop(group, valores).map(id => {
  const fila = { _fila: id };
  for (const item of group.items) {
    if (item.tipo === 'texto') continue;
    const clave = claveDeCelda(group.clave, id, item.clave);
    if (!Object.hasOwn(valores || {}, clave)) continue;
    fila[item.clave] = item.tipo === 'DATE' ? fechaRespuesta(valores[clave]) : valores[clave];
  }
  return fila;
});

export const fechaRespuesta = value => {
  if (!value) return '';
  const text = String(value).trim();
  const parts = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(text);
  return parts ? parts[3] + '-' + parts[2] + '-' + parts[1] : text;
};

const identityFields = { dni: 'dni_numero', genero: 'dni_sexo', nombre: 'nombres', apellido: 'apellido', fecha_nacimiento: 'fecha_nacimiento' };
const contactFields = { telefono: 'celular', email: 'email_contacto' };

export const vinculoDelCampo = field => {
  if (field.origen === 'persona_vinculada') return { form: 'apoderado', key: field.vinculo === 'genero' ? 'sexo' : field.vinculo };
  if (field.origen === 'legajo') {
    if (identityFields[field.vinculo]) return { form: 'identidad', key: identityFields[field.vinculo] };
    if (contactFields[field.vinculo]) return { form: 'contacto', key: contactFields[field.vinculo] };
  }
  return null;
};

export const valorDelCampo = (field, state) => {
  const bound = vinculoDelCampo(field);
  return bound ? state[bound.form]?.[bound.key] ?? '' : state.valores?.[field.id] ?? '';
};

// The array order is the order of ItemDiseno, not the catalogue's orden.
export const evaluarDiseno = (definition, state, capturedAt) => {
  const groups = gruposDelDiseno(definition);
  const fields = groups.filter(group => !esLoop(group)).flatMap(group => group.items.filter(item => item.tipo !== 'texto'));
  const answers = Object.fromEntries(fields.map(field => [field.clave,
    field.tipo === 'DATE' ? fechaRespuesta(valorDelCampo(field, state)) : valorDelCampo(field, state)]));
  // Un loop responde con sus filas (RN-L6/RN-L7 las leen así); uno sin filas no responde.
  for (const group of groups.filter(esLoop)) {
    if (filasDelLoop(group, state.valores).length) answers[group.clave] = filasCrudas(group, state.valores);
  }
  const flat = groups.flatMap(group => [{ ...group, tipo: 'grupo', padre: null },
    ...group.items.map(item => ({ ...item, tipo: item.tipo === 'texto' ? 'texto' : 'campo', padre: group.clave }))]);
  // A source missing from the definition evaluates as empty, exactly like
  // condiciones.py. Sources outside the channel are the server's job (BEC-04):
  // serializar nulls the whole condition before it reaches the app.
  const day = dateKey(capturedAt || new Date());
  const hoy = new Date(day + 'T12:00:00');
  const result = aplicar(flat, answers, hoy);
  const loops = loopsDe(flat);
  const celdas = [];
  const valoresCeldas = {};
  const visibleGroups = groups.filter(group => result.visibles.has(group.clave))
    .map(group => {
      if (!esLoop(group)) return { ...group, items: group.items.filter(item => result.visibles.has(item.clave)) };
      // Cada fila se evalúa sola (RN-L6): sus celdas visibles son los campos de esa fila.
      const hijos = flat.filter(item => item.padre === group.clave);
      const filas = filasCrudas(group, state.valores).map((cruda, indice) => {
        const etiqueta = etiquetaDeFila(group, indice + 1);
        const { visibles } = evaluarFila(hijos, cruda, result.efectivas, hoy, loops);
        const items = group.items.filter(item => visibles.has(item.clave)).map(item => {
          if (item.tipo === 'texto') return { ...item, clave: claveDeCelda(group.clave, cruda._fila, item.clave) };
          const clave = claveDeCelda(group.clave, cruda._fila, item.clave);
          const celda = { ...item, clave, id: clave, campoClave: item.clave, loop: group.clave, fila: cruda._fila,
            etiqueta: `${item.etiqueta} (${etiqueta})` };
          celdas.push(celda);
          valoresCeldas[clave] = state.valores?.[clave] ?? '';
          return celda;
        });
        return { id: cruda._fila, numero: indice + 1, etiqueta, items };
      });
      return { ...group, filas, maximo: maximoDeFilas(group), textoBoton: textoBotonDeFila(group),
        celdas: filas.flatMap(fila => fila.items.filter(item => item.tipo !== 'texto')) };
    })
    .filter(group => esLoop(group) || group.items.length);
  return { ...result, grupos: visibleGroups, campos: fields.filter(field => result.visibles.has(field.clave)),
    celdas, valoresCeldas };
};

// Los campos a validar de un grupo de la pantalla (las celdas, si es un loop).
export const camposDelGrupo = group => (esLoop(group) ? group.celdas || []
  : group.items.filter(item => item.tipo !== 'texto'));

// Lo que falta o está mal en toda la carga: los campos sueltos, cada celda visible y el tope
// de filas de cada loop (RN-L5; el back lo vuelve a controlar al guardar).
export const problemasDeLaCarga = (design, grupos = design?.grupos || []) => {
  if (!design) return [];
  const valores = { ...design.efectivas, ...design.valoresCeldas };
  const sueltos = grupos.filter(group => !esLoop(group)).flatMap(group => camposDelGrupo(group));
  return [
    ...problemasDelDiseno(sueltos, valores),
    ...grupos.filter(esLoop).flatMap(group => [
      ...problemasDelDiseno(camposDelGrupo(group), valores),
      ...(group.filas.length > group.maximo ? [`${group.titulo}: se pueden cargar hasta ${group.maximo} filas.`] : []),
    ]),
  ];
};

export const esCampoEmail = field => ['email', 'email_contacto'].includes(field.vinculo)
  || String(field.tipo || '').toUpperCase() === 'EMAIL';

export const esCampoDniApoderado = field => field.origen === 'persona_vinculada' && field.vinculo === 'dni';
export const soloDigitos = value => String(value ?? '').replace(/\D/g, '');

// FIRMA: una imagen (se guarda, encola y sube igual que un ARCHIVO) más los datos de quien
// firmó, en `firmante`. Al servidor el valor del campo viaja como { nombre, dni }.
export const esCampoFirma = field => String(field?.tipo || '').toUpperCase() === 'FIRMA';
export const llevaArchivo = field => ['ARCHIVO', 'FIRMA'].includes(String(field?.tipo || '').toUpperCase());
// El DNI de quien firma o del apoderado se valida con la regla única de utils/dni (#1441): letras se rechazan, los separadores se aceptan.
export { DNI_MAXLENGTH_TECLEADO, MENSAJE_DNI_INVALIDO, dniIngresadoValido, tecleadoDniSinBorrar };
export const firmanteDe = value => ({
  nombre: String(value?.firmante?.nombre ?? '').trim(),
  dni: soloDigitos(value?.firmante?.dni),
});
const tieneImagen = value => Boolean(value?.uri || value?.dataUri || value?.archivo_adjunto);

// Obligatoria: imagen + nombre + DNI de 7 u 8 dígitos. Opcional: vacía vale, a medias no.
export const errorFirma = (value, requerido = false) => {
  const nombre = String(value?.firmante?.nombre ?? '').trim();
  const dni = String(value?.firmante?.dni ?? '').trim();
  if (!tieneImagen(value) && !nombre && !dni) return requerido ? 'Falta la firma con el nombre y el DNI de quien firma.' : '';
  if (!tieneImagen(value)) return 'Falta la firma.';
  if (!nombre) return 'Falta el nombre y apellido de quien firma.';
  if (!dniIngresadoValido(dni)) return MENSAJE_DNI_INVALIDO;
  return '';
};

export const errorDelCampo = (field, value) => {
  const tipo = String(field.tipo || '').toUpperCase();
  if (tipo === 'ARCHIVO') return field.requerido && !value?.uri && !value?.dataUri && !value?.archivo_adjunto
    ? 'Adjuntá un archivo.' : '';
  if (tipo === 'FIRMA') return errorFirma(value, field.requerido);
  if (estaVacio(value)) return field.requerido ? 'Este campo es obligatorio.' : '';
  if (esCampoEmail(field) && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(value).trim())) {
    return 'Ingresá un correo electrónico válido, por ejemplo nombre@dominio.com.';
  }
  if (esCampoDniApoderado(field) && !dniIngresadoValido(value)) return MENSAJE_DNI_INVALIDO;
  if (['INT', 'NUMERO'].includes(tipo) && !/^-?\d+$/.test(String(value).trim())) {
    return 'Ingresá un número entero, sin letras ni decimales.';
  }
  if (['DATE', 'FECHA'].includes(tipo)) {
    const text = fechaRespuesta(value);
    const parsed = new Date(text + 'T12:00:00Z');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(text) || !Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== text) {
      return 'Ingresá una fecha válida.';
    }
  }
  return '';
};

export const faltantesDelDiseno = (fields, answers) => fields
  .filter(field => errorDelCampo(field, answers[field.clave])).map(field => field.etiqueta);

export const problemasDelDiseno = (fields, answers) => fields.flatMap(field => {
  const error = errorDelCampo(field, answers[field.clave]);
  return error ? [`${field.etiqueta}: ${error}`] : [];
});

// El back quita lo que no es dígito antes de validar; el DNI viaja ya limpio.
const respuestasNormalizadas = (fields, answers) => {
  const out = { ...answers };
  for (const field of fields) {
    if (esCampoDniApoderado(field) && Object.hasOwn(out, field.clave)) out[field.clave] = soloDigitos(out[field.clave]);
  }
  return out;
};

export const columnasLegacy = (fields, answers) => {
  const columns = {};
  for (const field of fields) {
    const bound = vinculoDelCampo(field);
    if (bound?.form === 'contacto') columns[bound.key] = answers[field.clave] ?? '';
    if (bound?.form === 'apoderado') {
      const key = 'apoderado_' + (bound.key === 'sexo' ? 'genero' : bound.key);
      columns[key] = answers[field.clave] ?? '';
    }
  }
  return columns;
};

export const datosDelDiseno = (definition, design) => ({
  celular: '', email_contacto: '', apoderado_nombre: '', apoderado_apellido: '',
  apoderado_dni: '', apoderado_genero: '', apoderado_fecha_nacimiento: null,
  ...columnasLegacy(design.campos, respuestasNormalizadas(design.campos, design.efectivas)),
  ...(definition.acepta_respuestas === true ? { respuestas: respuestasNormalizadas(design.campos, design.efectivas) } : {}),
});
