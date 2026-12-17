const {test} = require('node:test');
const assert = require('node:assert/strict');
const {setup} = require('./helpers/mobile-runtime.cjs');
const tabla = require('./fixtures/condiciones_paridad.json');

// La tabla compartida del motor de condiciones (back: programas/tests/condiciones_paridad.json,
// #895). La evalúan el servidor, el navegador y, desde el grupo repetible (issue 1499 del back),
// la app: `ocultos` es lo que el servidor oculta y `efectivas`, lo que guarda (con las filas de un
// loop ya podadas fila por fila). Se copia tal cual: si cambia allá, se vuelve a copiar.
const [anio, mes, dia] = tabla.hoy.split('-').map(Number);
const hoy = new Date(anio, mes - 1, dia);

tabla.casos.forEach(caso => {
  caso.variantes.forEach((variante, n) => {
    test(`${caso.caso} #${n}`, async () => {
      const {conditions} = await setup();
      const resultado = conditions.aplicar(caso.items, variante.respuestas, hoy);
      const todas = caso.items.map(item => item.clave).sort();
      assert.deepEqual([...resultado.visibles, ...resultado.ocultos].sort(), todas);
      assert.deepEqual([...resultado.ocultos].sort(), [...variante.ocultos].sort());
      // El motor corre en otro contexto (vm): se compara el contenido, no el prototipo.
      if (variante.efectivas) assert.deepEqual(JSON.parse(JSON.stringify(resultado.efectivas)), variante.efectivas);
    });
  });
});
