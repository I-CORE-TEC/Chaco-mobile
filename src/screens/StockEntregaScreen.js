import React, { useCallback, useEffect, useRef, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, ActivityIndicator } from 'react-native';
import CustomButton from '../components/CustomButton';
import { ErrorPlazas } from '../components/PlazasUi';
import { Aviso, Campo, Mensajes, Opciones, TablaCantidades, Tarjeta } from '../components/StockUi';
import { useTheme } from '../context/ThemeContext';
import { useToast } from '../context/ToastContext';
import useCargaStock from '../hooks/useCargaStock';
import useEnvioStock from '../hooks/useEnvioStock';
import {
  PAUSA_BUSQUEDA_DNI_MS, SEXOS, armarEntrega, dniLimpio, dniValido, momentoBusquedaDni, armarLineas, clasificarErrorEscritura, getPersona, getSaldo, hayErrores, postEntrega, textoEspera, textoInsumoCantidad,
  textoLineas, validarEntrega,
} from '../services/stockApi';
import { formatDate } from '../utils/dates';
import { DNI_MAXLENGTH_TECLEADO } from '../utils/dni';
import { keyboardDismissModeFor } from '../utils/teclado';
import { fontSizes } from '../theme';
import InterruptorSiNo from '../components/InterruptorSiNo';
import { esCodigo, rotuloDocumento } from '../utils/sinDocumento';

export const SIN_INSUMOS_CON_SALDO = 'Este edificio no tiene insumos con saldo para entregar.';
const TEXTO_SIN_RED_PERSONA = 'Necesitás conexión para buscar a la persona.';

