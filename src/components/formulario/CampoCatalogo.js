import React, { useMemo, useState } from 'react';
import { View, Text, StyleSheet, Pressable, Modal, FlatList } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import TextInput from '../FormInput';
import { useTheme } from '../../context/ThemeContext';
import { fontSizes, radii } from '../../theme';
import { filtrarOpciones, fueraDelCatalogo } from '../../services/catalogoGeografico';

// Desplegable con búsqueda para las preguntas de Provincia y Localidad. Una provincia tiene
// cientos de localidades: la lista va en un modal con FlatList (virtualizada), no en chips.
// Guarda el nombre como texto. `opciones` es la lista del catálogo (puede estar vacía).
export default function CampoCatalogo({ field, value, onChange, opciones, aviso = '' }) {
  const { theme, typography } = useTheme();
  const [abierto, setAbierto] = useState(false);
  const [busqueda, setBusqueda] = useState('');
  const valor = String(value ?? '').trim();
  const sinOpciones = opciones.length === 0;
  const visibles = useMemo(() => (abierto ? filtrarOpciones(opciones, busqueda) : []), [abierto, opciones, busqueda]);
  const fuera = fueraDelCatalogo(valor, opciones);
  const etiqueta = `${field.etiqueta}${field.requerido ? ' *' : ''}`;
  const cerrar = () => { setAbierto(false); setBusqueda(''); };
  const elegir = (opcion) => { onChange(opcion); cerrar(); };
  const nota = aviso || (fuera && !sinOpciones
    ? 'Este valor se cargó como texto y no está en el catálogo. Elegí una opción para reemplazarlo.' : '');

  return (
    <View style={styles.formGroup}>
      <Text style={[styles.inputLabel, { color: theme.colors.text, fontFamily: typography.semibold }]}>{etiqueta}</Text>
      <Pressable
        onPress={() => setAbierto(true)}
        disabled={sinOpciones}
        accessibilityRole="button"
        accessibilityLabel={`${field.etiqueta}: ${valor || 'sin elegir'}`}
        accessibilityHint={sinOpciones ? aviso : 'Abre la lista para elegir una opción'}
        accessibilityState={{ disabled: sinOpciones, expanded: abierto }}
        style={[styles.caja, { borderColor: theme.colors.border, backgroundColor: theme.colors.surface }, sinOpciones && styles.deshabilitada]}
      >
        <Text numberOfLines={1} style={[styles.cajaTexto, { color: valor ? theme.colors.text : theme.colors.textSoft, fontFamily: valor ? typography.medium : typography.regular }]}>
          {valor || (sinOpciones ? 'No disponible' : 'Elegir')}
        </Text>
        <Ionicons name="chevron-down" size={18} color={theme.colors.icon} />
      </Pressable>
      {nota ? (
        <Text accessibilityRole="alert" style={{ color: theme.colors.textSoft, fontFamily: typography.medium, fontSize: fontSizes.xs }}>{nota}</Text>
      ) : null}
      <Modal visible={abierto} animationType="slide" transparent onRequestClose={cerrar}>
        <View style={styles.fondo}>
          <View style={[styles.hoja, { backgroundColor: theme.colors.surfaceRaised || theme.colors.surface, borderColor: theme.colors.border }]}>
            <View style={styles.cabecera}>
              <Text accessibilityRole="header" style={[styles.titulo, { color: theme.colors.text, fontFamily: typography.bold }]}>{field.etiqueta}</Text>
              <Pressable onPress={cerrar} accessibilityRole="button" accessibilityLabel={`Cerrar la lista de ${field.etiqueta}`} style={styles.cerrar}>
                <Ionicons name="close" size={22} color={theme.colors.text} />
              </Pressable>
            </View>
            <TextInput
              value={busqueda}
              onChangeText={setBusqueda}
              accessibilityLabel={`Buscar ${field.etiqueta}`}
              placeholder="Buscar"
              placeholderTextColor={theme.colors.textSoft}
              autoCorrect={false}
              style={[styles.buscador, { color: theme.colors.text, borderColor: theme.colors.border, backgroundColor: theme.colors.surface }]}
            />
            <FlatList
              data={visibles}
              keyExtractor={(opcion) => opcion}
              initialNumToRender={20}
              maxToRenderPerBatch={20}
              windowSize={7}
              keyboardShouldPersistTaps="handled"
              ListEmptyComponent={<Text style={[styles.vacio, { color: theme.colors.textSoft, fontFamily: typography.medium }]}>Sin resultados</Text>}
              renderItem={({ item: opcion }) => {
                const elegida = opcion === valor;
                return (
                  <Pressable
                    onPress={() => elegir(opcion)}
                    accessibilityRole="button"
                    accessibilityLabel={opcion}
                    accessibilityState={{ selected: elegida }}
                    style={[styles.fila, { borderColor: theme.colors.border }, elegida && { backgroundColor: `${theme.colors.primary}18` }]}
                  >
                    <Text style={[styles.filaTexto, { color: elegida ? theme.colors.primary : theme.colors.text, fontFamily: elegida ? typography.bold : typography.medium }]}>{opcion}</Text>
                    {elegida ? <Ionicons name="checkmark" size={18} color={theme.colors.primary} /> : null}
                  </Pressable>
                );
              }}
            />
          </View>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  formGroup: { marginBottom: 14 },
  inputLabel: { fontSize: fontSizes.sm, marginBottom: 7 },
  caja: {
    minHeight: 46, borderWidth: 1, borderRadius: radii.lg, paddingHorizontal: 12,
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8,
  },
  deshabilitada: { opacity: 0.6 },
  cajaTexto: { flex: 1, fontSize: fontSizes.sm },
  fondo: { flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(0,0,0,0.4)' },
  hoja: { maxHeight: '85%', minHeight: '55%', borderTopLeftRadius: radii.lg, borderTopRightRadius: radii.lg, borderWidth: 1, padding: 14 },
  cabecera: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 10 },
  titulo: { fontSize: fontSizes.md || fontSizes.sm },
  cerrar: { minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  buscador: { minHeight: 46, borderWidth: 1, borderRadius: radii.lg, paddingHorizontal: 12, paddingVertical: 10, fontSize: fontSizes.sm, marginBottom: 8 },
  fila: { minHeight: 46, borderBottomWidth: 1, paddingHorizontal: 8, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  filaTexto: { flex: 1, fontSize: fontSizes.sm },
  vacio: { textAlign: 'center', padding: 20, fontSize: fontSizes.sm },
});
