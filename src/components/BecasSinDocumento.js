import React, { useRef, useState } from 'react';
import { View, Text, StyleSheet } from 'react-native';
import CustomButton from './CustomButton';
import FechaInput from './FechaInput';
import TextInput from './FormInput';
import InterruptorSiNo from './InterruptorSiNo';
import SinDocumentoCampos from './SinDocumentoCampos';
import { useTheme } from '../context/ThemeContext';
import { sinConfirmacionVieja, validarSinDocumento } from '../utils/sinDocumento';
import { BECAS_SIN_DOCUMENTO } from '../utils/becasSinDocumento';
import { fontSizes, radii } from '../theme';

// Paso de identificación de Becas para quien no tiene documento (§19). Apagado, muestra lo de siempre
// (`children`: escanear y cargar el DNI). Prendido, pide los datos y sigue sin consultar a nadie.
// Lo cargado vive en la persona de la pantalla (así entra en el borrador): `onPersona(persona)` la reemplaza
// y `onContinuar(persona)` avanza. Apagarlo devuelve lo que había antes de prenderlo.
export default function BecasSinDocumento({ persona, onPersona, onContinuar, children }) {
  const { theme, typography } = useTheme();
  const prendido = persona.sin_documento === true;
  const datos = prendido ? persona : {};
  const anterior = useRef({});
  const [intentado, setIntentado] = useState(false);
  const cambiar = (clave, valor) => onPersona({ ...persona, ...sinConfirmacionVieja({ [clave]: valor }) });
  const errores = intentado ? validarSinDocumento({ ...datos, nombre: datos.nombres, sexo: datos.dni_sexo }) : {};
  const etiqueta = [styles.etiqueta, { color: theme.colors.text, fontFamily: typography.semibold }];
  const mensajes = (clave) => (errores[clave] || []).map((m) => (
    <Text key={m} accessibilityLiveRegion="polite" style={[styles.error, { color: theme.colors.danger, fontFamily: typography.medium }]}>{m}</Text>
  ));
  const texto = (clave, rotulo, error) => (
    <View style={styles.campo}>
      <Text style={etiqueta}>{`${rotulo} *`}</Text>
      <TextInput value={datos[clave] || ''} onChangeText={(v) => cambiar(clave, v)} accessibilityLabel={rotulo} autoCapitalize="words"
        style={[styles.input, { color: theme.colors.text, backgroundColor: theme.colors.surface, borderColor: errores[error]?.length ? theme.colors.danger : theme.colors.border }]} />
      {mensajes(error)}
    </View>
  );

  const alternar = (valor) => {
    setIntentado(false);
    if (valor) anterior.current = persona;
    onPersona(valor ? { sin_documento: true, dni_numero: BECAS_SIN_DOCUMENTO } : anterior.current);
  };
  const continuar = () => {
    setIntentado(true);
    if (Object.keys(validarSinDocumento({ ...datos, nombre: datos.nombres, sexo: datos.dni_sexo })).length) return;
    onContinuar(datos);
  };

  return (
    <View style={styles.bloque}>
      <InterruptorSiNo titulo="No tiene documento" valor={prendido} onChange={alternar} />
      {prendido ? (
        <View style={styles.bloque}>
          {texto('nombres', 'Nombre', 'nombre')}
          {texto('apellido', 'Apellido', 'apellido')}
          <Text style={etiqueta}>Sexo *</Text>
          <View style={styles.opciones}>
            {[['F', 'Femenino'], ['M', 'Masculino'], ['X', 'X']].map(([valor, rotulo]) => (
              <CustomButton key={valor} title={rotulo} variant={datos.dni_sexo === valor ? 'primary' : 'secondary'}
                accessibilityState={{ selected: datos.dni_sexo === valor }} onPress={() => cambiar('dni_sexo', valor)} />
            ))}
          </View>
          {mensajes('sexo')}
          <FechaInput label="Fecha de nacimiento" required value={datos.fecha_nacimiento || ''} onSelect={(v) => cambiar('fecha_nacimiento', v)} />
          {mensajes('fecha_nacimiento')}
          <SinDocumentoCampos valores={datos} onCambiar={cambiar} errores={errores} />
          <CustomButton title="Continuar sin documento" size="L" onPress={continuar} />
        </View>
      ) : children}
    </View>
  );
}

const styles = StyleSheet.create({
  bloque: { gap: 10 },
  campo: { gap: 6 },
  etiqueta: { fontSize: fontSizes.sm },
  input: { borderWidth: 1, borderRadius: radii.md, paddingHorizontal: 12, minHeight: 48, fontSize: fontSizes.sm },
  opciones: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  error: { fontSize: fontSizes.xs },
});
