// Tiempo máximo de un envío con archivos: una base más lo que pesan. Sin límite, una subida que
// queda colgada con mala señal traba la cola entera. Lo usan los tres módulos.
const ENVIO_TIMEOUT_BASE_MS = 90 * 1000;
const ENVIO_TIMEOUT_POR_MB_MS = 20 * 1000;
export const ENVIO_TIMEOUT_MAX_MS = 4 * 60 * 1000;
const BYTES_POR_MB = 1024 * 1024;
// Sin dato de peso se supone el máximo que se admite por adjunto.
const BYTES_SIN_DATO = 5 * BYTES_POR_MB;

export const timeoutDelEnvio = (bytes = 0) => {
  const mb = Math.max(0, Number(bytes) || 0) / BYTES_POR_MB;
  return Math.min(ENVIO_TIMEOUT_MAX_MS, Math.round(ENVIO_TIMEOUT_BASE_MS + ENVIO_TIMEOUT_POR_MB_MS * mb));
};

export const timeoutDelArchivo = (archivo) => timeoutDelEnvio(Number(archivo?.size) || BYTES_SIN_DATO);