// Stock · «Entregar a una persona» (§17.1 `entregas/`, §17 `persona/`). DNI → (se busca sola con 8 números, o con 7 tras una
// pausa, una vez por DNI; «Buscar persona» reintenta: nombre e historial) →
// sexo si la persona no está en el legajo → nombre y apellido si el Registro tampoco la tiene; con las cantidades por
// insumo. Solo con conexión y sin cola: el `uuid_cliente` nace al abrir y se conserva en los reintentos (useEnvioStock).
// Un SALDO_INSUFICIENTE muestra los saldos de ahora y deja todo lo cargado para corregir.
export default function StockEntregaScreen({ dispositivoId, edificioId, onListo, onCancelar, onNoEncontrado, onSinModulo, onEnviando, onCambios }) {
  const { theme, typography } = useTheme();
  const { showAlert } = useToast();
  const [dni, setDni] = useState('');
  const [sinDocumento, setSinDocumento] = useState(false);
  const [sexo, setSexo] = useState('');
  const [nombre, setNombre] = useState('');
  const [apellido, setApellido] = useState('');
  const [observacion, setObservacion] = useState('');
  const [cantidades, setCantidades] = useState({});
  const [persona, setPersona] = useState(null);
  const [pideSexo, setPideSexo] = useState(false);
  const [pideNombre, setPideNombre] = useState(false);
  const [buscando, setBuscando] = useState(false);
  const [avisoPersona, setAvisoPersona] = useState('');
  const [rechazos, setRechazos] = useState({});
  const [erroresServidor, setErroresServidor] = useState({});
  const [intentado, setIntentado] = useState(false);

  const cargador = useCallback(() => getSaldo(dispositivoId, edificioId), [dispositivoId, edificioId]);
  const { datos: saldo, error: errorCarga, cargando, recargar } = useCargaStock(cargador, { onNoEncontrado, onSinModulo });
  const insumos = (saldo?.saldos || []).filter((s) => s.cantidad > 0).map((s) => ({ item_id: s.item_id, nombre: s.nombre, unidad: s.unidad, saldo: s.cantidad, activo: s.activo }));

  const hayCambios = dni.trim() !== '' || observacion.trim() !== '' || Object.values(cantidades).some((c) => String(c).trim() !== '');
  const { enviando: enviandoPedido, congelado, sinReintento, aviso, falla, enviar } = useEnvioStock({ hayCambios, onCambios, onEnviando, onListo, onSinModulo, onNoEncontrado });

  // Tras un resultado incierto el formulario queda congelado: solo «Reintentar» (mismo cuerpo) y «Salir».
  const enviando = enviandoPedido || congelado;
  const datos = { dni, cantidades, insumos, rechazos, pideSexo, sexo, pideNombre, nombre, apellido };
  const erroresCliente = intentado ? validarEntrega(datos) : {};
  const erroresDe = (campo) => [...(erroresCliente[campo] ? [erroresCliente[campo]] : []), ...(erroresServidor[campo] || [])];
  const erroresCantidad = { ...(erroresCliente.cantidades || {}) };

  // Búsqueda automática (#1435). `pedido` numera las consultas: cualquier cambio del DNI lo sube y la respuesta que
  // vuelve con otro número (un DNI que ya no está en el campo) se descarta. `consultados` guarda, por DNI, el resultado
  // DEFINITIVO de la consulta (persona del legajo, o «sin legajo: pedir sexo / nombre»): volver a cualquier DNI ya
  // consultado restaura ese estado sin consultar (no gasta el tope SEC-25). Un error (sin red, 5xx, 429) no se guarda:
  // el DNI se puede volver a consultar. La espera del 429 vive en un ref para que el temporizador de los 7 dígitos no
  // lea un valor viejo. `enCurso` (DNI → promesa) evita pedir dos veces lo que ya está volando.
  const pedido = useRef(0);
  const pausa = useRef(null);
  const consultados = useRef(new Map());
  const enCurso = useRef(new Map());
  const esperaPersonaHasta = useRef(0);
  useEffect(() => () => { clearTimeout(pausa.current); pedido.current += 1; }, []);

  const mostrar = (resultado) => {
    setPersona(resultado.respuesta); setPideSexo(resultado.pideSexo); setPideNombre(resultado.pideNombre); setAvisoPersona(resultado.aviso);
    setSexo(resultado.sexo);
  };

  // Una consulta a `persona/`. Devuelve { resultado } o { error } (ya clasificado) y no toca la pantalla: quien la pidió, o
  // quien se engancha a ella mientras vuela (`enCurso`), decide si todavía vale. Lo definitivo entra en `consultados`.
  const consultar = (dniBuscado, sexoBuscado) => {
    const promesa = getPersona(dispositivoId, edificioId, { dni: dniBuscado, sexo: sexoBuscado }).then((respuesta) => {
      // Sin legajo: el Registro necesita el sexo; si ya se mandó y tampoco, se pide nombre y apellido (alta mínima),
      // y el sexo elegido se conserva: la entrega lo manda.
      const resultado = { respuesta, pideSexo: false, pideNombre: false, aviso: '', sexo: '' };
      if (!respuesta.persona && sexoBuscado) { Object.assign(resultado, { pideSexo: true, pideNombre: true, sexo: sexoBuscado, aviso: 'No figura en el Registro. Cargá su nombre y apellido para entregarle.' }); }
      else if (!respuesta.persona) { Object.assign(resultado, { pideSexo: true, aviso: 'No está en el legajo. Elegí el sexo que figura en el DNI y buscá de nuevo, o cargá su nombre y apellido.' }); }
      // La consulta ya se gastó: se guarda aunque el DNI haya cambiado mientras tanto.
      consultados.current.set(dniBuscado, resultado);
      return { resultado };
    }, (e) => {
      const error = clasificarErrorEscritura(e);
      // El tope vale para quien sea el DNI: se anota aunque la respuesta haya llegado tarde.
      if (error.tipo === 'espera' && error.espera) esperaPersonaHasta.current = Date.now() + error.espera;
      return { error };
    }).finally(() => { if (enCurso.current.get(dniBuscado) === promesa) enCurso.current.delete(dniBuscado); });
    enCurso.current.set(dniBuscado, promesa);
    return promesa;
  };

  // `unir`: la búsqueda sola de un DNI que ya está consultándose se engancha a esa consulta en vez de pedir otra.
  const buscar = async (dniBuscado, sexoBuscado, unir = false) => {
    const enVuelo = unir ? enCurso.current.get(dniBuscado) : null;
    if (!enVuelo) {
      const falta = esperaPersonaHasta.current - Date.now();
      if (falta > 0) { setAvisoPersona(textoEspera(falta)); return; }
    }
    const mio = pedido.current + 1;
    pedido.current = mio;
    setBuscando(true);
    setAvisoPersona('');
    try {
      const { resultado, error: c } = await (enVuelo || consultar(dniBuscado, sexoBuscado));
      if (mio !== pedido.current) return;
      if (resultado) mostrar(resultado);
      else if (c.tipo === 'no_encontrado') onNoEncontrado?.();
      else if (c.tipo === 'sin_modulo') onSinModulo?.(c.mensaje);
      else if (c.tipo === 'espera' && c.espera) setAvisoPersona(textoEspera(c.espera));
      else setAvisoPersona(c.tipo === 'sin_red' ? TEXTO_SIN_RED_PERSONA : c.mensaje);
    } finally {
      if (mio === pedido.current) setBuscando(false);
    }
  };

  const cambiarDni = (valor) => {
    setDni(valor);
    clearTimeout(pausa.current);
    pedido.current += 1;
    setBuscando(false);
    // Otra persona: lo averiguado de la anterior no vale (las cantidades se conservan).
    setPersona(null); setPideSexo(false); setPideNombre(false); setAvisoPersona(''); setSexo(''); setNombre(''); setApellido('');
    setErroresServidor((previos) => ({ ...previos, dni: null }));
    const momento = momentoBusquedaDni(valor);
    const limpio = dniLimpio(valor);
    if (!momento) return;
    // DNI ya consultado (el último o uno anterior): no se repite, se vuelve a mostrar lo que dio.
    if (consultados.current.has(limpio)) { mostrar(consultados.current.get(limpio)); return; }
    // Siempre sin sexo: es un DNI nuevo, el sexo se pide después (y con el botón).
    if (momento === 'ya') buscar(limpio, '', true);
    else pausa.current = setTimeout(() => { if (!consultados.current.has(limpio)) buscar(limpio, '', true); }, PAUSA_BUSQUEDA_DNI_MS);
  };

  const cambiarSinDocumento = (valor) => { setSinDocumento(valor); cambiarDni(''); };

  const buscarPersona = async () => {
    setIntentado(true);
    if (!dniValido(dni)) return;
    clearTimeout(pausa.current);
    await buscar(dniLimpio(dni), pideSexo ? sexo : '');
  };

  const mandar = async () => {
    setErroresServidor({});
    setRechazos({});
    const lineas = armarLineas(cantidades, insumos);
    // Con nombre y apellido (alta mínima) el sexo es opcional: se manda lo que haya.
    const r = await enviar((uuid) => postEntrega(dispositivoId, edificioId, armarEntrega({
      uuid_cliente: uuid, dni, lineas, sexo: pideSexo ? sexo : '', nombre: pideSexo || pideNombre ? nombre : '',
      apellido: pideSexo || pideNombre ? apellido : '', observacion,
    })), 'Entrega registrada.', { lineas });
    if (r.ok || !r.clasificacion) return;
    const c = r.clasificacion;
    if (c.tipo === 'saldo_insuficiente') setRechazos(Object.fromEntries(c.saldos.map((s) => [s.item_id, s])));
    else if (c.tipo === 'persona_sin_datos') { if (c.pideSexo) setPideSexo(true); else setPideNombre(true); } else if (c.tipo === 'validacion') setErroresServidor(c.errores || {});
  };

  const entregar = () => {
    if (enviandoPedido || congelado) return;
    setIntentado(true);
    if (hayErrores(validarEntrega(datos))) return;
    const lineas = armarLineas(cantidades, insumos);
    showAlert('Entregar insumos', `Se descuentan del stock de este edificio y se asientan a nombre de ${esCodigo(dni) ? `la persona con código ${dni.trim()}` : `DNI ${dni.trim()}`}:\n${textoLineas(lineas, insumos)}\nNo se puede deshacer desde la app.`, [
      { text: 'Revisar', style: 'cancel' },
      { text: 'Entregar', onPress: mandar },
    ]);
  };

  if (cargando && !saldo) return <View style={styles.centro}><ActivityIndicator size="large" color={theme.colors.primary} accessibilityLabel="Cargando el saldo" /></View>;
  if (errorCarga && !saldo) return <View style={styles.centro}><ErrorPlazas mensaje={errorCarga.mensaje} onReintentar={recargar} /></View>;

  const ayuda = [styles.ayuda, { color: theme.colors.textMuted, fontFamily: typography.medium }];
  const sub = [styles.sub, { color: theme.colors.text, fontFamily: typography.medium }];
  return (
    <ScrollView style={{ flex: 1, backgroundColor: theme.colors.background }} contentContainerStyle={styles.content}
      keyboardShouldPersistTaps="handled" keyboardDismissMode={keyboardDismissModeFor('on-drag')}>
      <Aviso mensaje={aviso} tono={['sin_red', 'espera'].includes(falla?.tipo) ? 'warning' : 'danger'} />

      <Tarjeta titulo="¿A quién?" ayuda="Se busca en el legajo; si no está, en el Registro con el sexo.">
        <InterruptorSiNo titulo="No tiene documento" valor={sinDocumento} onChange={cambiarSinDocumento} deshabilitado={enviando} />
        <Campo etiqueta={sinDocumento ? 'Código * (MF97BA-1)' : 'DNI *'} valor={dni} errores={erroresDe('dni')} deshabilitado={enviando}
          onCambiar={(valor) => cambiarDni(sinDocumento ? valor.toUpperCase() : valor)} teclado={sinDocumento ? 'default' : 'number-pad'} maxLength={DNI_MAXLENGTH_TECLEADO} />
        {pideSexo ? <Opciones etiqueta="Sexo *" opciones={SEXOS} elegida={sexo} onElegir={setSexo} deshabilitado={enviando} errores={erroresDe('sexo')} /> : null}
        {pideSexo || pideNombre ? (
          <>
            <Campo etiqueta={pideNombre ? 'Nombre *' : 'Nombre (si no sabés el sexo)'} valor={nombre} onCambiar={setNombre} errores={erroresDe('nombre')} deshabilitado={enviando} />
            <Campo etiqueta={pideNombre ? 'Apellido *' : 'Apellido (si no sabés el sexo)'} valor={apellido} onCambiar={setApellido} errores={erroresDe('apellido')} deshabilitado={enviando} />
          </>
        ) : null}
        <Aviso mensaje={avisoPersona} tono="warning" icono="information-circle-outline" />
        <CustomButton title={buscando ? 'Buscando…' : 'Buscar persona'} variant="secondary" iconLeft="search-outline" loading={buscando} disabled={buscando || enviando} onPress={buscarPersona} />
        {persona?.persona ? (
          <Text accessibilityLiveRegion="polite" style={[styles.nombre, { color: theme.colors.text, fontFamily: typography.bold }]}>
            {[persona.persona.nombre, persona.persona.apellido].filter(Boolean).join(' ') || rotuloDocumento(persona.persona.dni, dni)}
          </Text>
        ) : null}
        {persona ? (
          <View style={styles.historial}>
            <Text style={[styles.etiqueta, { color: theme.colors.text, fontFamily: typography.semibold }]}>Entregas anteriores</Text>
            {persona.historial.length === 0 ? <Text style={ayuda}>No recibió insumos antes.</Text> : null}
            {persona.historial.map((entrega, i) => (
              <View key={`h${i}`} accessible accessibilityLabel={`${entrega.creado_en ? formatDate(entrega.creado_en, { includeTime: true }) : ''}, ${entrega.institucion}: ${entrega.lineas.map((l) => textoInsumoCantidad(l.nombre, l.cantidad, l.unidad)).join(', ')}`}>
                <Text style={sub}>{`${entrega.creado_en ? formatDate(entrega.creado_en, { includeTime: true }) : 'Sin fecha'} · ${entrega.institucion}`}</Text>
                <Text style={ayuda}>{entrega.lineas.map((l) => textoInsumoCantidad(l.nombre, l.cantidad, l.unidad)).join(', ')}</Text>
              </View>
            ))}
          </View>
        ) : null}
      </Tarjeta>

      <Tarjeta titulo="¿Qué se entrega?" ayuda="Cargá la cantidad de cada insumo. Lo que dejes en blanco no se entrega.">
        <TablaCantidades insumos={insumos} valores={cantidades} onCambiar={(id, valor) => setCantidades((p) => ({ ...p, [id]: valor }))}
          errores={erroresCantidad} rechazos={rechazos} deshabilitado={enviando} vacio={SIN_INSUMOS_CON_SALDO} />
        <Mensajes lista={[...(erroresCliente.lineas ? [erroresCliente.lineas] : []), ...(erroresServidor.lineas || []), ...(erroresServidor.item_id || [])]} prefijo="lineas" />
      </Tarjeta>

      <Tarjeta titulo="Observación">
        <Campo etiqueta="Observación (opcional)" valor={observacion} onCambiar={setObservacion} multilinea maxLength={500} deshabilitado={enviando}
          errores={erroresDe('observacion')} />
        <Mensajes lista={[...(erroresServidor.non_field_errors || []), ...(erroresServidor.persona || [])]} prefijo="nf" />
      </Tarjeta>

      <CustomButton title={congelado ? 'Reintentar' : 'Entregar'} size="L" iconLeft="checkmark-circle-outline" loading={enviandoPedido}
        disabled={enviandoPedido || sinReintento || insumos.length === 0} onPress={congelado ? mandar : entregar} />
      <CustomButton title={congelado ? 'Salir' : 'Cancelar'} size="L" variant="secondary" disabled={enviandoPedido} onPress={() => onCancelar?.()} />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: { padding: 16, paddingBottom: 40, gap: 12 },
  centro: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24, gap: 12 },
  nombre: { fontSize: fontSizes.base },
  etiqueta: { fontSize: fontSizes.sm },
  sub: { fontSize: fontSizes.sm },
  ayuda: { fontSize: fontSizes.xs },
  historial: { gap: 6 },
});
