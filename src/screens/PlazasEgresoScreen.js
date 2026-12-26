import React, { useEffect, useMemo, useRef, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, Pressable, ActivityIndicator } from 'react-native';
import * as FileSystem from 'expo-file-system/legacy';
import TextInput from '../components/FormInput';
import CustomButton from '../components/CustomButton';
import FechaInput from '../components/FechaInput';
import CampoFormulario from '../components/formulario/CampoFormulario';
import GrupoFormulario from '../components/formulario/GrupoFormulario';
import { useTheme } from '../context/ThemeContext';
import { useToast } from '../context/ToastContext';
import {
  TEXTO_EGRESO_CON_FORMULARIO, TEXTO_SIN_RED, clasificarErrorPlaza, egresarEstadia, getFormularioEgreso, getMotivosEgreso,
  intentarAccion, validarEgreso,
} from '../services/plazasAccionesApi';
import { firmaADataUrl, formularioDeEgreso, respuestasDeEgreso, textoArchivosOmitidos } from '../services/plazasIngresoApi';
import { evaluarDiseno, problemasDeLaCarga } from '../services/definicionFormulario';
import { keyboardDismissModeFor } from '../utils/teclado';
import { fontSizes, radii } from '../theme';

// Solo informa al padre: un error de su callback no corta la pantalla.
const avisar = (fn, valor) => {
  try {
    fn?.(valor);
  } catch {
    // Nada.
  }
};

