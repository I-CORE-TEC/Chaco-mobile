import React, { useEffect, useRef, useState } from 'react';
import { View, Text, StyleSheet, Pressable, ActivityIndicator } from 'react-native';
import TextInput from './FormInput';
import CustomButton from './CustomButton';
import { useTheme } from '../context/ThemeContext';
import { intentarAccion } from '../services/plazasAccionesApi';
import { MAXIMO_A_LA_VISTA, VINCULO_VACIO, candidatosALaVista, getParentescos } from '../services/plazasVinculoApi';
import { fontSizes, radii } from '../theme';

const SIN_PARENTESCOS = 'No se pudo cargar la lista de parentescos.';

// De quién es familiar y qué parentesco tiene. Lo usan el ingreso (`opcional`) y «Agregar vínculo familiar».
// `valor`: `{ estadiaId, tipo, titulo }` (VINCULO_VACIO sin elegir). Tocar a la persona elegida la desmarca.
export default function VinculoCampos({ persona, candidatos, valor, onCambiar, errores = {}, deshabilitado = false, opcional = false }) {
  const { theme, typography } = useTheme();
  const [parentescos, setParentescos] = useState(null);
  const [fallo, setFallo] = useState(false);
  const [busqueda, setBusqueda] = useState('');
  const montado = useRef(true);

  const cargar = async () => {
    setFallo(false);
    const r = await intentarAccion(() => getParentescos());
    if (!montado.current) return;
    if (r.ok) {
      setParentescos(r.respuesta);
    } else {
      setFallo(true);
      // Sin la lista no se ve lo elegido: no se manda algo que no está a la vista.
      onCambiar(VINCULO_VACIO);
    }
  };
  useEffect(() => {
    montado.current = true;
    cargar();
    return () => { montado.current = false; };
  }, []);

  const etiqueta = [styles.etiqueta, { color: theme.colors.text, fontFamily: typography.semibold }];
  const ayuda = [styles.ayuda, { color: theme.colors.textMuted, fontFamily: typography.medium }];
  const mensajes = (campo) => (errores[campo] || []).map((m) => (
    <Text key={m} accessibilityLiveRegion="polite" style={[styles.ayuda, { color: theme.colors.danger, fontFamily: typography.medium }]}>{m}</Text>
  ));
  const opcion = (clave, a11y, activa, onPress, estilo, contenido) => (
    <Pressable key={clave} accessibilityRole="radio" accessibilityLabel={a11y} accessibilityState={{ selected: activa, checked: activa, disabled: deshabilitado }}
      disabled={deshabilitado} onPress={onPress}
      style={[estilo, { borderColor: activa ? theme.colors.primary : theme.colors.border, backgroundColor: activa ? theme.colors.primarySoft || theme.colors.surface : theme.colors.surface }]}>
      {contenido}
    </Pressable>
  );
  const texto = (activa) => ({ color: theme.colors.text, fontFamily: activa ? typography.semibold : typography.medium, fontSize: fontSizes.sm });

  if (fallo) {
    return (
      <>
        <Text accessibilityRole="alert" style={ayuda}>{opcional ? `${SIN_PARENTESCOS} Podés ingresar igual y cargar el vínculo después.` : SIN_PARENTESCOS}</Text>
        <CustomButton title="Reintentar" variant="secondary" disabled={deshabilitado} onPress={cargar} />
      </>
    );
  }
  if (!parentescos) return <ActivityIndicator color={theme.colors.primary} accessibilityLabel="Cargando los parentescos" />;

  const elegido = candidatos.find((c) => String(c.estadiaId) === String(valor.estadiaId));
  const { visibles, ocultos } = candidatosALaVista(candidatos, busqueda, valor.estadiaId);
  return (
    <>
      <Text style={etiqueta}>{`¿De quién es familiar?${opcional ? '' : ' *'}`}</Text>
      {candidatos.length > MAXIMO_A_LA_VISTA ? (
        <TextInput value={busqueda} onChangeText={setBusqueda} editable={!deshabilitado} accessibilityLabel="Buscar familiar" placeholder="Buscar cama, nombre o DNI"
          autoCorrect={false} placeholderTextColor={theme.colors.textSoft}
          style={[styles.input, { color: theme.colors.text, backgroundColor: theme.colors.surface, borderColor: theme.colors.border }]} />
      ) : null}
      {visibles.map((c) => {
        const activa = c === elegido;
        return opcion(c.estadiaId, `Familiar: ${c.nombre}, cama ${c.codigo}`, activa,
          () => onCambiar(activa ? VINCULO_VACIO : { ...valor, estadiaId: c.estadiaId }), styles.persona, (
            <>
              <Text style={[styles.nombre, texto(activa)]}>{c.nombre}</Text>
              <Text style={ayuda}>{`Cama ${c.codigo}`}</Text>
            </>
          ));
      })}
      {!visibles.length ? <Text style={ayuda}>Ninguna persona alojada coincide con la búsqueda.</Text> : null}
      {ocultos > 0 ? <Text style={ayuda}>{`Hay ${ocultos} más. Buscá por nombre, DNI o cama.`}</Text> : null}
      {mensajes('familiar_estadia_id')}
      {elegido ? (
        <>
          <Text style={etiqueta}>{`¿Qué es ${persona} de ${elegido.nombre}? *`}</Text>
          <View style={styles.opciones}>
            {parentescos.map((p) => {
              const activa = p.valor === valor.tipo;
              return opcion(p.valor, `Parentesco: ${p.titulo}`, activa, () => onCambiar({ ...valor, tipo: p.valor, titulo: p.titulo }), styles.opcion,
                <Text style={texto(activa)}>{p.titulo}</Text>);
            })}
          </View>
          {mensajes('tipo_vinculo')}
        </>
      ) : null}
    </>
  );
}

const styles = StyleSheet.create({
  etiqueta: { fontSize: fontSizes.sm },
  ayuda: { fontSize: fontSizes.xs },
  nombre: { flex: 1 },
  persona: { flexDirection: 'row', alignItems: 'center', gap: 10, borderWidth: 1, borderRadius: radii.lg, paddingHorizontal: 12, paddingVertical: 8, minHeight: 48 },
  opciones: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  opcion: { borderWidth: 1, borderRadius: radii.lg, paddingHorizontal: 14, paddingVertical: 10, minHeight: 44, justifyContent: 'center' },
  input: { minHeight: 46, borderWidth: 1, borderRadius: radii.lg, paddingHorizontal: 12, paddingVertical: 10, fontSize: fontSizes.sm },
});
