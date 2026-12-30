import React, { useEffect, useMemo, useRef, useState } from 'react';
import { View, Text, StyleSheet, ScrollView } from 'react-native';
import CustomButton from '../components/CustomButton';
import VinculoCampos from '../components/VinculoCampos';
import { useTheme } from '../context/ThemeContext';
import { useToast } from '../context/ToastContext';
import { TEXTO_SIN_RED, intentarAccion } from '../services/plazasAccionesApi';
import { VINCULO_VACIO, candidatosAVinculo, nombreNatural, validarVinculo, vincularEstadia } from '../services/plazasVinculoApi';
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

// «Agregar vínculo familiar» de una persona ya alojada: con quién del edificio y qué parentesco. Pide confirmar
// (desde la app no se quita), va solo con conexión y no se manda dos veces. Props: `{ plaza, sector?, mapa,
// onListo(mapa), onCancelar() }`.
export default function PlazasVinculoScreen({ plaza = null, sector = null, mapa = null, onListo, onCancelar, onEnviando, onCambios }) {
  const { theme, typography } = useTheme();
  const { showToast, showAlert } = useToast();
  const [vinculo, setVinculo] = useState(VINCULO_VACIO);
  const [intentado, setIntentado] = useState(false);
  const [erroresServidor, setErroresServidor] = useState({});
  const [aviso, setAviso] = useState('');
  const [enviando, setEnviando] = useState(false);
  const enviandoRef = useRef(false);
  const montado = useRef(true);
  useEffect(() => { montado.current = true; return () => { montado.current = false; }; }, []);

  const nombre = nombreNatural(plaza?.persona?.nombre) || 'la persona';
  const candidatos = useMemo(() => candidatosAVinculo(mapa, plaza), [mapa, plaza]);
  const hayCambios = vinculo.estadiaId != null;
  useEffect(() => { avisar(onCambios, hayCambios); }, [hayCambios]);

  const cambiar = (nuevo) => {
    setVinculo(nuevo);
    setErroresServidor({});
    setAviso('');
  };

  const enviar = async () => {
    if (enviandoRef.current) return;
    enviandoRef.current = true;
    setEnviando(true);
    avisar(onEnviando, true);
    setAviso('');
    try {
      const r = await intentarAccion(() => vincularEstadia(plaza?.estadia_id, vinculo), 'estadia');
      if (r.ok) {
        showToast({ type: 'success', message: 'Vínculo guardado.' });
        onListo?.(r.respuesta?.mapa ?? null);
        return;
      }
      if (!montado.current) return;
      const c = r.clasificacion;
      if (c.tipo === 'sin_red') {
        showAlert('Sin conexión', TEXTO_SIN_RED, [{ text: 'Entendido' }]);
      } else if (c.tipo === 'no_encontrada') {
        showAlert('Estadía no disponible', c.mensaje, [{ text: 'Entendido', onPress: () => onCancelar?.() }]);
      } else {
        const errores = c.errores || {};
        setErroresServidor(errores);
        setAviso(errores.familiar_estadia_id || errores.tipo_vinculo ? '' : c.mensaje);
      }
    } finally {
      enviandoRef.current = false;
      if (montado.current) setEnviando(false);
      avisar(onEnviando, false);
    }
  };

  const confirmar = () => {
    if (enviandoRef.current) return;
    setIntentado(true);
    setErroresServidor({});
    if (Object.keys(validarVinculo(vinculo)).length) return;
    const familiar = candidatos.find((c) => String(c.estadiaId) === String(vinculo.estadiaId));
    showAlert('Guardar vínculo', `${nombre} queda como ${vinculo.titulo} de ${familiar?.nombre}. Para quitarlo hay que entrar a la web.`, [
      { text: 'Revisar', style: 'cancel' },
      { text: 'Guardar vínculo', onPress: enviar },
    ]);
  };

  const tarjeta = [styles.card, { backgroundColor: theme.colors.surface, borderColor: theme.colors.border }];
  const ayuda = [styles.ayuda, { color: theme.colors.textMuted, fontFamily: typography.medium }];
  return (
    <ScrollView style={{ flex: 1, backgroundColor: theme.colors.background }} contentContainerStyle={styles.content}
      keyboardShouldPersistTaps="handled" keyboardDismissMode={keyboardDismissModeFor('on-drag')}>
      <View style={tarjeta}>
        <Text accessibilityRole="header" style={[styles.titulo, { color: theme.colors.text, fontFamily: typography.bold }]}>{nombre}</Text>
        <Text style={ayuda}>{`Cama ${plaza?.codigo ?? ''}${sector?.nombre ? ` · ${sector.nombre}` : ''}`}</Text>
      </View>
      {aviso ? <Text accessibilityRole="alert" style={[styles.ayuda, { color: theme.colors.danger, fontFamily: typography.semibold }]}>{aviso}</Text> : null}
      {candidatos.length ? (
        <>
          <View style={tarjeta}>
            <VinculoCampos persona={nombre} candidatos={candidatos} valor={vinculo} onCambiar={cambiar} deshabilitado={enviando}
              errores={{ ...(intentado ? validarVinculo(vinculo) : {}), ...erroresServidor }} />
          </View>
          <Text style={ayuda}>El vínculo queda guardado en el legajo de las dos personas.</Text>
          <CustomButton title="Guardar vínculo" size="L" loading={enviando} disabled={enviando} onPress={confirmar} />
        </>
      ) : <Text style={ayuda}>No hay otra persona alojada en este edificio.</Text>}
      <CustomButton title="Cancelar" size="L" variant="secondary" disabled={enviando} onPress={() => onCancelar?.()} />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: { padding: 16, paddingBottom: 40, gap: 12 },
  card: { borderWidth: 1, borderRadius: radii.xl, padding: 14, gap: 8 },
  titulo: { fontSize: fontSizes.base },
  ayuda: { fontSize: fontSizes.xs },
});
