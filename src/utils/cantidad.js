// Cómo se lee una cantidad con su unidad, igual en toda la app (Stock y Recibir kits).
const numero = (valor) => (Number.isFinite(Number(valor)) ? Number(valor) : 0);

// «18 · unidad» / «18». El punto medio separa la cantidad de la unidad: una unidad numérica («10») pegada a la
// cantidad se leía como un solo número («12 10» → 1210) (#1438).
export const textoCantidad = (cantidad, unidadTexto = '') => `${numero(cantidad)}${unidadTexto ? ` · ${unidadTexto}` : ''}`;

// «Colchón: 18 · unidad». Criterio único cuando van el insumo y su cantidad juntos (saldo, historial, avisos).
export const textoInsumoCantidad = (nombre, cantidad, unidadTexto = '') => `${nombre}: ${textoCantidad(cantidad, unidadTexto)}`;
