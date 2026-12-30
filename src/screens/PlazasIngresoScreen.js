import React, { useEffect, useMemo, useRef, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, Pressable, ActivityIndicator, Platform } from 'react-native';
import TextInput from '../components/FormInput';
import CustomButton from '../components/CustomButton';
import CameraModal from '../components/CameraModal';
import FechaInput from '../components/FechaInput';
import InterruptorSiNo from '../components/InterruptorSiNo';
import SinDocumentoCampos from '../components/SinDocumentoCampos';
import VinculoCampos from '../components/VinculoCampos';
import CampoFormulario from '../components/formulario/CampoFormulario';
import GrupoFormulario from '../components/formulario/GrupoFormulario';
import { useTheme } from '../context/ThemeContext';
import { useToast } from '../context/ToastContext';
import * as ImagePicker from '../services/imagePicker';
import { TEXTO_SIN_RED, intentarAccion } from '../services/plazasAccionesApi';
import {
  SEXOS_INGRESO, bloqueoDePersona, buscarPersonaIngreso, datosDeDniEscaneado, formularioDeIngreso, getFormularioIngreso, ingresarPersona, textoArchivosOmitidos,
  TEXTO_SIN_PERMISO_ALTA, normalizarBusquedaPersona, MENSAJE_DNI_INVALIDO, dniIngresadoValido, respuestasDeIngreso, validarPersonaNueva, vistaDePersona,
} from '../services/plazasIngresoApi';
import { VINCULO_VACIO, candidatosAVinculo, validarVinculo } from '../services/plazasVinculoApi';
import { evaluarDiseno, problemasDeLaCarga } from '../services/definicionFormulario';
import { DNI_MAXLENGTH_TECLEADO } from '../utils/dni';
import { keyboardDismissModeFor } from '../utils/teclado';
import { documentoBuscado, rotuloDocumento, sinConfirmacionVieja } from '../utils/sinDocumento';
import { statusTones } from '../theme/statusBadges';
import { fontSizes, radii } from '../theme';

// Solo informa al padre: un error de su callback no corta la pantalla.
const avisar = (fn, valor) => {
  try {
    fn?.(valor);
  } catch {
    // Nada.
  }
};

const CAMPOS_ALTA = ['dni', 'nombre', 'apellido', 'sexo', 'fecha_nacimiento', 'provincia_nacimiento', 'localidad_nacimiento', 'pais_nacimiento', 'otra_persona'];
const ALTA_VACIA = { nombre: '', apellido: '', sexo: '', fecha_nacimiento: '' };
const TEXTO_CODIGO_NO_ENCONTRADO = 'No encontramos ese código. Revisalo o cargá los datos de la persona.';

