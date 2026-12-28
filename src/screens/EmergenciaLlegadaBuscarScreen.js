import React, { useEffect, useRef, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, Pressable, ActivityIndicator, Platform } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import TextInput from '../components/FormInput';
import CustomButton from '../components/CustomButton';
import InterruptorSiNo from '../components/InterruptorSiNo';
import { useTheme } from '../context/ThemeContext';
import { useToast } from '../context/ToastContext';
import {
  TEXTO_REINTENTAR_LECTURA, TEXTO_SIN_RED, abrirSesion, buscar, clasificarErrorLlegada, escucharRed, hayConexion, pasoDeBusqueda,
  accionesSinDerivacion, textoDerivadaAOtroEdificio, PRIORIDADES, cargarDerivaciones, cargarDetalleDerivacion, textoDePersonas, tituloDeFamilia,
  motivoSinAccionesConCaso, preguntaDelCasoAbierto, resolverCasoAbierto, resumenDelCasoAbierto, situacionDelCasoAbierto, nuevaClaveSinDocumento, puertasSinDocumentoPendientes,
} from '../services/emergenciaLlegadas';
import { DNI_MAXLENGTH_TECLEADO, cleanDigits, tecleadoDniSinBorrar } from '../utils/dni';
import { clavePersona, esClaveSinDocumento } from '../utils/sinDocumento';
import { formatDate } from '../utils/dates';
import { statusTones } from '../theme/statusBadges';
import { keyboardDismissModeFor } from '../utils/teclado';
import { fontSizes, radii } from '../theme';

export const TITULO_BUSCAR = 'Buscar a la familia';
export const TEXTO_SIN_ACCIONES = 'Tu usuario no puede ingresar a la familia ni avisar a la mesa desde este dispositivo. Consultá con quien administra tu acceso.';
export const TITULO_DERIVACIONES = 'Derivaciones por aceptar';
export const AYUDA_DNI = 'El DNI del responsable o de cualquier persona ya confirmada de la familia.';
export const AYUDA_SIN_DOCUMENTO = 'Si ya tiene código, buscala con él. Si no, cargá a la familia.';
export const TITULO_CARGAR_SIN_DOCUMENTO = 'Cargar familia sin documento';

