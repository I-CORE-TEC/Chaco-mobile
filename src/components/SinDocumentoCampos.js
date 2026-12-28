import React from 'react';
import { View, Text, StyleSheet } from 'react-native';
import TextInput from './FormInput';
import CampoCatalogo from './formulario/CampoCatalogo';
import InterruptorSiNo from './InterruptorSiNo';
import { useTheme } from '../context/ThemeContext';
import { PROVINCIAS, TEXTO_CODIGO_PENDIENTE } from '../utils/sinDocumento';
import { fontSizes, radii } from '../theme';

// Lo que el alta de quien no tiene documento pide además de nombre, apellido, sexo y fecha: dónde nació, y
// «Es otra persona» cuando el servidor avisa que hay un legajo parecido (contrato de emergencia §19).
// `valores`: las claves del cuerpo. `errores`: `{clave: [mensajes]}`.
export default function SinDocumentoCampos({ valores, onCambiar, errores = {}, deshabilitado = false }) {
  const { theme, typography } = useTheme();
  const etiqueta = [styles.etiqueta, { color: theme.colors.text, fontFamily: typography.semibold }];
  const mensajes = (clave) => (errores[clave] || []).map((m, i) => (
    <Text key={`${clave}:${i}`} accessibilityLiveRegion="polite" style={[styles.error, { color: theme.colors.danger, fontFamily: typography.medium }]}>{m}</Text>
  ));
  const texto = (clave, rotulo, nota) => (
    <View style={styles.campo}>
      <Text style={etiqueta}>{rotulo}</Text>
      <TextInput value={valores[clave] || ''} onChangeText={(v) => onCambiar(clave, v)} editable={!deshabilitado} accessibilityLabel={rotulo}
        maxLength={80} autoCapitalize="words"
        style={[styles.input, { color: theme.colors.text, backgroundColor: theme.colors.surface, borderColor: errores[clave]?.length ? theme.colors.danger : theme.colors.border }]} />
      {nota ? <Text style={[styles.ayuda, { color: theme.colors.textMuted, fontFamily: typography.medium }]}>{nota}</Text> : null}
      {mensajes(clave)}
    </View>
  );
  const pideConfirmar = Boolean(errores.otra_persona?.length) || valores.otra_persona === true;

  return (
    <View style={styles.bloque}>
      <CampoCatalogo field={{ etiqueta: 'Provincia de nacimiento', requerido: !valores.pais_nacimiento }} value={valores.provincia_nacimiento || ''}
        onChange={(v) => onCambiar('provincia_nacimiento', v)} opciones={deshabilitado ? [] : PROVINCIAS} />
      {mensajes('provincia_nacimiento')}
      {texto('localidad_nacimiento', 'Localidad de nacimiento', 'Opcional. Si el sistema no la reconoce, rechaza el envío: ante la duda dejala vacía.')}
      {texto('pais_nacimiento', 'Otro país (si nació afuera)')}
      <Text style={[styles.ayuda, { color: theme.colors.textMuted, fontFamily: typography.medium }]}>{TEXTO_CODIGO_PENDIENTE}</Text>
      {mensajes('otra_persona')}
      {pideConfirmar ? (
        <InterruptorSiNo titulo="Es otra persona" valor={valores.otra_persona === true} deshabilitado={deshabilitado}
          onChange={(v) => onCambiar('otra_persona', v)} />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  bloque: { gap: 10 },
  campo: { gap: 6 },
  etiqueta: { fontSize: fontSizes.sm },
  input: { borderWidth: 1, borderRadius: radii.md, paddingHorizontal: 12, minHeight: 48, fontSize: fontSizes.sm },
  ayuda: { fontSize: fontSizes.xs },
  error: { fontSize: fontSizes.xs },
});
