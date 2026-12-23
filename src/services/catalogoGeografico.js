// Provincia y Localidad como desplegable del catálogo (issue 1467 del back, Cambio 418).
// El servidor manda el catálogo solo a quien declara la capacidad `catalogos`: una sola vez,
// en la clave `catalogos` de la definición ({provincias: [...], localidades: {provincia: [...]}}).
// Lo que se guarda en la respuesta sigue siendo el nombre como texto.

export const CAPACIDAD_CATALOGOS = 'catalogos';

// Por parámetro y no por header: un header propio dispara el preflight de CORS en la PWA
// cuando el API vive en otro origen, y el servidor acepta las dos formas.
export const conCapacidadCatalogos = (path) => {
  const texto = String(path || '');
  if (/[?&]capacidades=/.test(texto)) return texto;
  return `${texto}${texto.includes('?') ? '&' : '?'}capacidades=${CAPACIDAD_CATALOGOS}`;
};

const catalogoValido = (catalogos) => Array.isArray(catalogos?.provincias)
  && catalogos?.localidades && typeof catalogos.localidades === 'object';

// El catálogo es de la definición, no de cada caso: el cuerpo que se encola no lo lleva
// (son ~150 KB por caso) y la pantalla lo toma de la definición del relevamiento.
export const sinCatalogos = (definicion) => {
  if (!definicion || typeof definicion !== 'object' || !('catalogos' in definicion)) return definicion;
  const { catalogos: _catalogos, ...resto } = definicion;
  return resto;
};

export const catalogosDe = (...definiciones) => {
  for (const definicion of definiciones) {
    if (catalogoValido(definicion?.catalogos)) return definicion.catalogos;
  }
  return null;
};

// ¿Este campo se dibuja como desplegable del catálogo? Solo con catálogo guardado y fuera
// de un grupo repetible (la celda no tiene la provincia a mano): si no, sigue como texto.
export const usaCatalogo = (field, catalogos) => ['provincia', 'localidad'].includes(field?.fuente_opciones)
  && catalogoValido(catalogos) && !field.loop
  && (field.fuente_opciones === 'provincia' || Boolean(field.depende_de));

// `provincia` es el valor ya elegido en el campo del que depende (`depende_de`).
export const opcionesDelCatalogo = (field, catalogos, provincia) => {
  if (!usaCatalogo(field, catalogos)) return null;
  if (field.fuente_opciones === 'provincia') return catalogos.provincias;
  const elegida = String(provincia ?? '').trim();
  return elegida ? (catalogos.localidades[elegida] || []) : [];
};

const normalizar = (texto) => String(texto ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase().trim();

export const filtrarOpciones = (opciones, busqueda) => {
  const buscado = normalizar(busqueda);
  if (!buscado) return opciones;
  const empiezan = [];
  const contienen = [];
  for (const opcion of opciones) {
    const posicion = normalizar(opcion).indexOf(buscado);
    if (posicion === 0) empiezan.push(opcion);
    else if (posicion > 0) contienen.push(opcion);
  }
  return [...empiezan, ...contienen];
};

// Un valor cargado a mano (o por un catálogo anterior) que no está en la lista se muestra
// y se conserva hasta que la persona elija otra cosa.
export const fueraDelCatalogo = (valor, opciones) => {
  const texto = String(valor ?? '').trim();
  return Boolean(texto) && !(opciones || []).includes(texto);
};

// Al cambiar la provincia, las localidades que dependen de ella se vacían.
export const dependientesDe = (campos, clave) => (campos || []).filter(
  (campo) => campo?.fuente_opciones === 'localidad' && campo.depende_de === clave);

// En el teléfono el catálogo se guarda una sola vez, no con cada relevamiento: la definición
// cacheada lleva esta marca en su lugar y se completa al leerla.
const MARCA_COMPARTIDO = 'catalogos_compartidos';

export const separarCatalogos = (definicion) => {
  const catalogos = catalogosDe(definicion);
  return catalogos
    ? { definicion: { ...sinCatalogos(definicion), [MARCA_COMPARTIDO]: true }, catalogos }
    : { definicion, catalogos: null };
};

export const usaCatalogosCompartidos = (definicion) => !!definicion?.[MARCA_COMPARTIDO];

export const completarCatalogos = (definicion, catalogos) => {
  if (!usaCatalogosCompartidos(definicion)) return definicion;
  const { [MARCA_COMPARTIDO]: _marca, ...resto } = definicion;
  return catalogoValido(catalogos) ? { ...resto, catalogos } : resto;
};