// Egreso por persona (§15, mockup Egreso.dc.html): motivo del catálogo, destino, ¿devolvieron las
// pertenencias?, observaciones y, si el tipo de dispositivo lo pide, el formulario de egreso del constructor
// (se pide al abrir; los campos FIRMA se firman en la app; un ARCHIVO obligatorio no se puede cargar y el egreso
// se hace desde el backoffice, avisando antes de llenar nada). Pide confirmación antes de mandar, solo con conexión (no hay cola) y no
// deja mandar dos veces. Props: `{ dispositivoId, edificioId, plaza?, estadia?, onListo(mapa), onCancelar() }`;
// la estadía sale de `estadia.id` o, si viene la cama, de `plaza.estadia_id`.
export default function PlazasEgresoScreen({ estadia = null, plaza = null, onListo, onCancelar, onEnviando, onCambios }) {
  const { theme, typography } = useTheme();
  const { showToast, showAlert } = useToast();
  const estadiaId = estadia?.id ?? plaza?.estadia_id ?? null;
  const persona = estadia?.persona ?? plaza?.persona ?? null;
  const codigo = estadia?.plaza?.codigo ?? plaza?.codigo ?? '';
  const [motivos, setMotivos] = useState(null);
  const [errorCarga, setErrorCarga] = useState('');
  const [motivoId, setMotivoId] = useState(null);
  const [destino, setDestino] = useState('');
  const [pertenencias, setPertenencias] = useState(null);
  const [observaciones, setObservaciones] = useState('');
  const [intentado, setIntentado] = useState(false);
  const [erroresServidor, setErroresServidor] = useState({});
  const [aviso, setAviso] = useState('');
  // `formulario`: undefined = todavía no se pidió; null = el tipo no tiene; objeto = lo que dibuja la pantalla.
  const [formulario, setFormulario] = useState(undefined);
  const [valores, setValores] = useState({});
  const [busqueda, setBusqueda] = useState({});
  const [clavesServidor, setClavesServidor] = useState({});
  const [intentadoForm, setIntentadoForm] = useState(false);
  const [enviando, setEnviando] = useState(false);
  const enviandoRef = useRef(false);
  const montado = useRef(true);

  // Pide el formulario de egreso de la estadía. `conservar`: se vuelve a pedir tras FORMULARIO_CAMBIO sin
  // perder lo escrito (mismas claves). Devuelve `{ ok, f }`.
  const pedirFormulario = async ({ conservar = false } = {}) => {
    try {
      const r = await getFormularioEgreso(estadiaId);
      if (!montado.current) return { ok: false, f: null };
      const f = formularioDeEgreso(r);
      setFormulario(f);
      if (!conservar) setValores({});
      return { ok: true, f };
    } catch (e) {
      if (montado.current) setErrorCarga(clasificarErrorPlaza(e, 'estadia').mensaje);
      return { ok: false, f: null };
    }
  };

  const cargarMotivos = async () => {
    setErrorCarga('');
    try {
      const [lista, { ok }] = await Promise.all([getMotivosEgreso(), pedirFormulario()]);
      if (!montado.current || !ok) return;
      setMotivos(Array.isArray(lista) ? lista.filter((m) => m?.id != null) : []);
    } catch (e) {
      if (montado.current) setErrorCarga(clasificarErrorPlaza(e, 'estadia').mensaje);
    }
  };

  useEffect(() => {
    montado.current = true;
    cargarMotivos();
    return () => { montado.current = false; };
  }, []);

  const diseno = useMemo(
    () => (formulario ? evaluarDiseno(formulario.definicion, { valores }, null) : null),
    [formulario, valores]);
  const bloqueadoPorArchivo = formulario?.requiereArchivo === true;
  const datos = {
    motivo_egreso_id: motivoId, destino, pertenencias_devueltas: pertenencias === true, observaciones,
    formulario: formulario && diseno ? { version: formulario.version, respuestas: respuestasDeEgreso(diseno.campos, diseno.efectivas, diseno.grupos) } : null,
  };
  const erroresCliente = intentado ? validarEgreso(datos) : {};
  const errorDe = (campo) => [...(erroresCliente[campo] || []), ...(erroresServidor[campo] || [])];

  const enviar = async () => {
    if (enviandoRef.current) return;
    enviandoRef.current = true;
    setEnviando(true);
    avisar(onEnviando, true);
    setAviso('');
    try {
      const r = await intentarAccion(() => egresarEstadia(estadiaId, datos), 'estadia');
      if (r.ok) {
        showToast({ type: 'success', message: 'Egreso registrado.' });
        onListo?.(r.respuesta?.mapa ?? null);
        return;
      }
      const c = r.clasificacion;
      if (!montado.current) return;
      if (c.tipo === 'no_encontrada') {
        showAlert('Estadía no disponible', c.mensaje, [{ text: 'Entendido', onPress: () => onCancelar?.() }]);
      } else if (c.tipo === 'sin_red') {
        showAlert('Sin conexión', TEXTO_SIN_RED, [{ text: 'Entendido' }]);
      } else if (c.tipo === 'validacion') {
        setErroresServidor(c.errores || {});
        setClavesServidor(c.claves || {});
        setAviso(Object.keys(c.claves || {}).length ? '' : c.mensaje);
      } else if (c.tipo === 'formulario_cambio') {
        // El formulario cambió en el backoffice: se vuelve a pedir sin perder lo escrito y se confirma de nuevo.
        const { ok } = await pedirFormulario({ conservar: true });
        if (montado.current && ok) setAviso(c.mensaje);
      } else if (c.tipo === 'egreso_con_formulario') {
        setAviso(c.mensaje);
        showAlert('Egreso desde el backoffice', c.mensaje, [{ text: 'Entendido' }]);
      } else {
        setAviso(c.mensaje);
      }
    } finally {
      enviandoRef.current = false;
      if (montado.current) setEnviando(false);
      avisar(onEnviando, false);
    }
  };

  const hayCambios = Object.keys(valores).length > 0 || motivoId !== null || destino.trim() !== '' || pertenencias !== null || observaciones.trim() !== '';
  useEffect(() => { avisar(onCambios, hayCambios); }, [hayCambios]);

  const registrar = () => {
    if (enviandoRef.current) return;
    setIntentado(true);
    setIntentadoForm(true);
    setErroresServidor({});
    setClavesServidor({});
    if (bloqueadoPorArchivo) return;
    if (Object.keys(validarEgreso(datos)).length) return;
    if (diseno && problemasDeLaCarga(diseno).length) return;
    const nombre = persona?.nombre || 'la persona';
    showAlert('Registrar egreso', `Se registra el egreso de ${nombre}${codigo ? ` y la cama ${codigo} queda libre` : ''}. No se puede deshacer desde la app.`, [
      { text: 'Revisar', style: 'cancel' },
      { text: 'Registrar egreso', onPress: enviar },
    ]);
  };

  if (errorCarga && !motivos) {
    return (
      <View style={styles.centro}>
        <Text style={[styles.texto, { color: theme.colors.text, fontFamily: typography.medium }]}>{errorCarga}</Text>
        <CustomButton title="Reintentar" variant="secondary" onPress={cargarMotivos} />
      </View>
    );
  }
  if (!motivos || formulario === undefined) {
    return <View style={styles.centro}><ActivityIndicator size="large" color={theme.colors.primary} accessibilityLabel="Cargando los motivos" /></View>;
  }

  const tarjeta = [styles.card, { backgroundColor: theme.colors.surface, borderColor: theme.colors.border }];
  const etiqueta = [styles.etiqueta, { color: theme.colors.text, fontFamily: typography.semibold }];
  const ayuda = [styles.ayuda, { color: theme.colors.textMuted, fontFamily: typography.medium }];
  const caja = (conError) => [styles.input, {
    color: theme.colors.text, backgroundColor: theme.colors.surface, borderColor: conError ? theme.colors.danger : theme.colors.border,
  }];
  const mensajes = (lista, prefijo) => lista.map((m, i) => (
    <Text key={`${prefijo}:${i}`} accessibilityLiveRegion="polite" style={[styles.error, { color: theme.colors.danger, fontFamily: typography.medium }]}>{m}</Text>
  ));
  const opcion = (activa, titulo, onPress, etiquetaA11y) => (
    <Pressable key={etiquetaA11y} accessibilityRole="radio" accessibilityLabel={etiquetaA11y} accessibilityState={{ selected: activa, disabled: enviando }}
      disabled={enviando} onPress={onPress}
      style={[styles.opcion, { borderColor: activa ? theme.colors.primary : theme.colors.border, backgroundColor: activa ? theme.colors.primarySoft || theme.colors.surface : theme.colors.surface }]}>
      <Text style={{ color: theme.colors.text, fontFamily: activa ? typography.semibold : typography.medium, fontSize: fontSizes.sm }}>{titulo}</Text>
    </Pressable>
  );

  // Los archivos no se dibujan (el back ya omite los opcionales); las firmas sí (`firmar`/`quitarFirma`).
  // Firma de un campo FIRMA: el PNG se pasa a data URL (es lo que viaja) y queda como valor del campo.
  const firmar = async (field, item) => {
    try {
      const listo = await firmaADataUrl(item, (uri) => FileSystem.readAsStringAsync(uri, { encoding: FileSystem.EncodingType.Base64 }));
      if (!montado.current) return;
      setValores((prev) => ({ ...prev, [field.clave]: listo }));
      setClavesServidor((prev) => (prev[field.clave] ? { ...prev, [field.clave]: null } : prev));
    } catch {
      showToast({ type: 'error', message: 'No se pudo guardar la firma. Probá de nuevo.' });
    }
  };
  const quitarFirma = (field) => setValores((prev) => { const next = { ...prev }; delete next[field.clave]; return next; });

  const renderCampo = (field) => (
    <View key={field.id}>
      <CampoFormulario field={field} value={valores[field.clave] ?? ''}
        onChange={(valor) => {
          setValores((prev) => ({ ...prev, [field.clave]: valor }));
          setClavesServidor((prev) => (prev[field.clave] ? { ...prev, [field.clave]: null } : prev));
        }}
        busqueda={busqueda[field.clave] || ''}
        onBuscar={(t) => setBusqueda((prev) => ({ ...prev, [field.clave]: t }))}
        renderFecha={(props) => <FechaInput {...props} mostrarRotulo={false} />}
        onAbrirArchivo={() => {}} onQuitarArchivo={quitarFirma} onVerArchivo={() => {}} onFirmar={firmar} />
      {clavesServidor[field.clave] ? mensajes([clavesServidor[field.clave]], `clave:${field.clave}`) : null}
    </View>
  );
  const faltantes = intentadoForm && diseno ? problemasDeLaCarga(diseno) : [];

  return (
    <ScrollView style={{ flex: 1, backgroundColor: theme.colors.background }} contentContainerStyle={styles.content}
      keyboardShouldPersistTaps="handled" keyboardDismissMode={keyboardDismissModeFor('on-drag')}>
      <View style={tarjeta}>
        <Text accessibilityRole="header" style={[styles.titulo, { color: theme.colors.text, fontFamily: typography.bold }]}>{persona?.nombre || 'Registrar egreso'}</Text>
        {codigo ? <Text style={ayuda}>{`Cama ${codigo}${estadia?.sector?.nombre ? ` · ${estadia.sector.nombre}` : ''}`}</Text> : null}
      </View>

      {aviso ? <Text accessibilityRole="alert" style={[styles.error, { color: theme.colors.danger, fontFamily: typography.semibold }]}>{aviso}</Text> : null}

      <View style={tarjeta}>
        <Text style={etiqueta}>Motivo del egreso *</Text>
        <View style={styles.opciones}>
          {motivos.map((m) => opcion(String(motivoId) === String(m.id), m.nombre, () => { setMotivoId(m.id); setErroresServidor((p) => ({ ...p, motivo: null })); }, `Motivo: ${m.nombre}`))}
        </View>
        {mensajes(errorDe('motivo'), 'motivo')}
        <Text style={ayuda}>Las opciones salen del catálogo de motivos del backoffice.</Text>
      </View>

      <View style={tarjeta}>
        <Text style={etiqueta}>Destino *</Text>
        <TextInput value={destino} onChangeText={setDestino} editable={!enviando} accessibilityLabel="Destino" maxLength={200}
          placeholderTextColor={theme.colors.textSoft} style={caja(errorDe('destino').length > 0)} />
        {mensajes(errorDe('destino'), 'destino')}
      </View>

      <View style={tarjeta}>
        <Text style={etiqueta}>¿Se le devolvieron sus pertenencias?</Text>
        <View style={styles.opciones}>
          {opcion(pertenencias === true, 'Sí', () => setPertenencias(true), 'Pertenencias devueltas: Sí')}
          {opcion(pertenencias === false, 'No', () => setPertenencias(false), 'Pertenencias devueltas: No')}
        </View>
        {mensajes(errorDe('pertenencias_devueltas'), 'pert')}
      </View>

      <View style={tarjeta}>
        <Text style={etiqueta}>Observaciones</Text>
        <TextInput value={observaciones} onChangeText={setObservaciones} editable={!enviando} multiline maxLength={1000}
          accessibilityLabel="Observaciones" placeholderTextColor={theme.colors.textSoft} style={[...caja(errorDe('observaciones').length > 0), styles.areaTexto]} />
        {mensajes(errorDe('observaciones'), 'obs')}
        {mensajes(errorDe('estado'), 'estado')}
        {mensajes(errorDe('fecha_egreso'), 'fecha')}
        {mensajes(errorDe('non_field_errors'), 'nf')}
      </View>

      {!bloqueadoPorArchivo && textoArchivosOmitidos(formulario?.archivosOmitidos) ? (
        <View style={tarjeta}>
          <Text style={ayuda}>{textoArchivosOmitidos(formulario.archivosOmitidos)}</Text>
        </View>
      ) : null}
      {bloqueadoPorArchivo ? (
        <View style={tarjeta}>
          <Text accessibilityRole="alert" style={[styles.error, { color: theme.colors.danger, fontFamily: typography.semibold }]}>{TEXTO_EGRESO_CON_FORMULARIO}</Text>
        </View>
      ) : diseno ? diseno.grupos.map((grupo) => (
        <GrupoFormulario key={grupo.clave} group={grupo} renderCampo={renderCampo}
          valores={valores} onFilas={setValores}
          onEnlaceFallido={() => showToast({ type: 'error', message: 'No se pudo abrir el enlace.' })} />
      )) : null}
      {faltantes.length ? (
        <View style={tarjeta}>
          <Text style={etiqueta}>Falta completar</Text>
          {mensajes(faltantes, 'falta')}
        </View>
      ) : null}

      <CustomButton title="Registrar egreso" size="L" iconLeft="log-out-outline" loading={enviando} disabled={enviando || bloqueadoPorArchivo} onPress={registrar} />
      <CustomButton title="Cancelar" size="L" variant="secondary" disabled={enviando} onPress={() => onCancelar?.()} />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: { padding: 16, paddingBottom: 40, gap: 12 },
  centro: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24, gap: 12 },
  card: { borderWidth: 1, borderRadius: radii.xl, padding: 14, gap: 8 },
  titulo: { fontSize: fontSizes.base },
  etiqueta: { fontSize: fontSizes.sm },
  ayuda: { fontSize: fontSizes.xs },
  texto: { fontSize: fontSizes.sm },
  error: { fontSize: fontSizes.xs },
  opciones: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  opcion: { borderWidth: 1, borderRadius: radii.lg, paddingHorizontal: 14, paddingVertical: 10, minHeight: 44, justifyContent: 'center' },
  input: { minHeight: 46, borderWidth: 1, borderRadius: radii.lg, paddingHorizontal: 12, paddingVertical: 10, fontSize: fontSizes.sm },
  areaTexto: { minHeight: 96, textAlignVertical: 'top' },
});
