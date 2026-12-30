// Vínculo familiar entre dos personas alojadas (Plazas): parentescos, a quién se puede elegir y el alta desde
// la cama. La app identifica a las personas por su estadía y no quita ni edita vínculos: eso se hace en la web.
// Solo con conexión, sin cola. Todo depende de `puede.vincular` y `puede_vincular`: un servidor sin esos campos
// no muestra nada de esto.
import { becasRequest } from './becasApi';
import { BASE, conVerificacion } from './emergenciaApi';
import { plazaCoincide } from './plazasApi';

export const RUTAS_VINCULO = {
  parentescos: `${BASE}parentescos/`,
  vincular: (estadiaId) => `${BASE}estadias/${encodeURIComponent(estadiaId)}/vinculos/`,
};
export const VINCULO_VACIO = { estadiaId: null, tipo: '', titulo: '' };
export const MAXIMO_A_LA_VISTA = 8;

const lista = (valor) => (Array.isArray(valor) ? valor : []);

export const normalizarParentescos = (payload) => lista(payload)
  .filter((p) => typeof p?.valor === 'string' && p.valor && typeof p?.titulo === 'string' && p.titulo)
  .map(({ valor, titulo }) => ({ valor, titulo }));

// Una lista vacía no sirve para elegir: se trata como una lectura fallida.
export const getParentescos = async (opciones = {}) => {
  const parentescos = normalizarParentescos(await conVerificacion(() => becasRequest(RUTAS_VINCULO.parentescos, opciones)));
  if (!parentescos.length) throw new Error('El servidor no mandó parentescos.');
  return parentescos;
};

// Se lee: quien ingresa (o la persona de la estadía de la ruta) es `tipo_vinculo` de la persona de `familiar_estadia_id`.
export const cuerpoVinculo = ({ estadiaId, tipo } = {}) => ({ familiar_estadia_id: Number(estadiaId), tipo_vinculo: tipo });

export const vincularEstadia = (estadiaId, vinculo, opciones = {}) => conVerificacion(
  () => becasRequest(RUTAS_VINCULO.vincular(estadiaId), { ...opciones, method: 'POST', body: cuerpoVinculo(vinculo) }));

// `opcional` (al ingresar): sin familiar elegido no hay nada que validar.
export const validarVinculo = ({ estadiaId, tipo } = {}, { opcional = false } = {}) => {
  if (estadiaId == null) return opcional ? {} : { familiar_estadia_id: ['Elegí de quién es familiar.'] };
  return tipo ? {} : { tipo_vinculo: ['Elegí el parentesco.'] };
};

// «Sosa, Elena» -> «Elena Sosa».
export const nombreNatural = (nombre) => {
  const [apellido, ...resto] = String(nombre ?? '').split(',').map((parte) => parte.trim());
  return [...resto, apellido].filter(Boolean).join(' ');
};

// Las personas alojadas en el edificio, menos la de esta cama. Con `soloPieza`, las de su misma pieza; si no, esas primero.
export const candidatosAVinculo = (mapa, plaza, { soloPieza = false } = {}) => {
  const deLaPieza = (otra) => plaza?.pieza_id != null && String(otra.pieza_id) === String(plaza.pieza_id);
  const alojadas = lista(mapa?.sectores).flatMap((sector) => lista(sector?.plazas))
    .filter((otra) => otra?.estado === 'ocupada' && otra.estadia_id != null && otra.persona?.nombre && String(otra.id) !== String(plaza?.id));
  return [...alojadas.filter(deLaPieza), ...(soloPieza ? [] : alojadas.filter((otra) => !deLaPieza(otra)))]
    .map((otra) => ({ estadiaId: otra.estadia_id, nombre: nombreNatural(otra.persona.nombre), codigo: otra.codigo, plaza: otra }));
};

// Lo que se dibuja: hasta ocho que coinciden con lo buscado, más la persona elegida aunque no coincida.
export const candidatosALaVista = (candidatos, busqueda, elegidoId) => {
  const elegido = candidatos.find((c) => String(c.estadiaId) === String(elegidoId));
  const coinciden = candidatos.filter((c) => c !== elegido && plazaCoincide(c.plaza, busqueda));
  const visibles = coinciden.slice(0, elegido ? MAXIMO_A_LA_VISTA - 1 : MAXIMO_A_LA_VISTA);
  // Sin buscar, la elegida queda en su lugar si estaba entre las primeras.
  const conElegido = elegido ? [elegido, ...visibles] : visibles;
  return { visibles: conElegido.sort((a, b) => candidatos.indexOf(a) - candidatos.indexOf(b)), ocultos: coinciden.length - visibles.length };
};
