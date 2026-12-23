import React from 'react';
import { View, Text, StyleSheet } from 'react-native';
import * as WebBrowser from 'expo-web-browser';
import { useTheme } from '../../context/ThemeContext';
import CustomButton from '../CustomButton';
import { fontSizes, radii } from '../../theme';
import { esLoop, conFilaAgregada, sinFila, celdasDeLaFila, nuevoIdDeFila } from '../../services/definicionFormulario';

// Un grupo del constructor: título, textos (con sus enlaces) y campos. Cómo se dibuja
// cada campo lo decide la pantalla con `renderCampo`.
//
// Un grupo repetible (loop) dibuja una tarjeta por fila («Integrante 2») con sus celdas —que
// `renderCampo` recibe como cualquier campo, con su propia clave— y los botones para agregar
// (hasta el tope) y quitar filas. `onFilas(transformar)` aplica el cambio a los `valores` de la
// pantalla; `onQuitarCeldas(claves)` le avisa qué celdas se van, para borrar sus archivos.
export default function GrupoFormulario({ group, renderCampo, onEnlaceFallido, onFilas, onQuitarCeldas, valores }) {
  const { theme, typography } = useTheme();
  const texto = item => (
    <Text key={item.clave} style={[styles.personMeta, { color: theme.colors.text, fontFamily: typography.medium }]}>
      {String(item.texto || '').split(/(https?:\/\/[^\s]+)/g).map((part, index) => /^https?:\/\//.test(part) ? (
        <Text key={index} accessibilityRole="link" style={{ color: theme.colors.primary, textDecorationLine: 'underline' }}
          onPress={() => WebBrowser.openBrowserAsync(part).catch(onEnlaceFallido)}>{part}</Text>
      ) : part)}
    </Text>
  );
  const quitar = fila => {
    if (onQuitarCeldas) onQuitarCeldas(celdasDeLaFila(group, fila.id, valores));
    onFilas(prev => sinFila(prev, group, fila.id));
  };
  return (
    <View style={[styles.card, { backgroundColor: theme.colors.surface, borderColor: theme.colors.border }]}>
      <Text style={[styles.cardTitle, { color: theme.colors.text, fontFamily: typography.bold }]}>{group.titulo}</Text>
      {!!group.subtitulo && <Text style={[styles.personMeta, { color: theme.colors.textSoft, fontFamily: typography.medium }]}>{group.subtitulo}</Text>}
      {esLoop(group) && onFilas ? (
        <View>
          {group.filas.length ? null : (
            <Text style={[styles.personMeta, styles.vacio, { color: theme.colors.textSoft, fontFamily: typography.medium }]}>
              Todavía no hay filas cargadas.
            </Text>
          )}
          {group.filas.map(fila => (
            <View key={fila.id} accessibilityLabel={fila.etiqueta}
              style={[styles.fila, { borderColor: theme.colors.border, backgroundColor: theme.colors.background }]}>
              <View style={styles.filaHeader}>
                <Text style={[styles.filaTitulo, { color: theme.colors.text, fontFamily: typography.bold }]}>{fila.etiqueta}</Text>
                <CustomButton title="Quitar" variant="tertiary" size="SM" iconLeft="trash-outline" onPress={() => quitar(fila)} />
              </View>
              {fila.items.map(item => (item.tipo === 'texto' ? texto(item) : renderCampo(item)))}
            </View>
          ))}
          {group.filas.length < group.maximo ? (
            <CustomButton title={group.textoBoton} variant="secondary" size="SM" iconLeft="add-circle-outline"
              onPress={() => onFilas(prev => conFilaAgregada(prev, group, nuevoIdDeFila()))} />
          ) : (
            <Text style={[styles.personMeta, { color: theme.colors.textSoft, fontFamily: typography.medium }]}>
              Se pueden cargar hasta {group.maximo} filas.
            </Text>
          )}
        </View>
      ) : group.items.map(item => item.tipo === 'texto' ? texto(item) : renderCampo(item))}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    borderRadius: radii.xl,
    borderWidth: 1,
    padding: 14,
    marginBottom: 12,
    shadowColor: '#252F40',
    shadowOffset: { width: 0, height: 10 },
    shadowOpacity: 0.06,
    shadowRadius: 20,
    elevation: 2,
  },
  cardTitle: { fontSize: fontSizes.base, marginBottom: 8 },
  personMeta: {
    fontSize: fontSizes.xs,
  },
  vacio: { marginBottom: 10 },
  fila: { borderWidth: 1, borderRadius: radii.lg, padding: 12, marginBottom: 10 },
  filaHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 6 },
  filaTitulo: { fontSize: fontSizes.sm },
});