// M2-1 · Buscar a la familia por DNI (§13.2) en un dispositivo. Con conexión: sin red se bloquea con
// aviso. El token y el usuario se fijan al abrir la pantalla (abrirSesion); una respuesta que llega
// con otra sesión, o después de salir, se descarta.
// - DERIVACION PENDIENTE → `onDerivacion(busqueda)` (M2-2); ACEPTADA → `onIntegrantes(caso, dni)`.
// - SIN_DERIVACION y ALOJADA se muestran acá. Sin derivación, «Ingresar igual» (solo con camas libres) y
//   «Avisar a la mesa» (§13.10) abren el Formulario 1 de la puerta: `onSinDerivacion(accion, busqueda)`,
//   con `accion` 'ingresar' o 'avisar'.
// - Si la familia ya tiene un caso abierto (Cambio 579) se muestra cuál es y las dos acciones se mandan desde acá,
//   con confirmación y sin Formulario 1 (§13.10.1). Ingresada → `onIntegrantes`; avisada, se queda en el buscador.
//   `onEnviando(bool)`: hay un envío en curso.
// - 429: cuenta regresiva con Retry-After; 404 → `onNoEncontrado`; 403 SIN_MODULO → `onSinModulo(mensaje)`.
// `dniInicial` y `autoBuscar`: la recarga por `estado_actual` (§13.1) vuelve acá con el DNI, y con
// DERIVADO busca sola. `esperaHasta` (ms) y `onEspera(hasta)`: la cuenta del 429 vive en el padre y
// sobrevive a volver y re-entrar (el tope es del usuario, no de la pantalla).
export default function EmergenciaLlegadaBuscarScreen({
  dispositivo, dniInicial = '', autoBuscar = false, esperaHasta: esperaInicial = 0, onEspera,
  onDerivacion, onIntegrantes, onNoEncontrado, onSinModulo, onSinDerivacion, onDerivacionDeLista,
  onConflictoDeLista, onDerivacionNoDisponible, onEnviando,
}) {
  const { theme, typography } = useTheme();
  const { showAlert, showToast } = useToast();
  const [sesion, setSesion] = useState(null);
  const [errorSesion, setErrorSesion] = useState('');
  const [sinDocumento, setSinDocumento] = useState(dniInicial !== '' && clavePersona(dniInicial) !== cleanDigits(dniInicial));
  const [dni, setDni] = useState(esClaveSinDocumento(dniInicial) ? '' : clavePersona(dniInicial));
  const [pendientes, setPendientes] = useState([]);
  const [buscando, setBuscando] = useState(false);
  const [resultado, setResultado] = useState(null);
  const [errorDni, setErrorDni] = useState([]);
  const [falla, setFalla] = useState(null);
  const [sinRed, setSinRed] = useState(false);
  const [esperaHasta, setEsperaHasta] = useState(esperaInicial);
  const [ahora, setAhora] = useState(Date.now());
  const [derivaciones, setDerivaciones] = useState([]);
  const [abriendo, setAbriendo] = useState(null);
  const [fallaLista, setFallaLista] = useState(null);
  const [reintentoLista, setReintentoLista] = useState(0);
  const [falloAbrir, setFalloAbrir] = useState(null);
  const [resolviendo, setResolviendo] = useState(null);
  const montado = useRef(true);
  const buscandoRef = useRef(false);

  useEffect(() => {
    montado.current = true;
    (async () => {
      try {
        const abierta = await abrirSesion();
        if (!montado.current) return;
        setSesion(abierta);
        if (autoBuscar && dniInicial && !esClaveSinDocumento(dniInicial) && !(esperaInicial > Date.now())) ejecutar(abierta, clavePersona(dniInicial));
      } catch (e) {
        if (montado.current) setErrorSesion(e?.message || 'No hay sesión iniciada.');
      }
    })();
    hayConexion().then((hay) => { if (montado.current) setSinRed(!hay); }).catch(() => {});
    const dejarDeEscuchar = escucharRed((hay) => { if (montado.current) setSinRed(!hay); });
    return () => {
      montado.current = false;
      dejarDeEscuchar();
    };
  }, [dispositivo?.id]);

  // La lista de familias derivadas a la sede, antes del buscador. Vacía: solo el buscador. Si falla la lectura,
  // aviso con «Reintentar» y el buscador sigue usable. Se vuelve a pedir al volver la red.
  useEffect(() => {
    if (!sesion || sinRed) return;
    let vigente = true;
    cargarDerivaciones(sesion, dispositivo.id).then(({ filas, falla }) => {
      if (!vigente || !montado.current) return;
      setDerivaciones(filas);
      setFallaLista(falla);
    });
    return () => { vigente = false; };
  }, [sesion, sinRed, dispositivo?.id, reintentoLista]);

  const esperando = esperaHasta > ahora;
  useEffect(() => {
    if (!esperando) return undefined;
    const timer = setInterval(() => setAhora(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [esperando]);

  const empezarEspera = (ms) => {
    const t = Date.now();
    setAhora(t);
    setEsperaHasta(t + ms);
    onEspera?.(t + ms);
  };

  const ejecutar = async (base, valor) => {
    if (buscandoRef.current || !base) return;
    buscandoRef.current = true;
    setBuscando(true);
    setFalla(null);
    setErrorDni([]);
    setResultado(null);
    try {
      const busqueda = await buscar(base, dispositivo.id, valor);
      if (!montado.current) return;
      const paso = pasoDeBusqueda(busqueda);
      if (paso === 'derivacion') {
        onDerivacion?.(busqueda);
        return;
      }
      if (paso === 'integrantes') {
        onIntegrantes?.(busqueda.derivacion.caso, busqueda.dni || valor);
        return;
      }
      setResultado(busqueda);
    } catch (e) {
      if (!montado.current) return;
      const c = e?.clasificacion || clasificarErrorLlegada(e, { campos: ['dni'] });
      if (c.tipo === 'obsoleto') return;
      if (c.tipo === 'no_encontrado') {
        onNoEncontrado?.();
        return;
      }
      if (c.tipo === 'sin_modulo') {
        onSinModulo?.(c.mensaje);
        return;
      }
      if (c.tipo === 'sin_red') {
        setSinRed(true);
        return;
      }
      if (c.tipo === 'validacion') {
        setErrorDni(c.errores?.dni || []);
        if (c.errores?.generales?.length) setFalla({ tipo: 'rechazo', mensaje: c.errores.generales.join('\n') });
        return;
      }
      if (c.espera) empezarEspera(c.espera);
      setFalla(c);
    } finally {
      buscandoRef.current = false;
      if (montado.current) setBuscando(false);
    }
  };

  // Tocar una fila: se trae la derivación completa y se abre el mismo flujo de aceptar o rechazar. 409 →
  // `onConflictoDeLista` (muestra el detail y recarga la lista); 404 → `onDerivacionNoDisponible`. Un solo pedido a la vez.
  const abrirFila = async (fila) => {
    if (buscandoRef.current || !sesion) return;
    buscandoRef.current = true;
    setAbriendo(fila.id);
    setFalloAbrir(null);
    try {
      const { busqueda } = await cargarDetalleDerivacion(sesion, fila);
      if (!montado.current) return;
      onDerivacionDeLista?.(busqueda);
    } catch (e) {
      if (!montado.current) return;
      const c = e?.clasificacion || clasificarErrorLlegada(e);
      if (c.tipo === 'obsoleto') return;
      if (c.tipo === 'conflicto') onConflictoDeLista?.(c);
      else if (c.tipo === 'no_encontrado') onDerivacionNoDisponible?.();
      else if (c.tipo === 'sin_modulo') onSinModulo?.(c.mensaje);
      else if (c.tipo === 'sin_red') setSinRed(true);
      else setFalloAbrir({ fila, tipo: c.tipo, mensaje: c.mensaje });
    } finally {
      buscandoRef.current = false;
      if (montado.current) setAbriendo(null);
    }
  };

  // §13.10.1. Salga como salga, el resultado mostrado ya es viejo: se limpia y se vuelve a buscar con el mismo DNI.
  // Salvo el 400 `plazas`: el caso no cambió, solo se ocuparon las camas. Queda «Avisar a la mesa», si se puede.
  const mandarConCaso = async (accion, busqueda) => {
    if (buscandoRef.current || !sesion) return;
    buscandoRef.current = true;
    setResolviendo(accion);
    setFalla(null);
    onEnviando?.(true);
    let ingresado = null;
    try {
      const r = await resolverCasoAbierto(sesion, dispositivo.id, busqueda.dni, accion);
      if (!montado.current) return;
      const numero = r.caso?.numero || busqueda.caso_abierto.numero;
      if (accion === 'avisar') {
        showToast({ type: 'success', message: `Aviso sumado al caso ${numero}. Cuando la mesa la derive, buscá a la familia de nuevo.` });
      } else {
        const camas = r.reservadas === 1 ? '1 cama reservada' : `${r.reservadas} camas reservadas`;
        const faltan = r.faltantes > 0 ? `, ${r.faltantes === 1 ? 'falta 1' : `faltan ${r.faltantes}`}` : '';
        showToast({ type: r.faltantes > 0 ? 'warning' : 'success', message: `Caso ${numero} · ingreso en curso · ${camas}${faltan}.` });
        ingresado = r.caso || busqueda.caso_abierto;
      }
      setResultado(null);
    } catch (e) {
      if (!montado.current) return;
      const c = e?.clasificacion || clasificarErrorLlegada(e);
      if (c.tipo === 'obsoleto') return;
      if (c.tipo === 'sin_red') setSinRed(true);
      else if (c.tipo === 'no_encontrado') onNoEncontrado?.();
      else if (c.tipo === 'sin_modulo') onSinModulo?.(c.mensaje);
      else {
        if (c.espera) empezarEspera(c.espera);
        const sinCamas = accion === 'ingresar' && c.tipo === 'validacion' && c.errores?.plazas?.length > 0;
        if (sinCamas && busqueda.puede_avisar_a_la_mesa === true) setResultado({ ...busqueda, plazas_libres: 0, puede_ingresar_con_caso: false });
        else if (c.tipo !== 'espera') setResultado(null);
        setFalla(c);
      }
    } finally {
      buscandoRef.current = false;
      onEnviando?.(false);
      if (montado.current) setResolviendo(null);
    }
    if (ingresado) onIntegrantes?.(ingresado, busqueda.dni);
  };

  const tocarAccion = (accion) => {
    const caso = resultado?.caso_abierto;
    if (!caso) {
      onSinDerivacion?.(accion, resultado);
      return;
    }
    const titulo = accion === 'avisar' ? 'Avisar a la mesa' : 'Ingresar con este caso';
    showAlert(titulo, preguntaDelCasoAbierto(accion, caso), [
      { text: 'Volver', style: 'cancel' },
      { text: titulo, onPress: () => mandarConCaso(accion, resultado) },
    ]);
  };

  const tocarBuscar = async () => {
    if (buscandoRef.current || !sesion || esperando) return;
    // Se toma antes de mirar la red: dos toques seguidos no pasan los dos.
    buscandoRef.current = true;
    const hay = await hayConexion();
    buscandoRef.current = false;
    if (!hay) {
      if (montado.current) setSinRed(true);
      return;
    }
    if (montado.current) setSinRed(false);
    await ejecutar(sesion, dni);
  };

  const cambiarSinDocumento = (valor) => {
    setSinDocumento(valor);
    setDni('');
    setErrorDni([]);
    setResultado(null);
  };
  // La familia sin documento no se puede buscar: va derecho al formulario de la puerta. Las camas no se saben.
  const cargarSinDocumento = (clave = nuevaClaveSinDocumento(), accion = 'ingresar') => (
    onSinDerivacion?.(accion, { dni: clave, plazas_libres: null, sinBuscar: true }));
  useEffect(() => {
    if (!sesion || !sinDocumento) return;
    puertasSinDocumentoPendientes(sesion, dispositivo.id).then((filas) => { if (montado.current) setPendientes(filas); }).catch(() => {});
  }, [sesion, sinDocumento, dispositivo?.id]);

  const cambiarDni = (texto) => {
    setDni(sinDocumento ? String(texto).toUpperCase() : tecleadoDniSinBorrar(texto));
    setErrorDni([]);
    setResultado(null);
  };

  if (errorSesion) {
    return <View style={styles.centro}><Text style={[styles.texto, { color: theme.colors.text, fontFamily: typography.medium }]}>{errorSesion}</Text></View>;
  }

  // Texto de estado siempre sobre su propio fondo (statusTones): se lee igual en tema claro y oscuro.
  const avisoDe = (tono, texto, icono, clave) => (
    <View key={clave} accessibilityRole="alert" style={[styles.aviso, { backgroundColor: statusTones[tono].bg, borderColor: statusTones[tono].bd }]}>
      {icono ? <Ionicons name={icono} size={18} color={statusTones[tono].tx} accessible={false} importantForAccessibility="no" /> : null}
      <Text style={[styles.flex, styles.texto, { color: statusTones[tono].tx, fontFamily: typography.semibold }]}>{texto}</Text>
    </View>
  );
  const insignia = (tono, texto) => (
    <View style={[styles.insignia, { backgroundColor: statusTones[tono].bg, borderColor: statusTones[tono].bd }]}>
      <Text style={[styles.ayuda, { color: statusTones[tono].tx, fontFamily: typography.semibold }]}>{texto}</Text>
    </View>
  );
  const tarjeta = [styles.card, { backgroundColor: theme.colors.surface, borderColor: theme.colors.border }];
  const ayuda = [styles.ayuda, { color: theme.colors.textMuted, fontFamily: typography.medium }];

  const segundos = Math.max(1, Math.ceil((esperaHasta - ahora) / 1000));
  const tituloBoton = esperando ? `Buscar en ${segundos} s` : 'Buscar';
  const paso = resultado ? pasoDeBusqueda(resultado) : null;
  const camas = resultado?.plazas_libres ?? 0;
  const acciones = accionesSinDerivacion(resultado);
  const casoAbierto = resultado?.caso_abierto || null;
  // Cambio 553: derivada a otro edificio del dispositivo; el mensaje del back nombra el edificio.
  const otroEdificio = resultado?.derivada_a_otro_edificio === true;

  return (
    <ScrollView style={{ flex: 1, backgroundColor: theme.colors.background }} contentContainerStyle={styles.content}
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode={keyboardDismissModeFor(Platform.OS === 'ios' ? 'interactive' : 'on-drag')}>
      {sinRed ? avisoDe('warning', TEXTO_SIN_RED, 'cloud-offline-outline') : null}

      {fallaLista ? (
        <View style={styles.lista}>
          {avisoDe('warning', fallaLista.mensaje)}
          <CustomButton title="Reintentar" variant="secondary" iconLeft="refresh" onPress={() => setReintentoLista((n) => n + 1)} />
        </View>
      ) : null}

      {derivaciones.length ? (
        <View style={styles.lista}>
          <Text accessibilityRole="header" style={[styles.titulo, { color: theme.colors.text, fontFamily: typography.bold }]}>{TITULO_DERIVACIONES}</Text>
          {derivaciones.map((fila) => {
            const [prioridad, tono] = PRIORIDADES[fila.prioridad] || [null, 'gray'];
            const vence = fila.vence_en ? `Vence ${formatDate(fila.vence_en, { includeTime: true })}` : null;
            const resumen = [textoDePersonas(fila.personas), fila.caso_numero ? `Caso ${fila.caso_numero}` : null].filter(Boolean).join(' · ');
            const colores = fila.por_vencer
              ? { backgroundColor: statusTones.warning.bg, borderColor: statusTones.warning.bd }
              : { backgroundColor: theme.colors.surface, borderColor: theme.colors.border };
            return (
              <Pressable key={String(fila.id)} accessibilityRole="button" disabled={sinRed || abriendo != null}
                accessibilityLabel={[tituloDeFamilia(fila), resumen, prioridad, fila.por_vencer ? 'Por vencer' : null, vence, fila.edificio?.nombre].filter(Boolean).join(', ')}
                onPress={() => abrirFila(fila)}
                style={({ pressed }) => [styles.fila, colores, pressed && styles.presionada]}>
                <View style={styles.cuerpo}>
                  <Text style={[styles.titulo, { color: fila.por_vencer ? statusTones.warning.tx : theme.colors.text, fontFamily: typography.bold }]}>{tituloDeFamilia(fila)}</Text>
                  <Text style={[styles.texto, { color: fila.por_vencer ? statusTones.warning.tx : theme.colors.text, fontFamily: typography.medium }]}>{resumen}</Text>
                  <View style={styles.insignias}>
                    {prioridad ? insignia(tono, prioridad) : null}
                    {fila.por_vencer ? insignia('warning', 'Por vencer') : null}
                  </View>
                  {vence ? <Text style={[styles.ayuda, { color: fila.por_vencer ? statusTones.warning.tx : theme.colors.textMuted, fontFamily: typography.medium }]}>{vence}</Text> : null}
                  {fila.edificio ? <Text style={[styles.ayuda, { color: fila.por_vencer ? statusTones.warning.tx : theme.colors.textMuted, fontFamily: typography.medium }]}>{`Edificio ${fila.edificio.nombre}`}</Text> : null}
                </View>
                <Ionicons name="chevron-forward" size={20} color={theme.colors.textSoft} accessible={false} importantForAccessibility="no" />
              </Pressable>
            );
          })}
          {abriendo != null ? <ActivityIndicator color={theme.colors.primary} accessibilityLabel="Abriendo la derivación" /> : null}
          {falloAbrir ? avisoDe(falloAbrir.tipo === 'reintentable' ? 'warning' : 'danger', falloAbrir.mensaje) : null}
          {falloAbrir ? <CustomButton title="Reintentar" variant="secondary" iconLeft="refresh" onPress={() => abrirFila(falloAbrir.fila)} /> : null}
        </View>
      ) : null}

      <View style={tarjeta}>
        <Text accessibilityRole="header" style={[styles.titulo, { color: theme.colors.text, fontFamily: typography.bold }]}>{TITULO_BUSCAR}</Text>
        <InterruptorSiNo titulo="No tiene documento" valor={sinDocumento} onChange={cambiarSinDocumento} />
        <Text style={ayuda}>{sinDocumento ? AYUDA_SIN_DOCUMENTO : AYUDA_DNI}</Text>
        <TextInput key={sinDocumento ? 'codigo' : 'dni'} value={dni} onChangeText={cambiarDni} keyboardType={sinDocumento ? 'default' : 'number-pad'}
          autoCapitalize={sinDocumento ? 'characters' : 'none'} autoCorrect={false} maxLength={DNI_MAXLENGTH_TECLEADO}
          accessibilityLabel={sinDocumento ? 'Código de la persona' : 'DNI'}
          placeholder={sinDocumento ? 'MF97BA-1' : 'Ej.: 12.345.678'} placeholderTextColor={theme.colors.textSoft} returnKeyType="search" onSubmitEditing={tocarBuscar}
          style={[styles.input, { color: theme.colors.text, backgroundColor: theme.colors.surface,
            borderColor: errorDni.length ? theme.colors.danger : theme.colors.border }]} />
        {errorDni.map((mensaje, indice) => (
          <Text key={`dni-${indice}`} accessibilityLiveRegion="polite" style={[styles.error, { color: theme.colors.danger, fontFamily: typography.medium }]}>{mensaje}</Text>
        ))}
        <CustomButton title={tituloBoton} size="L" iconLeft="search-outline" loading={buscando}
          disabled={!sesion || buscando || resolviendo != null || abriendo != null || esperando || sinRed} onPress={tocarBuscar} />
        {sinDocumento ? pendientes.map((p) => (
          <CustomButton key={p.clave} title={`Reintentar: ${p.nombre}`} variant="secondary" iconLeft="refresh-outline" onPress={() => cargarSinDocumento(p.clave, p.accion)} />
        )) : null}
        {sinDocumento ? <CustomButton title={TITULO_CARGAR_SIN_DOCUMENTO} variant="secondary" iconLeft="person-add-outline"
          disabled={!sesion || buscando || sinRed} onPress={() => cargarSinDocumento()} /> : null}
      </View>

      {buscando ? <ActivityIndicator color={theme.colors.primary} accessibilityLabel="Buscando a la familia" /> : null}
      {falla ? avisoDe(falla.tipo === 'espera' || falla.tipo === 'reintentable' ? 'warning' : 'danger', falla.mensaje) : null}

      {paso === 'sin_derivacion' ? (
        <View style={tarjeta}>
          <Text accessibilityRole="header" style={[styles.titulo, { color: theme.colors.text, fontFamily: typography.bold }]}>{casoAbierto ? 'Ya tiene un caso abierto' : 'Sin derivación'}</Text>
          {otroEdificio
            ? avisoDe('warning', textoDerivadaAOtroEdificio(resultado), 'business-outline')
            : avisoDe('info', resultado.mensaje || 'No hay una derivación para este DNI en tu dispositivo.')}
          {casoAbierto ? (
            <>
              <Text style={[styles.texto, { color: theme.colors.text, fontFamily: typography.semibold }]}>{resumenDelCasoAbierto(casoAbierto)}</Text>
              {situacionDelCasoAbierto(casoAbierto) ? <Text style={ayuda}>{situacionDelCasoAbierto(casoAbierto)}</Text> : null}
            </>
          ) : null}
          {otroEdificio ? null : <Text style={ayuda}>{camas === 1 ? '1 cama libre en este dispositivo' : `${camas || 'Sin'} camas libres en este dispositivo`}</Text>}
          {acciones.ingresar ? (
            <CustomButton title={casoAbierto ? 'Ingresar con este caso' : 'Ingresar igual'} variant="secondary" iconLeft="enter-outline" loading={resolviendo === 'ingresar'}
              disabled={sinRed || resolviendo != null || (!!casoAbierto && esperando)} onPress={() => tocarAccion('ingresar')} />
          ) : null}
          {acciones.avisar ? (
            <CustomButton title="Avisar a la mesa" variant="secondary" iconLeft="megaphone-outline" loading={resolviendo === 'avisar'}
              disabled={sinRed || resolviendo != null || (!!casoAbierto && esperando)} onPress={() => tocarAccion('avisar')} />
          ) : null}
          {!acciones.ingresar && !acciones.avisar && !otroEdificio ? <Text style={ayuda}>{casoAbierto ? motivoSinAccionesConCaso(casoAbierto) : TEXTO_SIN_ACCIONES}</Text> : null}
        </View>
      ) : null}

      {paso === 'alojada' ? (
        <View style={tarjeta}>
          <Text accessibilityRole="header" style={[styles.titulo, { color: theme.colors.text, fontFamily: typography.bold }]}>Ya está alojada</Text>
          {resultado.alojada_aca ? insignia('success', 'En este dispositivo') : null}
          {avisoDe('info', resultado.mensaje || 'La persona tiene una estadía abierta en la red.')}
          {resultado.alojada_en ? (
            <Text style={ayuda}>{`${resultado.alojada_en}${resultado.alojada_desde ? ` · desde el ${formatDate(resultado.alojada_desde, { includeTime: true })}` : ''}`}</Text>
          ) : null}
        </View>
      ) : null}

      {paso === 'desconocido' ? avisoDe('warning', resultado.mensaje || 'El servidor contestó algo que esta versión no entiende. Actualizá la app.') : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: { padding: 16, paddingBottom: 40, gap: 12 },
  centro: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24 },
  card: { borderWidth: 1, borderRadius: radii.xl, padding: 14, gap: 8 },
  titulo: { fontSize: fontSizes.base },
  ayuda: { fontSize: fontSizes.xs },
  texto: { fontSize: fontSizes.sm },
  error: { fontSize: fontSizes.xs },
  flex: { flex: 1 },
  cuerpo: { flex: 1, gap: 2 },
  lista: { gap: 10 },
  fila: { flexDirection: 'row', alignItems: 'center', gap: 12, borderWidth: 1, borderRadius: radii.xl, padding: 14, minHeight: 64 },
  presionada: { opacity: 0.7, transform: [{ scale: 0.98 }] },
  insignias: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginVertical: 2 },
  input: { minHeight: 46, borderWidth: 1, borderRadius: radii.lg, paddingHorizontal: 12, paddingVertical: 10, fontSize: fontSizes.base },
  aviso: { flexDirection: 'row', alignItems: 'center', gap: 8, borderWidth: 1, borderRadius: radii.lg, padding: 10 },
  insignia: { alignSelf: 'flex-start', borderWidth: 1, borderRadius: radii.full, paddingHorizontal: 10, paddingVertical: 3 },
});
