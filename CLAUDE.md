# Chaco-mobile (DATAÑACH)

App de campo para relevamientos, emergencias y dispositivos. Se entrega como **PWA estática** servida por Nginx y funciona sin conexión. El backend es otro repositorio (Chaco-Back, Django): acá no se agrega backend.

- Expo SDK 54, React Native 0.81, React 19, React Native Web. **JavaScript, sin TypeScript.**
- Persistencia con Expo SQLite: una base por módulo, cada una con su cola de envío.
- Node 22.14.

## Antes de empezar

1. Leé en el [`README.md`](README.md) la sección del módulo que vas a tocar. Ahí están las reglas funcionales, con su motivo. Es largo: buscá por título, no lo leas entero.
2. Si el README y el código no coinciden, manda el código. Avisá la diferencia.
3. Revisá la versión de una librería en `package.json` antes de usar su API.

## Comandos

```bash
npm ci
npm run web -- --clear     # desarrollo; necesita .env.local (ver README)
npm test                   # suite completa, cerca de un minuto
node --test tests/<archivo>.test.cjs   # una sola prueba
npm run build:web          # export de producción en dist/
npm run test:web           # Chromium con SQLite real; genera dist-browser/, que no se publica
npx expo-doctor
npm run version:subir      # obligatorio en cada PR: el CI falla si la versión no sube
```

## Dónde va cada cosa

- `App.js` elige el módulo y `src/navigation/` tiene la entrada de cada uno: `BecasApp`, `DispositivosApp` y `EmergenciaApp`.
- `src/screens/`: pantallas. Dibujan y llaman a servicios.
- `src/services/`: API, bases locales, colas y sincronización. La lógica va acá, con su test en `tests/`.
- `src/utils/`: funciones puras.
- `src/components/` y `src/theme/`: interfaz compartida y tokens.
- Un archivo `.web.js` reemplaza al `.js` en la PWA. Si tocás uno, revisá el otro.

## Reglas que no se rompen

- **No perder datos cargados sin señal.** Un cambio en una cola o en una base local contempla lo que ya está guardado en los teléfonos.
- El `uuid_cliente` de un envío nace una vez y no cambia en los reintentos.
- Ante un resultado incierto (red, timeout, 5xx), no se da por hecho ni por fallido. Seguí el patrón del módulo.
- Las reglas de la app ayudan a cargar bien; las que valen son las del backend.
- La hora de los relevamientos es la de `America/Argentina/Buenos_Aires`, no la del teléfono.
- Nunca subas datos de personas, tokens ni archivos `.env`: este repositorio es público.

## Diseño

- Usá los tokens de `src/theme/` y los componentes de `src/components/`. No escribas colores literales en una pantalla.
- La persona trabaja de pie, con el teléfono en la mano y a veces sin señal. Toda pantalla resuelve carga, vacío, error y sin conexión.
- Probá con textos largos, teclado abierto y pantalla chica.

## Performance

- Medí antes y después, en el export de producción y no en el modo desarrollo.
- Una lista que puede crecer usa `FlatList`, no `ScrollView` con `map`.
- Un temporizador, una suscripción o una `blob:` URL se libera al salir de la pantalla.

## Archivos grandes

`src/screens/RelevamientoDetailScreen.js` (más de 3800 líneas) y `src/services/relevamientoService.js` (más de 2500) no deben seguir creciendo. Lo nuevo va en un componente, un hook o un servicio aparte. Partirlos es una tarea propia: no lo mezcles con otro cambio.

## Terminado

- `npm test` pasa y mostraste el resultado. Si tocaste persistencia, colas o cámara, también `npm run test:web`.
- El cambio tiene un test que falla sin él.
- La versión subió y el README refleja la regla nueva.
- Dijiste qué probar en un teléfono, con y sin señal.

Los PR van contra **`test`**, nunca contra `main`. No integres ni publiques sin aprobación.
