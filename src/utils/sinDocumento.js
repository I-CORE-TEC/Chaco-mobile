// Quien no tiene documento (contrato de emergencia §19): se identifica con un código que genera el servidor
// (`MF97BA-1`) y, al darlo de alta, lleva sexo, fecha de nacimiento y dónde nació. Las reglas de fondo son del back.
import { fechaNacimientoIso } from '../services/emergenciaApi';
import { cleanDigits, dniIngresadoValido, formatDni } from '../utils/dni';

// Los nombres del catálogo del servidor: la provincia viaja por nombre.
export const PROVINCIAS = ['Ciudad Autónoma de Buenos Aires', 'Buenos Aires', 'Catamarca', 'Chaco', 'Chubut', 'Córdoba',
  'Corrientes', 'Entre Ríos', 'Formosa', 'Jujuy', 'La Pampa', 'La Rioja', 'Mendoza', 'Misiones', 'Neuquén', 'Río Negro',
  'Salta', 'San Juan', 'San Luis', 'Santa Cruz', 'Santa Fe', 'Santiago del Estero', 'Tucumán',
  'Tierra del Fuego, Antártida e Islas del Atlántico Sur'];

export const TEXTO_CODIGO_PENDIENTE = 'El código se genera al enviar.';

const texto = (valor) => String(valor ?? '').trim();
const CODIGO = /^[A-Z]{2}\d{2}[A-Z]{2}-\d+$/;

export const esCodigo = (valor) => CODIGO.test(texto(valor).toUpperCase());

// Lo que identifica a la persona en la puerta y en la búsqueda: su DNI, su código o, si llega sin ninguno,
// esta marca (no viaja al servidor).
export const SIN_DOCUMENTO_CLAVE = 'SIN-DOCUMENTO';
export const CODIGO_INVALIDO = 'El código es como MF97BA-1.';
// Cada familia sin documento de la puerta lleva su propia marca (`SIN-DOCUMENTO:<uuid>`): con una sola, el
// envío sin resultado de una bloqueaba a la siguiente.
export const esClaveSinDocumento = (valor) => typeof valor === 'string'
  && (valor === SIN_DOCUMENTO_CLAVE || valor.startsWith(`${SIN_DOCUMENTO_CLAVE}:`));

// «Es otra persona» vale para los datos que se mandaron: si cambia quién es, se vuelve a preguntar.
export const sinConfirmacionVieja = (cambios, valor = false) => (
  ['nombre', 'apellido', 'fecha_nacimiento'].some((campo) => campo in cambios) ? { ...cambios, otra_persona: valor } : cambios);

export const clavePersona = (valor) => {
  if (esClaveSinDocumento(valor)) return valor;
  return esCodigo(valor) ? texto(valor).toUpperCase() : cleanDigits(valor);
};

// Lo tecleado para buscar a una persona: su DNI (solo dígitos) o su código; vacío si no es ninguno.
export const documentoBuscado = (valor) => {
  if (esCodigo(valor)) return texto(valor).toUpperCase();
  return dniIngresadoValido(valor) ? cleanDigits(valor) : '';
};

export const rotuloDocumento = (dni, codigo) => {
  if (texto(dni)) return `DNI ${formatDni(dni)}`;
  return texto(codigo) ? `Sin documento · ${texto(codigo)}` : 'Sin documento';
};

export const validarSinDocumento = (datos = {}, ahora = new Date()) => {
  const errores = {};
  if (!texto(datos.nombre)) errores.nombre = ['Falta el nombre.'];
  if (!texto(datos.apellido)) errores.apellido = ['Falta el apellido.'];
  if (!['F', 'M', 'X'].includes(texto(datos.sexo).toUpperCase())) errores.sexo = ['Elegí el sexo.'];
  if (!texto(datos.fecha_nacimiento)) {
    errores.fecha_nacimiento = ['Falta la fecha de nacimiento.'];
  } else {
    try {
      const iso = fechaNacimientoIso(datos.fecha_nacimiento);
      if (new Date(`${iso}T00:00:00`).getTime() > ahora.getTime()) errores.fecha_nacimiento = ['La fecha de nacimiento no puede ser futura.'];
    } catch {
      errores.fecha_nacimiento = ['La fecha no es válida: tiene que ser DD/MM/AAAA.'];
    }
  }
  if (!texto(datos.provincia_nacimiento) && !texto(datos.pais_nacimiento)) errores.provincia_nacimiento = ['Elegí la provincia o escribí el otro país.'];
  return errores;
};

// Las claves que suma el envío. El nombre y el apellido los manda cada pantalla como siempre.
export const cuerpoSinDocumento = (datos = {}) => {
  const pais = texto(datos.pais_nacimiento);
  return {
    sin_documento: true,
    sexo: texto(datos.sexo).toUpperCase(),
    fecha_nacimiento: fechaNacimientoIso(datos.fecha_nacimiento),
    provincia_nacimiento: pais ? '' : texto(datos.provincia_nacimiento),
    localidad_nacimiento: pais ? '' : texto(datos.localidad_nacimiento),
    pais_nacimiento: pais,
    otra_persona: datos.otra_persona === true,
  };
};
