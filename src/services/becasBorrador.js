import AsyncStorage from '@react-native-async-storage/async-storage';
import * as FileSystem from 'expo-file-system/legacy';
import { Platform } from 'react-native';
import { getStoredBecasUser } from './becasApi';

// Borrador de «Agregar persona» en Becas: uno por usuario y relevamiento. Tiene datos personales, así
// que vence a las 48 h, se borra al enviar y al cerrar sesión, y solo lo ve quien lo cargó. Si la
// sesión se corta sola se conserva, para que esa persona pueda retomarlo al volver a entrar.
const PREFIJO = 'becas:borrador:';
export const VIDA_BORRADOR_BECAS_MS = 48 * 60 * 60 * 1000;
export const DIR_ARCHIVOS_FORMULARIO = `${FileSystem.documentDirectory || ''}dynamic-question-images`;

const prefijoDe = (ownerId) => `${PREFIJO}${ownerId}:`;
const ownerActual = async () => {
  const user = await getStoredBecasUser();
  return user?.id == null ? '' : String(user.id);
};

// De a una y en orden: un guardado que quedó en camino no revive el borrador que se borró después.
let cola = Promise.resolve();
const enOrden = (tarea) => {
  const resultado = cola.then(tarea, tarea);
  cola = resultado.catch(() => {});
  return resultado;
};

const parsear = (raw) => {
  try {
    const valor = JSON.parse(raw || 'null');
    return valor && typeof valor === 'object' ? valor : null;
  } catch {
    return null;
  }
};
const vigente = (borrador) => !!borrador && Date.now() - Number(borrador.guardado_en || 0) < VIDA_BORRADOR_BECAS_MS;

const clavesDeBorradores = async () => (await AsyncStorage.getAllKeys())
  .filter((clave) => String(clave).startsWith(PREFIJO));

const borrarArchivo = async (uri) => {
  if (Platform.OS === 'web' || !String(uri || '').startsWith(`${DIR_ARCHIVOS_FORMULARIO}/`)) return;
  try {
    await FileSystem.deleteAsync(uri, { idempotent: true });
  } catch {
    // Lo vuelve a intentar la próxima depuración.
  }
};

const urisDe = (valores) => Object.values(valores || {}).map((valor) => valor?.uri).filter(Boolean);

// En la web una URL blob: no sobrevive a recargar: esos archivos no van al borrador (una data: URI,
// como la firma, sí). La vista previa en base64 no se guarda: el archivo ya está en el teléfono.
export const valoresParaBorrador = (valores = {}) => {
  const guardables = {};
  let sinArchivos = false;
  for (const [clave, valor] of Object.entries(valores)) {
    if (!valor?.uri) {
      guardables[clave] = valor;
    } else if (Platform.OS === 'web' && !String(valor.uri).startsWith('data:')) {
      sinArchivos = true;
    } else {
      const { dataUri, ...resto } = valor;
      guardables[clave] = resto;
    }
  }
  return { valores: guardables, sinArchivos };
};

export const guardarBorradorBecas = (relevamientoId, { valores, ...resto }) => enOrden(async () => {
  try {
    const ownerId = await ownerActual();
    if (!ownerId) return false;
    const guardable = valoresParaBorrador(valores);
    await AsyncStorage.setItem(`${prefijoDe(ownerId)}${relevamientoId}`, JSON.stringify({
      ...resto, ...guardable, sinArchivos: guardable.sinArchivos || !!resto.sinArchivos, guardado_en: Date.now(),
    }));
    return true;
  } catch {
    // Sin espacio o sin storage: se sigue sin borrador.
    return false;
  }
});

export const leerBorradorBecas = (relevamientoId) => enOrden(async () => {
  try {
    const ownerId = await ownerActual();
    if (!ownerId) return null;
    const borrador = parsear(await AsyncStorage.getItem(`${prefijoDe(ownerId)}${relevamientoId}`));
    if (!vigente(borrador)) return null;
    const valores = { ...(borrador.valores || {}) };
    let { sinArchivos } = borrador;
    if (Platform.OS !== 'web') {
      for (const [clave, valor] of Object.entries(valores)) {
        if (!valor?.uri || !String(valor.uri).startsWith('file:')) continue;
        if ((await FileSystem.getInfoAsync(valor.uri)).exists) continue;
        delete valores[clave];
        sinArchivos = true;
      }
    }
    return { ...borrador, valores, sinArchivos: !!sinArchivos };
  } catch {
    return null;
  }
});

// `valores`: lo que tenía el formulario al enviarse, por si algún archivo no llegó a un borrador.
export const borrarBorradorBecas = (relevamientoId, valores = {}) => enOrden(async () => {
  try {
    const ownerId = await ownerActual();
    if (!ownerId) return;
    const clave = `${prefijoDe(ownerId)}${relevamientoId}`;
    const guardado = parsear(await AsyncStorage.getItem(clave));
    await AsyncStorage.removeItem(clave);
    for (const uri of new Set([...urisDe(guardado?.valores), ...urisDe(valores)])) await borrarArchivo(uri);
  } catch {
    // Queda un borrador viejo, que vence solo.
  }
});

export const hayBorradoresBecas = async () => {
  try {
    const ownerId = await ownerActual();
    if (!ownerId) return false;
    const claves = (await clavesDeBorradores()).filter((clave) => clave.startsWith(prefijoDe(ownerId)));
    for (const clave of claves) if (vigente(parsear(await AsyncStorage.getItem(clave)))) return true;
    return false;
  } catch {
    return false;
  }
};

// Deja solo los borradores vigentes de `ownerId` (sin él, ninguno) y borra los archivos del
// formulario que ningún borrador usa. Se llama sin ningún formulario abierto.
export const depurarBorradoresBecas = (ownerId = null) => enOrden(async () => {
  const enUso = new Set();
  for (const clave of await clavesDeBorradores()) {
    const borrador = parsear(await AsyncStorage.getItem(clave));
    if (ownerId != null && clave.startsWith(prefijoDe(ownerId)) && vigente(borrador)) {
      urisDe(borrador.valores).forEach((uri) => enUso.add(uri.split('/').pop()));
    } else {
      await AsyncStorage.removeItem(clave);
    }
  }
  if (Platform.OS === 'web' || !(await FileSystem.getInfoAsync(DIR_ARCHIVOS_FORMULARIO)).exists) return;
  for (const nombre of await FileSystem.readDirectoryAsync(DIR_ARCHIVOS_FORMULARIO)) {
    if (!enUso.has(nombre)) await borrarArchivo(`${DIR_ARCHIVOS_FORMULARIO}/${nombre}`);
  }
});
