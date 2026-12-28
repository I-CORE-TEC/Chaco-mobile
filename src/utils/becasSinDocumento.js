// Becas: el titular sin documento (contrato §19). El caso viaja sin DNI y con su nacimiento declarado;
// en los campos del formulario vinculados al DNI va el mismo texto que pone el back (`core.dni.SIN_DOCUMENTO`).
import { cuerpoSinDocumento } from '../utils/sinDocumento';

export const BECAS_SIN_DOCUMENTO = 'Sin documento';

// Del formulario de la persona en la pantalla a `datos_identificacion`.
export const identificacionSinDocumento = (persona) => {
  const cuerpo = cuerpoSinDocumento({ ...persona, sexo: persona.dni_sexo });
  const { provincia_nacimiento: provincia, localidad_nacimiento: localidad, pais_nacimiento: pais, otra_persona: _, ...resto } = cuerpo;
  return {
    ...resto,
    nombre: String(persona.nombres || '').trim(),
    apellido: String(persona.apellido || '').trim(),
    nacimiento: pais ? { pais } : { provincia, ...(localidad ? { localidad } : {}) },
    origen: 'manual',
  };
};

// La vuelta, para corregir un envío que el servidor rechazó.
export const personaSinDocumento = (identificacion = {}) => (identificacion.sin_documento !== true ? {} : {
  sin_documento: true,
  dni_numero: BECAS_SIN_DOCUMENTO,
  provincia_nacimiento: identificacion.nacimiento?.provincia || '',
  localidad_nacimiento: identificacion.nacimiento?.localidad || '',
  pais_nacimiento: identificacion.nacimiento?.pais || '',
});