// Ingresar a una persona en una cama (§18): 1) persona (buscar por DNI o dar de alta), 2) formulario de ingreso
// si el tipo lo tiene (mismo renderizador que las inspecciones), 3) confirmar. Solo con conexión, sin cola, y no
// se manda dos veces. Props: `{ dispositivoId, edificioId, plaza, sector?, modoInicial?, mapa?, onListo(mapa), onCancelar() }`.
// `modoInicial='ingresar_familiar'`: se abrió con «Es de la misma familia» desde una cama bloqueada por su pieza. Ahí,
// si `mapa.puede.vincular`, al confirmar se puede cargar además de quién es familiar (opcional).
export default function PlazasIngresoScreen({ dispositivoId, plaza = null, sector = null, modoInicial = null, mapa = null, onListo, onCancelar, onEnviando, onCambios }) {
  const { theme, typography } = useTheme();
  const { showToast, showAlert } = useToast();
  const [paso, setPaso] = useState('persona');
  const [dni, setDni] = useState('');
  // Quien no tiene documento: el campo de arriba pasa a buscar por código y el alta se carga sin DNI.
  const [sinDocumento, setSinDocumento] = useState(false);
  const [resultado, setResultado] = useState(null);
  const [alta, setAlta] = useState(ALTA_VACIA);
  const [buscando, setBuscando] = useState(false);
  const [cargandoFormulario, setCargandoFormulario] = useState(false);
  const [formulario, setFormulario] = useState(null);
  const [valores, setValores] = useState({});
  const [busqueda, setBusqueda] = useState({});
  const [intentado, setIntentado] = useState(false);
  const [intentadoForm, setIntentadoForm] = useState(false);
  const [erroresServidor, setErroresServidor] = useState({});
  const [clavesServidor, setClavesServidor] = useState({});
  const [vinculo, setVinculo] = useState(VINCULO_VACIO);
  const [intentadoVinculo, setIntentadoVinculo] = useState(false);
  const [aviso, setAviso] = useState('');
  const [enviando, setEnviando] = useState(false);
  // 429 de la búsqueda: el botón no manda hasta que pase el Retry-After, con cuenta regresiva.
  const [esperaHasta, setEsperaHasta] = useState(0);
  const [ahora, setAhora] = useState(Date.now());
  // Lector de DNI: `trabado` evita que una segunda lectura pise a la primera mientras se cierra la cámara.
  const [escaner, setEscaner] = useState(false);
  const [escanerTrabado, setEscanerTrabado] = useState(false);
  const escanerTrabadoRef = useRef(false);
  // true si el alta se precargó con lo leído del DNI: si después se cambia el DNI, esa precarga se descarta.
  const altaPrecargada = useRef(false);
  const enviandoRef = useRef(false);
  const busquedaRef = useRef(0);
  const montado = useRef(true);
  useEffect(() => { montado.current = true; return () => { montado.current = false; }; }, []);

  const esperando = esperaHasta > ahora;
  useEffect(() => {
    if (!esperando) return undefined;
    const timer = setInterval(() => setAhora(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [esperando]);
  const segundos = Math.max(1, Math.ceil((esperaHasta - ahora) / 1000));

  const ocupado = enviando || buscando || cargandoFormulario;
  const codigo = plaza?.codigo ?? '';
  const esFamiliar = modoInicial === 'ingresar_familiar';
  const familiares = useMemo(() => (esFamiliar && mapa?.puede?.vincular === true ? candidatosAVinculo(mapa, plaza, { soloPieza: true }) : []), [esFamiliar, mapa, plaza]);
  const nombreSector = sector?.nombre || plaza?.sector?.nombre || '';
  const persona = resultado?.encontrada ? resultado.persona : null;
  const bloqueo = bloqueoDePersona(resultado);
  const sinPermisoAlta = vistaDePersona(resultado) === 'sin_permiso';
  const esAlta = sinDocumento ? !persona && !sinPermisoAlta : vistaDePersona(resultado) === 'alta';
  const datosAlta = sinDocumento ? { ...alta, sin_documento: true, dni: '' } : { dni, ...alta };
  const dniValido = (valor) => (sinDocumento ? Boolean(documentoBuscado(valor)) : dniIngresadoValido(valor));
  const mensajeDni = sinDocumento ? 'El código es como MF97BA-1.' : MENSAJE_DNI_INVALIDO;

  const hayCambios = sinDocumento || dni.trim() !== '' || alta.nombre.trim() !== '' || alta.apellido.trim() !== '' || alta.sexo !== ''
    || alta.fecha_nacimiento !== '' || Object.keys(valores).length > 0;
  useEffect(() => { avisar(onCambios, hayCambios); }, [hayCambios]);

  const diseno = useMemo(
    () => (formulario ? evaluarDiseno(formulario.definicion, { valores }, null) : null),
    [formulario, valores]);

  const erroresAlta = intentado && esAlta ? validarPersonaNueva(datosAlta) : {};
  const erroresDni = intentado && !resultado && !dniValido(dni) ? [mensajeDni] : [];
  const errorDe = (campo) => [...(erroresAlta[campo] || []), ...(erroresServidor[campo] || [])];

  const cambiarDni = (valor) => {
    if (ocupado) return;
    busquedaRef.current += 1;
    if (altaPrecargada.current) {
      altaPrecargada.current = false;
      setAlta(ALTA_VACIA);
    }
    setDni(valor);
    setResultado(null);
    // El vínculo era de la persona anterior.
    setVinculo(VINCULO_VACIO);
    setIntentadoVinculo(false);
    setErroresServidor({});
    setAviso('');
  };
  const cambiarSinDocumento = (valor) => {
    if (ocupado) return;
    cambiarDni('');
    setAlta(ALTA_VACIA);
    setSinDocumento(valor);
    setIntentado(false);
  };
  const ponerAlta = (campo, valor) => {
    setAlta((prev) => ({ ...prev, ...sinConfirmacionVieja({ [campo]: valor }) }));
    setErroresServidor((prev) => ({ ...prev, [campo]: null }));
  };

  const mostrarError = (c) => {
    if (c.tipo === 'sin_red') showAlert('Sin conexión', TEXTO_SIN_RED, [{ text: 'Entendido' }]);
    else if (c.tipo === 'no_encontrada') showAlert('Cama no disponible', c.mensaje, [{ text: 'Entendido', onPress: () => onCancelar?.() }]);
    else setAviso(c.mensaje);
  };

  // ---- Paso 1: persona ----
  // `dniLeido` y `precarga` vienen del lector: se busca ese DNI y, si no está en el padrón y se puede dar de alta,
  // el alta queda con lo leído (editable). Si la persona está en el padrón, lo leído no se usa.
  const buscar = async (dniLeido = null, precarga = null) => {
    if (ocupado || esperando) return;
    const dniABuscar = typeof dniLeido === 'string' ? dniLeido : dni;
    setIntentado(true);
    setErroresServidor({});
    setAviso('');
    if (!dniValido(dniABuscar)) return;
    const turno = ++busquedaRef.current;
    setBuscando(true);
    try {
      const r = await intentarAccion(() => buscarPersonaIngreso(dispositivoId, dniABuscar), 'cama');
      if (!montado.current || turno !== busquedaRef.current) return;
      if (r.ok) {
        const encontrado = normalizarBusquedaPersona(r.respuesta);
        setResultado(encontrado);
        setIntentado(false);
        if (precarga && vistaDePersona(encontrado) === 'alta') {
          altaPrecargada.current = true;
          setAlta({ nombre: precarga.nombre, apellido: precarga.apellido, sexo: precarga.sexo, fecha_nacimiento: precarga.fecha_nacimiento });
        }
      } else if (r.clasificacion.tipo === 'validacion') {
        // El error de campo (el DNI) se ve en el campo; el aviso general solo si no hay ninguno.
        const errores = r.clasificacion.errores || {};
        setErroresServidor(errores);
        if (!Object.keys(errores).some((k) => k !== 'non_field_errors')) setAviso(r.clasificacion.mensaje);
      } else {
        if (r.clasificacion.espera) {
          const ahoraMs = Date.now();
          setAhora(ahoraMs);
          setEsperaHasta(ahoraMs + r.clasificacion.espera);
        }
        mostrarError(r.clasificacion);
      }
    } finally {
      if (montado.current) setBuscando(false);
    }
  };

  // ---- Paso 2: formulario ----
  // `{ ok, f }`: ok = la lectura respondió; f = el formulario (null si el tipo no tiene).
  const pedirFormulario = async ({ conservar = false } = {}) => {
    setCargandoFormulario(true);
    setAviso('');
    try {
      const r = await intentarAccion(() => getFormularioIngreso(dispositivoId), 'cama');
      if (!montado.current) return { ok: false, f: null };
      if (!r.ok) { mostrarError(r.clasificacion); return { ok: false, f: null }; }
      const f = formularioDeIngreso(r.respuesta);
      setFormulario(f);
      if (!conservar) setValores({});
      return { ok: true, f };
    } finally {
      if (montado.current) setCargandoFormulario(false);
    }
  };

  const seguirDePersona = async () => {
    if (ocupado) return;
    setIntentado(true);
    setErroresServidor({});
    if (bloqueo) return;
    if (esAlta && Object.keys(validarPersonaNueva(datosAlta)).length) return;
    const { ok, f } = await pedirFormulario();
    if (!ok || !montado.current) return;
    setIntentado(false);
    setIntentadoForm(false);
    setPaso(f ? 'formulario' : 'confirmar');
  };

  const seguirDeFormulario = () => {
    if (ocupado) return;
    setIntentadoForm(true);
    setClavesServidor({});
    if (!diseno || problemasDeLaCarga(diseno).length) return;
    setPaso('confirmar');
  };

  // ---- Paso 3: confirmar ----
  const cuerpoDatos = () => ({
    plazaId: plaza?.id,
    mismaFamilia: esFamiliar,
    vinculo,
    ...(persona ? { ciudadanoId: persona.id } : { personaNueva: datosAlta }),
    formulario: formulario && diseno ? { version: formulario.version, respuestas: respuestasDeIngreso(diseno.campos, diseno.efectivas, diseno.grupos) } : null,
  });

  const tratarErrorDeEnvio = async (c) => {
    if (c.tipo === 'validacion' && c.plazaOcupada) {
      // La cama se ocupó en el medio: se vuelve al mapa, que se pide de nuevo. En una pieza puede que se haya ocupado
      // otra cama y esta quede bloqueada: ahí el motivo es el que manda el servidor.
      const enPieza = plaza?.pieza_id != null;
      showAlert(enPieza ? 'Cama no disponible' : 'Cama ocupada',
        enPieza ? `${c.errores.plaza_id[0]} Se actualiza el mapa.` : 'Esa cama se acaba de ocupar. Se actualiza el mapa.', [{ text: 'Entendido', onPress: () => onListo?.(null) }]);
    } else if (c.tipo === 'validacion') {
      const errores = c.errores || {};
      setErroresServidor(errores);
      setClavesServidor(c.claves || {});
      const enCampo = Object.keys(c.claves || {}).length > 0 || (esAlta && CAMPOS_ALTA.some((campo) => errores[campo]));
      const enVinculo = familiares.length > 0 && Boolean(errores.familiar_estadia_id || errores.tipo_vinculo);
      setAviso(enCampo || enVinculo ? '' : c.mensaje);
      if (esAlta && CAMPOS_ALTA.some((campo) => errores[campo])) setPaso('persona');
      else if (Object.keys(c.claves || {}).length) setPaso('formulario');
    } else if (c.tipo === 'formulario_cambio') {
      // Se vuelve a pedir el formulario sin perder lo escrito (mismas claves) y se confirma de nuevo.
      const { ok, f } = await pedirFormulario({ conservar: true });
      if (!ok || !montado.current) return;
      setAviso(c.mensaje);
      setIntentadoForm(false);
      setPaso(f ? 'formulario' : 'confirmar');
    } else if (c.tipo === 'ingreso_con_archivo') {
      setAviso(c.mensaje);
      showAlert('Ingreso desde el backoffice', c.mensaje, [{ text: 'Entendido' }]);
    } else {
      mostrarError(c);
    }
  };

  const enviar = async () => {
    if (enviandoRef.current) return;
    enviandoRef.current = true;
    setEnviando(true);
    avisar(onEnviando, true);
    setAviso('');
    try {
      const r = await intentarAccion(() => ingresarPersona(dispositivoId, cuerpoDatos()), 'cama');
      if (r.ok) {
        showToast({ type: 'success', message: 'Persona ingresada' });
        onListo?.(r.respuesta?.mapa ?? null);
        return;
      }
      if (!montado.current) return;
      await tratarErrorDeEnvio(r.clasificacion);
    } finally {
      enviandoRef.current = false;
      if (montado.current) setEnviando(false);
      avisar(onEnviando, false);
    }
  };

  const pedirConfirmacion = () => {
    if (enviandoRef.current || ocupado) return;
    setIntentadoVinculo(true);
    if (Object.keys(validarVinculo(vinculo, { opcional: true })).length) return;
    const nombre = persona?.nombre_completo || `${alta.nombre} ${alta.apellido}`.trim() || 'la persona';
    showAlert('Ingresar persona', `Se ingresa a ${nombre} en la cama ${codigo}${nombreSector ? ` (${nombreSector})` : ''}.`, [
      { text: 'Revisar', style: 'cancel' },
      { text: 'Ingresar persona', onPress: enviar },
    ]);
  };

  const volverUnPaso = () => {
    if (ocupado) return;
    setAviso('');
    setErroresServidor({});
    setPaso((actual) => (actual === 'confirmar' && formulario && !formulario.requiereArchivo ? 'formulario' : 'persona'));
  };

  // ---- Estilos ----
  const tarjeta = [styles.card, { backgroundColor: theme.colors.surface, borderColor: theme.colors.border }];
  const etiqueta = [styles.etiqueta, { color: theme.colors.text, fontFamily: typography.semibold }];
  const ayuda = [styles.ayuda, { color: theme.colors.textMuted, fontFamily: typography.medium }];
  const titulo = [styles.titulo, { color: theme.colors.text, fontFamily: typography.bold }];
  const caja = (conError) => [styles.input, {
    color: theme.colors.text, backgroundColor: theme.colors.surface, borderColor: conError ? theme.colors.danger : theme.colors.border,
  }];
  // ---- Lector de DNI (mismas piezas que el relevamiento: CameraModal en modo scanner y parseDniCode) ----
  const abrirEscaner = async () => {
    if (ocupado) return;
    if (Platform.OS !== 'web') {
      const permiso = await ImagePicker.requestCameraPermissionsAsync().catch(() => null);
      if (!permiso?.granted) {
        showToast({ type: 'warning', message: 'Necesitamos permiso de la cámara para escanear el DNI.' });
        return;
      }
    }
    escanerTrabadoRef.current = false;
    setEscanerTrabado(false);
    setEscaner(true);
  };
  const cerrarEscaner = () => {
    escanerTrabadoRef.current = false;
    setEscanerTrabado(false);
    setEscaner(false);
  };
  const alEscanear = ({ data, type } = {}) => {
    if (escanerTrabadoRef.current) return;
    escanerTrabadoRef.current = true;
    setEscanerTrabado(true);
    const leido = datosDeDniEscaneado(data, type);
    cerrarEscaner();
    if (!leido) {
      showToast({ type: 'warning', message: 'No se pudo leer el DNI. Probá de nuevo o cargalo a mano.' });
      return;
    }
    cambiarDni(leido.dni);
    // Con la espera por 429 activa solo se completa el campo: el botón avisa cuándo se puede buscar.
    if (!esperando) buscar(leido.dni, leido);
  };

  const mensajes = (lista, prefijo) => lista.map((m, i) => (
    <Text key={`${prefijo}:${i}`} accessibilityLiveRegion="polite" style={[styles.error, { color: theme.colors.danger, fontFamily: typography.medium }]}>{m}</Text>
  ));
  const opcion = (activa, texto, onPress, etiquetaA11y) => (
    <Pressable key={etiquetaA11y} accessibilityRole="radio" accessibilityLabel={etiquetaA11y} accessibilityState={{ selected: activa, disabled: ocupado }}
      disabled={ocupado} onPress={onPress}
      style={[styles.opcion, { borderColor: activa ? theme.colors.primary : theme.colors.border, backgroundColor: activa ? theme.colors.primarySoft || theme.colors.surface : theme.colors.surface }]}>
      <Text style={{ color: theme.colors.text, fontFamily: activa ? typography.semibold : typography.medium, fontSize: fontSizes.sm }}>{texto}</Text>
    </Pressable>
  );
  const textoAlta = (campo, rotulo) => (
    <View key={campo} style={styles.campo}>
      <Text style={etiqueta}>{`${rotulo} *`}</Text>
      <TextInput value={alta[campo]} onChangeText={(v) => ponerAlta(campo, v)} editable={!ocupado} accessibilityLabel={rotulo} maxLength={80}
        autoCapitalize="words" placeholderTextColor={theme.colors.textSoft} style={caja(errorDe(campo).length > 0)} />
      {mensajes(errorDe(campo), campo)}
    </View>
  );

  // ---- Vistas ----
  const vistaPersona = (
    <>
      <View style={tarjeta}>
        <InterruptorSiNo titulo="No tiene documento" valor={sinDocumento} onChange={cambiarSinDocumento} deshabilitado={ocupado} />
        {sinDocumento ? (
          <>
            <Text style={etiqueta}>Código, si ya tiene uno</Text>
            <TextInput value={dni} onChangeText={cambiarDni} editable={!ocupado} accessibilityLabel="Código de la persona" autoCapitalize="characters" autoCorrect={false}
              maxLength={12} placeholder="MF97BA-1" placeholderTextColor={theme.colors.textSoft} style={caja(erroresDni.length > 0 || errorDe('dni').length > 0)} />
          </>
        ) : (
          <>
            <Text style={etiqueta}>DNI de la persona *</Text>
            <TextInput value={dni} onChangeText={cambiarDni} editable={!ocupado} accessibilityLabel="DNI de la persona" keyboardType="numeric" inputMode="numeric"
              maxLength={DNI_MAXLENGTH_TECLEADO} placeholderTextColor={theme.colors.textSoft} style={caja(erroresDni.length > 0 || errorDe('dni').length > 0)} />
          </>
        )}
        {mensajes([...erroresDni, ...errorDe('dni')], 'dni')}
        {!resultado && !sinDocumento ? <CustomButton title="Escanear DNI" variant="secondary" size="L" iconLeft="scan-outline" disabled={ocupado} onPress={abrirEscaner} /> : null}
        {!resultado ? <CustomButton title={esperando ? `Buscar en ${segundos} s` : 'Buscar'} size="L" iconLeft="search-outline" loading={buscando}
          disabled={ocupado || esperando} onPress={() => buscar()} /> : null}
      </View>

      {persona ? (
        <View style={tarjeta}>
          <Text accessibilityRole="header" style={titulo}>{persona.nombre_completo}</Text>
          {bloqueo
            ? <Text accessibilityRole="alert" style={[styles.error, { color: theme.colors.danger, fontFamily: typography.semibold }]}>{bloqueo}</Text>
            : <Text style={ayuda}>{`${rotuloDocumento(persona.dni, persona.codigo_sin_documento)} · ya figura en el padrón`}</Text>}
        </View>
      ) : null}

      {sinPermisoAlta ? (
        <Text accessibilityRole="alert" style={[styles.error, { color: theme.colors.danger, fontFamily: typography.semibold }]}>{TEXTO_SIN_PERMISO_ALTA}</Text>
      ) : null}

      {esAlta ? (
        <View style={tarjeta}>
          <Text accessibilityRole="header" style={titulo}>{sinDocumento ? 'Alta sin documento' : 'La persona no está en el padrón'}</Text>
          {sinDocumento && resultado ? <Text accessibilityRole="alert" style={ayuda}>{TEXTO_CODIGO_NO_ENCONTRADO}</Text> : null}
          <Text style={ayuda}>{sinDocumento ? 'Cargá sus datos para darla de alta. La localidad es opcional.' : 'Cargá sus datos para darla de alta. Todos son obligatorios.'}</Text>
          {textoAlta('nombre', 'Nombre')}
          {textoAlta('apellido', 'Apellido')}
          <View style={styles.campo}>
            <Text style={etiqueta}>Sexo *</Text>
            <View style={styles.opciones}>
              {SEXOS_INGRESO.map((s) => opcion(alta.sexo === s.valor, s.titulo, () => ponerAlta('sexo', s.valor), `Sexo: ${s.titulo}`))}
            </View>
            {mensajes(errorDe('sexo'), 'sexo')}
          </View>
          <View style={styles.campo}>
            <Text style={etiqueta}>Fecha de nacimiento *</Text>
            <FechaInput label="Fecha de nacimiento" value={alta.fecha_nacimiento} onSelect={(v) => ponerAlta('fecha_nacimiento', v)}
              required disabled={ocupado} mostrarRotulo={false} />
            {mensajes(errorDe('fecha_nacimiento'), 'fecha')}
          </View>
          {sinDocumento ? <SinDocumentoCampos valores={alta} onCambiar={ponerAlta} deshabilitado={ocupado}
            errores={Object.fromEntries(['provincia_nacimiento', 'localidad_nacimiento', 'pais_nacimiento', 'otra_persona'].map((c) => [c, errorDe(c)]))} /> : null}
        </View>
      ) : null}

      {(resultado || (sinDocumento && !dni.trim())) && !bloqueo && !sinPermisoAlta ? (
        <CustomButton title="Continuar" size="L" iconRight="arrow-forward" loading={cargandoFormulario} disabled={ocupado} onPress={seguirDePersona} />
      ) : null}
    </>
  );

  // Archivos y firmas no se dibujan en este paso: el back ya omite los opcionales y avisa con `requiere_archivo`
  // si hay uno obligatorio; los manejadores vacíos son solo por la firma del componente.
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
        onAbrirArchivo={() => {}} onQuitarArchivo={() => {}} onVerArchivo={() => {}} onFirmar={() => {}} />
      {clavesServidor[field.clave] ? mensajes([clavesServidor[field.clave]], `clave:${field.clave}`) : null}
    </View>
  );
  const faltantes = intentadoForm && diseno ? problemasDeLaCarga(diseno) : [];

  const vistaFormulario = !formulario ? null : formulario.requiereArchivo ? (
    <View style={tarjeta}>
      <Text accessibilityRole="alert" style={[styles.error, { color: theme.colors.danger, fontFamily: typography.semibold }]}>Este ingreso se hace desde el backoffice.</Text>
    </View>
  ) : (
    <>
      {textoArchivosOmitidos(formulario.archivosOmitidos) ? (
        <View style={tarjeta}>
          <Text style={ayuda}>{textoArchivosOmitidos(formulario.archivosOmitidos)}</Text>
        </View>
      ) : null}
      {diseno ? diseno.grupos.map((grupo) => (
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
      <CustomButton title="Continuar" size="L" iconRight="arrow-forward" disabled={ocupado} onPress={seguirDeFormulario} />
    </>
  );

  const nombreResumen = persona?.nombre_completo || `${alta.nombre} ${alta.apellido}`.trim();
  const vistaConfirmar = (
    <>
      <View style={tarjeta}>
        <Text style={etiqueta}>Persona</Text>
        <Text style={ayuda}>{`${nombreResumen} · ${rotuloDocumento(persona ? persona.dni : datosAlta.dni, persona?.codigo_sin_documento)}${persona ? '' : ' (alta nueva)'}`}</Text>
        <Text style={etiqueta}>Cama</Text>
        <Text style={ayuda}>{`${codigo}${nombreSector ? ` · ${nombreSector}` : ''}`}</Text>
      </View>
      {familiares.length ? (
        <View style={tarjeta}>
          <Text accessibilityRole="header" style={titulo}>Vínculo familiar (opcional)</Text>
          <VinculoCampos opcional persona={nombreResumen} candidatos={familiares} valor={vinculo} deshabilitado={ocupado}
            onCambiar={(nuevo) => { setVinculo(nuevo); setErroresServidor((prev) => ({ ...prev, familiar_estadia_id: null, tipo_vinculo: null })); }}
            errores={{ ...(intentadoVinculo ? validarVinculo(vinculo, { opcional: true }) : {}),
              ...Object.fromEntries(['familiar_estadia_id', 'tipo_vinculo'].filter((c) => erroresServidor[c]).map((c) => [c, erroresServidor[c]])) }} />
          <Text style={ayuda}>Podés dejarlo para después.</Text>
        </View>
      ) : null}
      <CustomButton title="Ingresar persona" size="L" iconLeft="log-in-outline" loading={enviando} disabled={ocupado} onPress={pedirConfirmacion} />
    </>
  );

  return (
    <ScrollView style={{ flex: 1, backgroundColor: theme.colors.background }} contentContainerStyle={styles.content}
      keyboardShouldPersistTaps="handled" keyboardDismissMode={keyboardDismissModeFor('on-drag')}>
      <View style={tarjeta}>
        <Text accessibilityRole="header" style={titulo}>Ingresar persona</Text>
        <Text style={ayuda}>{`Cama ${codigo}${nombreSector ? ` · ${nombreSector}` : ''}`}</Text>
      </View>
      {esFamiliar ? (
        <View style={[styles.familia, { backgroundColor: statusTones.info.bg, borderColor: statusTones.info.bd }]}>
          <Text style={[styles.familiaTexto, { color: statusTones.info.tx, fontFamily: typography.semibold }]}>Vas a ingresar a alguien de la familia que ya está en la pieza.</Text>
        </View>
      ) : null}
      {aviso ? <Text accessibilityRole="alert" style={[styles.error, { color: theme.colors.danger, fontFamily: typography.semibold }]}>{aviso}</Text> : null}
      {cargandoFormulario ? <ActivityIndicator color={theme.colors.primary} accessibilityLabel="Cargando el formulario de ingreso" /> : null}
      {paso === 'persona' ? vistaPersona : paso === 'formulario' ? vistaFormulario : vistaConfirmar}
      {paso !== 'persona' ? <CustomButton title="Volver" size="L" variant="secondary" disabled={ocupado} onPress={volverUnPaso} /> : null}
      <CustomButton title="Cancelar" size="L" variant="secondary" disabled={ocupado} onPress={() => onCancelar?.()} />
      <CameraModal visible={escaner} purpose="scanner" locked={escanerTrabado} onClose={cerrarEscaner}
        onBarcodeScanned={alEscanear}
        onError={(e) => { cerrarEscaner(); showToast({ type: 'error', message: e?.message || 'No se pudo iniciar la cámara.' }); }} />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: { padding: 16, paddingBottom: 40, gap: 12 },
  card: { borderWidth: 1, borderRadius: radii.xl, padding: 14, gap: 8 },
  familia: { borderWidth: 1, borderRadius: radii.lg, padding: 12 },
  familiaTexto: { fontSize: fontSizes.sm },
  campo: { gap: 6 },
  titulo: { fontSize: fontSizes.base },
  etiqueta: { fontSize: fontSizes.sm },
  ayuda: { fontSize: fontSizes.xs },
  error: { fontSize: fontSizes.xs },
  opciones: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  opcion: { borderWidth: 1, borderRadius: radii.lg, paddingHorizontal: 14, paddingVertical: 10, minHeight: 44, justifyContent: 'center' },
  input: { minHeight: 46, borderWidth: 1, borderRadius: radii.lg, paddingHorizontal: 12, paddingVertical: 10, fontSize: fontSizes.sm },
});
