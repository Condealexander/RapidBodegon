# RapidBodegón

Sistema interno de gestión de crédito, pagos, inventario y cobranza para
clientes y administradores. La aplicación permite consultar saldos, registrar
pagos, aprobar consumos, revisar ciclos de cobro, gestionar stock y operar
desde navegador o como app instalable en dispositivos.

**Aplicación web:** https://rapid-bodegon-alexyanez1993-5085.vercel.app

## Estado actual de la app

La solución ya incluye varias mejoras y preparativos de producto que no estaban
en la versión inicial:

- PWA instalable con soporte offline y actualización automática.
- Empaquetado nativo para Android e iOS con Capacitor.
- Carga diferida de las vistas de cliente y administración; gráficos y XLSX se
  descargan con el panel, y XLSX solo al solicitar una importación.
- Registro del service worker después de la carga inicial de la página para
  reducir trabajo durante el arranque, manteniendo la precarga PWA para uso offline.
- Los recursos del build se sirven desde el precache versionado de Workbox; no
  se aplica una caché runtime genérica a scripts de terceros ni a chunks que
  puedan quedar obsoletos tras una actualización. Si falla una importación
  diferida, la app intenta recargar una vez y luego ofrece un control visible
  para volver a cargar; si el navegador no permite guardar el intento de
  recuperación, ofrece el control manual sin repetir recargas. Un fallo de
  Google Analytics no bloquea la aplicación.
- Actualización diaria de la tasa de cobro desde DolarApi al abrir el panel
  administrativo y al comenzar un nuevo día venezolano mientras la sesión de
  administración sigue activa, con opción de ajuste manual y registro de origen/hora.
- API serverless de Vercel (`api/payments.ts`) para reportar, aprobar y
  rechazar pagos con Firebase Admin SDK. Verifica tokens de Firebase
  Authentication, comprueba el rol ADMIN en Firestore y actualiza pagos,
  saldos y el contador de pendientes mediante transacciones atómicas. No
  requiere Firebase Cloud Functions ni el plan Blaze.
- Las escrituras de pagos desde el navegador continúan bloqueadas por
  `firestore.rules`; la API usa credenciales de servicio exclusivamente en
  el servidor de Vercel.
- Soporte para temas claro/oscuro, importación de inventario y cierre de ciclos.
- Selección del tema claro/oscuro disponible desde el inicio de sesión; la
  preferencia guardada se conserva al entrar en la vista de cliente o admin.
- Login y vista de cliente mantienen una paleta sincronizada en ambos temas,
  con adornos estacionales más visibles y un gorro navideño en el logo del
  bodegón durante la temporada correspondiente; Login tiene más espacio y el
  cliente un encabezado adaptable a móviles y mayor separación entre secciones.
- El panel administrativo comparte la identidad visual del inicio de sesión y
  ClientView, con adaptaciones para modo claro, gráficos y estados.
- Tarjetas, encabezados, botones y campos comparten tratamiento visual; los
  controles principales conservan foco visible, y los campos de cliente/admin
  usan tamaño de lectura cómodo en móvil. Superficies y bordes se adaptan al
  tema claro y oscuro. Login permite desplazamiento vertical en pantallas bajas
  y mantiene visible su botón de acceso junto al aviso de privacidad, que
  conserva contraste legible en tema claro.
- Google Analytics 4 mide vistas generales solo después de que la persona acepta
  la analítica; se puede rechazar o retirar el consentimiento desde Privacidad.
- Scripts de administración con Firebase Admin SDK para crear usuarios y
  mantener datos sensibles fuera del navegador.
- Aviso visible de conexión offline y de día de corte para clientes con saldo
  pendiente; el inicio incluye una animación temática de productos de bodega.

## Stack

- React 19 + TypeScript + Vite 6.
- Tailwind CSS 4 para la interfaz.
- Firebase Authentication + Cloud Firestore.
- Firebase Admin SDK en endpoints serverless de Vercel para operaciones
  financieras privilegiadas.
- Recharts para dashboards y métricas administrativas.
- SheetJS (`xlsx`) para importación de inventario desde Excel/CSV.
- Vite PWA + Capacitor para app instalable y packaging nativo.
- Vercel para hosting de la web app.

La lógica de negocio central vive en `src/store/AppContext.tsx`; las vistas en
`src/views/`, los componentes reutilizables en `src/components/`, los tipos en
`src/types/` y la autorización en `firestore.rules`.

## Privacidad y analítica

La aplicación solicita consentimiento antes de cargar Google Analytics 4. La
elección (aceptada o rechazada) se guarda en el almacenamiento local del
navegador; si no puede guardarse o no hay decisión, Analytics permanece
desactivado. El control «Privacidad» está disponible en las distintas vistas
para revisar el aviso y cambiar la preferencia; al guardar una decisión, el
aviso se cierra. Al retirar el consentimiento se deshabilitan los envíos
posteriores de Analytics.

Con consentimiento, se registran vistas generales de Login, cliente y
administración para medir uso de la aplicación. No se envían nombres, UID, PIN,
saldos, referencias de pago, consumos ni eventos financieros; tampoco se
habilitan Google Signals ni personalización publicitaria. Google puede recibir
información técnica de navegación y usar cookies o identificadores de analítica.
La app no envía formularios ni eventos de negocio; la medición mejorada de
formularios, clics u otras interacciones, si está habilitada en la propiedad de
GA4, se configura por separado en la consola de Google y debe revisarse allí.
El aviso de privacidad integrado describe este tratamiento; debe mantenerse
alineado con las prácticas reales y los requisitos aplicables.

## Flujo principal

### Cliente

- Inicia sesión con nombre y PIN; la app normaliza el nombre y genera un correo
  sintético para Firebase Authentication. Ejemplo: `JUAN PEREZ` →
  `JUANPEREZ@rapidbodegon.local`.
- Consulta saldo pendiente en USD, su conversión a bolívares según la tasa
  global y el estado de cuenta.
- Revisa el próximo corte y los movimientos de su cuenta.
- Consulta datos bancarios de pago móvil/transferencia, con copia individual o
  copia masiva de todos los campos relevantes.
- Reporta pagos con monto y referencia; esos reportes quedan `PENDING` hasta
  su aprobación por parte del administrador. La interfaz acepta referencias
  numéricas de 4 a 12 dígitos. El administrador verifica manualmente en el banco
  si el pago se recibió y aprueba o rechaza el reporte; una referencia no se
  puede reutilizar desde la interfaz mientras otro reporte con ella no esté
  rechazado. El monto máximo reportable es el saldo adeudado menos otros pagos
  que sigan pendientes de validación; la callable del backend vuelve a validar
  el saldo antes de aceptar el reporte. El campo de monto inicia en `0.00` (o
  `0,00` en Bs) y aplica una máscara de centavos: al escribir o pegar dígitos
  los interpreta con dos decimales automáticos (por ejemplo, `1234` se muestra
  como `12.34` / `12,34`).
- Consulta historial de pagos y consumos, y recibe onboarding y aviso de
  privacidad.
- Visualiza precios y productos disponibles, ocultando items sin stock.
- Puede alternar entre tema claro y oscuro.
- Elige tema claro u oscuro desde Login; la selección se guarda en el navegador
  y se mantiene al entrar a ClientView. Si aún no ha elegido, se usa el tema
  oscuro.
- La app se comporta como PWA y puede instalarse en el escritorio o móvil.
- En un día de corte, si mantiene saldo pendiente, ve un aviso con el monto y
  un acceso directo al formulario para reportar el pago.
- Si el navegador informa que no hay conexión, ve un aviso de modo offline.

El flujo para reportar consumo propio existe en código, pero hoy está
desactivado con `ENABLE_CONSUMPTION_REPORT = false` en `src/views/ClientView.tsx`.

### Administrador

- Revisa el crédito global por cobrar, la recaudación del ciclo actual y el
  estado de clientes.
- Al seleccionar un cliente desde el directorio, consulta sus consumos
  completados del ciclo vigente con fecha, producto, cantidad e importe.
- Registra egresos administrativos en USD con descripción, consulta los últimos
  50 movimientos y ve el recaudado neto del ciclo y el disponible global
  acumulado, con su equivalente en Bs. Los egresos no modifican el inventario.
- Busca clientes por nombre y revisa gráficos de ventas diarias.
- Filtra el directorio por saldo pendiente o al día según el saldo actual del
  cliente; los pagos aún no aprobados no se descuentan del saldo.
- Prepara varios productos y cantidades para un cliente antes de guardar el
  consumo, hasta 200 productos distintos por operación. El registro conjunto
  relee precios, stock y cliente en Firestore y actualiza transacciones, saldo
  y stock dentro de una sola transacción; si no hay stock o falla una
  validación, no se guarda parcialmente. El total multiplica la cantidad por el
  precio unitario redondeado a centavos, igual que el precio mostrado.
- En móvil, las secciones administrativas se reorganizan para mostrar primero
  consumos, luego el directorio y su historial, egresos y ciclos; las gráficas
  y el orden de escritorio se conservan.
- Aprueba o rechaza pagos y solicitudes de consumo pendientes.
- Ajusta varios stocks manualmente y guarda los cambios juntos con un solo
  botón, o importa `.xlsx`, `.xls` y `.csv` con columnas `PRODUCTO` y `STOCK`,
  y una columna opcional `PRECIO`.
- La tasa se consulta al abrir el panel y cuando comienza un nuevo día de
  Venezuela mientras la sesión de administración sigue activa. Se usa el
  promedio de las tasas oficial y paralela de DolarApi cuando ambas están
  disponibles; si solo hay una, se usa esa. Si falla la consulta, se reintenta
  cada cinco minutos mientras el panel siga abierto. El administrador también
  puede actualizarla manualmente. La pantalla muestra origen y hora de la
  última actualización; si falla la consulta automática, se conserva la tasa
  guardada. No es una tarea de servidor: no se ejecuta con la app cerrada.
- Revisa el histórico de ciclos y cierra períodos de cobro.
- Puede cambiar el tema visual y operar desde la misma experiencia web o la
  versión instalada como app.

## Ciclos de cobro

Los cortes se calculan en días fijos del mes y la app detecta el próximo corte
junto con días restantes. Cuando un administrador abre la vista de
administración, la aplicación revisa ciclos vencidos pendientes y consolida
pagos y consumos completados en el período.

La lógica espera que el snapshot de ciclos cerrados esté confirmado por el
servidor. Para cada período consulta directamente desde el servidor los
movimientos cuyo `date` está dentro del intervalo y crea cada cierre en una
transacción solo si aún no existe; no depende del historial administrativo,
que muestra como máximo 1.000 transacciones. El cierre usa los resultados de esa
consulta puntual, así que movimientos que se completen después no reescriben un
ciclo ya cerrado. La prueba con emuladores
`src/utils/cycle.test.mjs` crea 1.505 movimientos completados, valida los
límites del intervalo y comprueba que un ciclo ya cerrado no se sobrescriba.
No es una tarea automatizada por servidor: un administrador debe abrir la app
después de un corte para ponerla al día. La revisión se hace hasta 12 ciclos
consecutivos, y se detiene al encontrar uno ya cerrado.

## PWA y empaquetado nativo

### PWA

- `vite-plugin-pwa` configura la app como instalable y con actualización
  automática.
- El registro del service worker se difiere hasta que termina la carga inicial
  de la página, con una espera breve adicional.
- Se registra un service worker con cache de recursos estáticos y cache Network
  First para llamadas de Firebase.
- La aplicación se puede instalar en escritorio y dispositivos móviles sin usar
  un store.
- Las vistas de cliente y administración se cargan bajo demanda. Los chunks
  diferidos siguen incluidos en la precarga offline del service worker.

### Capacitor

- El proyecto está configurado para packaging nativo en Android e iOS.
- `capacitor.config.ts` define el identificador de la app y el directorio de
  salida web (`dist`).
- Los directorios `android/` e `ios/` ya existen y están listos para sincronizar
  y compilar con Capacitor.
- Los comandos principales son:

```bash
npm run build
npx cap sync
```

La app aún no está publicada en tiendas ni conectada a un flujo de distribución
nativo completo; esto queda como siguiente paso operativo.

## Cloud Functions y backend

Las Callable Functions de `functions/` usan Node.js 22 y Firebase Functions
v7. El flujo de pagos ya está conectado desde el cliente: reportar, aprobar y
rechazar se ejecutan server-side. El backend valida identidad, rol, saldo,
referencias repetidas y pagos pendientes; serializa reportes concurrentes por
cliente y actualiza en una transacción el estado del pago, el saldo, el
acumulado financiero y `users/{uid}.pendingPaymentCents`. Ese contador interno
se inicializa desde pagos históricos pendientes cuando se usa por primera vez.

`src/firebase.ts` configura Functions en `us-central1` y conecta su emulador
cuando `VITE_USE_FIREBASE_EMULATORS=true`. Las reglas locales ya reservan las
escrituras de pagos a Functions, pero las reglas y funciones deben desplegarse
antes de publicar la versión web conectada. La notificación externa por
CallMeBot sigue aplazada y no se ejecuta en este repositorio.

Para validar localmente, inicia los emuladores de Auth, Firestore y Functions
desde la carpeta de la aplicación y usa `VITE_USE_FIREBASE_EMULATORS=true` en
el entorno de Vite. Antes de publicar, valida el flujo completo y coordina el
despliegue de Functions, reglas y frontend; la compilación no despliega ni
prueba recursos de Firebase en producción.

## Datos de Firestore

| Colección | Campos principales |
|---|---|
| `users/{uid}` | `id`, `name`, `role` (`ADMIN` o `CLIENT`), `balanceUSD`, `pendingPaymentCents?` (contador interno del backend) |
| `products/{id}` | `id`, `name`, `priceUSD`, `stock` |
| `transactions/{id}` | `userId`, `type` (`CONSUMPTION` o `PAYMENT`), `amountUSD`, `date`, `status` (`PENDING`, `COMPLETED` o `REJECTED`), `productId?`, `quantity?`, `reference?` |
| `config/global` | `exchangeRate`, `cutoffDays`, `bankDetails` |
| `cycles/{id}` | `periodStart`, `periodEnd`, `totalCollected`, `totalConsumption`, `closedAt` |
| `expenses/{id}` | `description`, `amountUSD`, `date`, `createdBy`; registros administrativos inmutables |
| `financials/global` | `initialized`, `totalCollectedUSD`, `totalExpensesUSD`, `updatedAt`; acumulados financieros actualizados junto con pagos aprobados y egresos |

## Seguridad y limitaciones actuales

`firestore.rules` restringe por rol el acceso a perfiles, productos,
configuración y ciclos. La documentación refleja el comportamiento que la app
espera y el estado operativo actual, pero la validación de la interfaz no
sustituye las reglas de Firestore.

El disponible global se calcula a partir del acumulado persistente de pagos
aprobados menos egresos, no de la lista del panel que limita el historial de
transacciones a 1.000 documentos. Antes de habilitar esta versión en un
proyecto existente, inicializa una sola vez los acumulados con credenciales
autorizadas de Firebase Admin. Coordina una breve ventana sin aprobaciones:
publica primero las reglas que exigen la actualización atómica del agregado,
ejecuta la migración y luego habilita el cliente actualizado.

```bash
npm run migrate-financials -- --project=rapidbodegon
```

El script suma todos los pagos completados existentes y egresos ya registrados,
crea `financials/global` y se niega a sobrescribir un acumulado inicializado.
Desde entonces, aprobar un pago o registrar un egreso actualiza su movimiento y
el acumulado correspondiente en una misma transacción de Firestore. Las reglas
permiten lectura de estos datos solo a ADMIN; los egresos no se pueden editar ni
borrar desde el cliente.

El neto del ciclo vigente es la suma de pagos completados desde el último corte
menos los egresos del mismo período. El disponible global es acumulado entre
ciclos y no se reinicia al corte. En el panel, el historial del cliente lista
solo sus consumos completados desde el corte vigente.

Firebase App Check sigue desactivado por defecto y solo se inicializa si
`VITE_APP_CHECK_ENABLED=true`, hay una clave `VITE_RECAPTCHA_SITE_KEY` y no se
usan emuladores. Antes de inicializarlo, el cliente comprueba durante hasta
cuatro segundos si el endpoint de reCAPTCHA Enterprise es alcanzable; si falla,
continúa la sesión sin App Check para evitar que una carga bloqueada deje
Firestore esperando indefinidamente. La CSP de Vercel permite ese chequeo.
App Check no está actualmente en modo `Enforced`; antes de activarlo en un
entorno real, valida la clave, el dominio y el flujo de Auth/Firestore.

Antes de confiar en producción:

- validar UID, tipo y estado en las reglas para transacciones;
- comprobar permisos de cliente y administrador con datos reales;
- confirmar que los scripts de Admin SDK solo se ejecutan en entorno autorizado.

La app no crea cuentas `ADMIN` desde el cliente; ese proceso se hace con scripts
server-side y credenciales de Application Default Credentials.

## Scripts administrativos

Los scripts de `scripts/` usan Firebase Admin SDK y se ejecutan fuera del
navegador. Para configurarlos, se recomienda:

```bash
gcloud auth application-default login
```

| Script | Uso |
|---|---|
| `create-admin.mjs` | Crear o actualizar cuenta admin y PIN: `node scripts/create-admin.mjs "ADMINISTRADOR" "pinSeguro" --project=rapidbodegon` |
| `reset-pin.mjs` | Cambiar PIN de un cliente sin tocar perfil ni saldo: `node scripts/reset-pin.mjs "JUAN PEREZ" "nuevoPinDe8Digitos" --project=rapidbodegon` |
| `seed-data.mjs` | Cargar productos iniciales y `config/global`: `node scripts/seed-data.mjs --project=rapidbodegon` |
| `import-products.mjs` | Reemplazar productos de prueba `p1` a `p8` con catálogo del script: `node scripts/import-products.mjs --project=rapidbodegon` |
| `migrate-financials.mjs` | Inicializar una sola vez `financials/global` desde pagos y egresos existentes: `npm run migrate-financials -- --project=rapidbodegon` |
| `recalc-balances.mjs` | Comparar saldos de clientes y totales globales con el historial. Por defecto es simulacro; solo escribe con `--apply` y guarda un respaldo fuera del repositorio. Permite excluir nombres con `--skip="NOMBRE UNO,NOMBRE DOS"`. |

El importador asigna un stock inicial de 100 unidades. Revisa los cambios antes
de operar y ajusta existencias desde el panel de inventario si se requiere
contenido real del negocio.

`recalc-balances.mjs` requiere credenciales ADC autorizadas. Revisa el resultado
del simulacro y cualquier saldo manual antes de usar `--apply`; el script no
debe ejecutarse como parte del build ni sin una revisión de los datos que
corregiría.

### Protección de scripts

Los agentes no deben editar, formatear, mover, renombrar ni eliminar archivos de
`rapidbodegón-app/scripts/` sin autorización explícita del usuario/mantenedor.
Los cambios autorizados deben limitarse al alcance aprobado y quedar sujetos a
revisión del CODEOWNER.

El workflow `.github/workflows/protect-admin-scripts.yml` exige la etiqueta
`admin-scripts-approved` en los PR que cambien esos scripts (y sus archivos de
protección); el repositorio debe tener creada esa etiqueta. La etiqueta solo
señala la excepción; la aprobación efectiva debe provenir de la revisión del
CODEOWNER. Para que GitHub bloquee el merge, la configuración del repositorio
debe exigir el check
`require-admin-script-authorization` y la revisión del CODEOWNER en la
protección de rama/reglaset de `main`. Sin esa configuración externa, el workflow
informa el incumplimiento, pero no impide por sí solo un merge.

## Desarrollo local

Requiere Node.js, Firebase Auth (Email/Password) y Firestore. La configuración
se carga desde `firebase-applet-config.json` a través de `src/firebase.ts` y
debe apuntar al proyecto correcto.

```bash
npm install
npm run dev
npm run build
npm run analyze
```

### Scripts disponibles

- `npm run dev`: arranque del entorno de desarrollo.
- En VS Code, ejecuta la tarea `RapidBodegón: Vite dev server` desde el workspace raíz para iniciar Vite en el puerto 5173.
- `npm run build`: build de producción de la app.
- `npm run analyze`: genera `dist/stats.html` para revisar tamaño y chunks.
- `npm run cap:sync`: compila y sincroniza cambios con Capacitor.
- `npm --prefix functions run build`: compila Cloud Functions.
- `firebase emulators:exec --only auth,firestore,functions --project demo-rapidbodegon "<comando de validación>"`: ejecuta una validación contra emuladores locales sin acceder a producción.
- `firebase emulators:exec --only firestore,auth --project demo-cycle-volume "node --experimental-strip-types --test src/utils/cycle.test.mjs"`: prueba cierres por período con más de 1.000 movimientos sintéticos y reglas locales.

En VS Code, `.vscode/mcp.json` configura Playwright MCP para interactuar con la
aplicación en un navegador. La primera ejecución requiere que `npx` pueda
descargar el paquete; la validación visual no sustituye las pruebas de permisos
de Firestore.

El build de producción se genera en `dist/`. Vite separa en chunks Firebase,
el panel administrativo (incluidos sus gráficos) y XLSX. El parser XLSX se
solicita al elegir un archivo. El service worker mantiene la precarga de todos
los recursos de producción para conservar los flujos offline.

### Medición local de carga

Medición del build con `npm run analyze` el 5 de octubre de 2026, comparando la
referencia antes de optimizar con el mismo entorno después del cambio. Los
tamaños son los de Vite con gzip; el total inicial suma los scripts vinculados
por `index.html`, no incluye CSS ni representa una medición de red real.

| Scripts vinculados al inicio | Antes | Después |
|---|---:|---:|
| App (`index`) | 86.54 kB | 90.33 kB |
| Firebase (app, auth, Firestore y dependencias) | 172.67 kB | 172.67 kB |
| Recharts | 112.09 kB | diferido con el panel admin |
| **Total inicial aproximado** | **371.30 kB** | **263.00 kB** |

El grafo inicial del HTML ya no descarga Recharts: reducción aproximada de
108.30 kB (29 %) en JavaScript vinculado al inicio. Al entrar como admin, el
chunk del panel incluye Recharts. XLSX se descarga al solicitar una importación,
no al abrir el panel.

La PWA conserva la precarga offline de todos los chunks, también los diferidos;
por eso este cambio reduce los scripts vinculados al arranque de la página,
pero no el volumen total de una instalación/actualización inicial del service
worker. El informe `dist/stats.html` se excluye de esa precarga: es un artefacto
de análisis, no un recurso de la aplicación. Los logs anteriores de `npm run
analyze` incluían ese informe y no permiten comparar correctamente el tamaño de
la precarga entre builds; el build normal posterior registró 18 entradas
(1835.23 KiB), incluidos los chunks diferidos para uso offline.

No se midieron LCP, INP o CLS ni la respuesta visual con datos representativos:
no había navegador automatizado ni dispositivo disponible en el entorno. Estos
tamaños de build no deben presentarse como Web Vitals ni como validación de
producción.

## API financiera de Vercel

El endpoint `POST /api/payments` recibe un token ID de Firebase Authentication
en `Authorization: Bearer <token>` y una acción (`report`, `approve` o
`reject`). El servidor verifica el token (incluida la revocación), obtiene el
rol vigente desde `users/{uid}` y usa Firebase Admin SDK para aplicar la
operación. Los clientes solo pueden reportar pagos de su propia sesión; las
acciones de aprobación y rechazo exigen rol `ADMIN`.

Los reportes validan monto, referencia numérica de 4 a 12 dígitos, referencia
duplicada, saldo adeudado y saldo disponible descontando pagos pendientes.
La creación del pago y el incremento de `pendingPaymentCents` se realizan en
una transacción. Aprobar actualiza el estado, reduce el saldo del cliente,
reduce el contador pendiente e incrementa el acumulado global en una sola
transacción. Rechazar cambia el estado y libera el monto reservado del
contador pendiente, también de forma atómica. Los pagos rechazados pueden
volver a reportarse con la misma referencia.

**Configuración requerida en Vercel:** crear la variable de entorno
`FIREBASE_SERVICE_ACCOUNT_JSON` con el JSON completo de una cuenta de servicio
del mismo proyecto Firebase que utiliza la aplicación. La cuenta debe tener
permisos de Firebase Authentication para verificar tokens y permisos de
Firestore para leer/escribir los documentos utilizados por el endpoint. La
variable debe configurarse para Production, Preview y Development según los
entornos que se utilicen. Nunca guardar el JSON en Git, en variables `VITE_*`
ni en el navegador. Después de configurarla, generar un nuevo deployment.

El directorio `functions/` queda como código legado de la migración anterior,
pero ya no forma parte de `firebase.json` ni es necesario para el flujo web de
pagos. No ejecutar `firebase deploy --only functions`.

## Despliegue

- La web app está configurada para despliegue en Vercel desde la rama `main`.
- Un push inicia despliegue, pero se debe verificar el estado real antes de
  asumir que la versión está en producción.
- El dominio documentado sigue siendo `rapid-bodegon-alexyanez1993-5085.vercel.app`.
- La parte nativa Android/iOS queda lista para sincronizarse y compilarse, pero
  no implica publicación automática en stores.

## Documentación adicional

- `memory.md`: contexto técnico, stack y arquitectura del repositorio.
- `agent.md` es un punto de entrada que remite a las pautas canónicas de
  `.github/copilot-instructions.md`; `memory.md` contiene contexto técnico.
- `.github/agents/*.agent.md`: agente general (RapidBodegon) y especialistas
  opcionales para UX, auditoría, backend Firebase (RapidBodegon-Backend) y
  mantenimiento web/PWA/Capacitor (RapidBodegon-Platform). Los especialistas
  orientan tareas acotadas; sus alcances y verificaciones no implican que una
  migración o validación en producción ya se haya completado.
- `.agents/skills/modern-web-guidance/`: guías de plataforma web para apoyar
  tareas de interfaz, accesibilidad y rendimiento. Son orientación para los
  agentes, no dependencias de la aplicación; adapta sus recomendaciones a React,
  TypeScript y la compatibilidad web/PWA/Capacitor del proyecto.

## Tema visual

Login, ClientView y AdminView comparten la paleta de azul profundo con acentos
ámbar y verde. ClientView y AdminView aplican fondos y estados con variantes
legibles en tema claro, incluidos textos de saldo, pagos, inventario, alertas y
errores. AdminView adapta también los ejes, cuadrículas y tooltips de sus
gráficos.

Al agregar funciones a AdminView, mantenerlas dentro del scope `.admin-view` y
reutilizar tarjetas y controles compartidos. Usar el acento ámbar para acciones
principales; reservar verde para confirmar/aprobar y rojo para rechazar o
errores. Comprobar ambos temas, estados hover/focus/disabled y el contraste de
textos, formularios y gráficos. Las transiciones de botones respetan
`prefers-reduced-motion`.

ClientView y AdminView conservan interacciones suaves de foco, hover y pulsación;
se desactivan las transiciones y transformaciones cuando el dispositivo solicita
movimiento reducido.

El tema se aplica al iniciar la app a partir de `rb_theme` en `localStorage`,
antes de renderizar la interfaz para evitar un destello de tema incorrecto. La
misma preferencia la usan el selector de Login y el toggle de las vistas
autenticadas. Sin valor guardado o si el almacenamiento no está disponible, el
tema predeterminado es oscuro.

Entre el 2 de noviembre de 2026 y el 6 de enero de 2027, Login y ClientView
aplican una paleta navideña según la fecha local del dispositivo. El modo claro
u oscuro elegido por la persona se conserva; AdminView no participa en el cambio.
La apariencia habitual vuelve el 7 de enero, incluso si la app permanece abierta.
Durante esa temporada ambas vistas muestran emojis navideños decorativos; el
cliente añade un cascanueces, un árbol, luces y renos flotantes en los bordes, y
Login muestra un gorro navideño sobre el logo del bodegón. Los adornos resaltan
más en ambos temas; Login y el panel del cliente tienen más espacio en pantallas
pequeñas.
Los adornos no cubren ni interceptan controles y se quedan quietos si el
dispositivo solicita movimiento reducido.

## Política obligatoria de documentación

Cada cambio en el repositorio debe actualizar este README en la misma tarea,
tanto si lo realiza una persona como si lo realiza un agente. Esto incluye
cambios de funcionalidad, interfaz, reglas, datos, scripts, dependencias,
configuración y pautas de agentes. Documenta el comportamiento nuevo en la
sección correspondiente y registra también los cambios de mantenimiento o de
agentes que no alteren la aplicación, sin atribuirles efectos funcionales.

Antes de solicitar o dar autorización para crear un commit, revisa el diff
completo contra este README. Toda función nueva, cambio de flujo, validación,
operación o limitación debe estar descrita donde corresponda; si falta, actualiza
el README primero. La revisión de commit debe indicar explícitamente si la
documentación ya cubre el cambio o qué se añadió. No crear el commit sin cerrar
esa comprobación.

## Historial de actualizaciones recientes

- **2026-12-01:** se sustituyen dos temporizadores manuales de cancelación de
  solicitudes externas por `AbortSignal.timeout`, conservando los límites de
  cuatro y diez segundos para App Check y la consulta de tasa.
- **2026-11-17:** los reportes de pago de clientes no pueden superar el saldo
  adeudado disponible; se descuentan reportes pendientes al calcular el máximo
  y se vuelve a validar el saldo al registrar y aprobar para evitar pagos por
  encima de la deuda, incluso si el saldo cambió mientras el reporte esperaba.
- **2026-11-17:** App Check queda habilitable explícitamente por variable de
  entorno; un chequeo acotado de reCAPTCHA evita dejar Firestore esperando si el
  script no es alcanzable, y la CSP permite la solicitud necesaria. El estado
  predeterminado sigue desactivado y no se habilita `Enforced`.
- **2026-11-11:** se incorpora Modern Web Guidance como skill compartido para
  asistentes de código, con guías versionadas en `.agents/skills/` y
  `skills-lock.json`. Es una herramienta de desarrollo; no modifica el
  comportamiento de la aplicación ni añade dependencias npm.
- **2026-11-10:** se reorganizan las personalizaciones de agentes: las
  instrucciones generales se consolidan en `.github/copilot-instructions.md`,
  los agentes de backend y plataforma dejan de estar definidos como fases con
  requisitos de cierre obsoletos, y `agent.md` pasa a ser un punto de entrada.
  Se actualiza esta documentación; no cambia el comportamiento de la app.
- **2026-11-06:** se unifica el tratamiento visual de tarjetas, encabezados,
  botones y campos de ClientView y AdminView, con superficies acordes al tema,
  espaciado compacto de encabezados en móvil y controles de formulario legibles.
  Login ya no recorta su contenido vertical en pantallas bajas y se mejora el
  contraste del aviso de privacidad en tema claro; en móvil, el aviso ya no
  cubre el botón de acceso.
- **2026-11-06:** el panel administrativo filtra clientes por saldo actual y
  permite preparar varios productos antes de registrar un consumo atómico;
  también reorganiza las secciones en móvil. Los importes de consumo y el saldo
  usan el precio unitario redondeado a centavos. El campo de pago inicia en
  cero con dos decimales y aplica una máscara de centavos al escribir o pegar.
- **2026-11-06:** ante errores de carga de chunks, la app ofrece una recarga
  manual si no puede guardar el marcador de recuperación, evitando intentos
  automáticos repetidos.
- **2026-11-06:** se aumenta la presencia de los adornos y acentos verdes de
  Login y ClientView en los temas claro y oscuro, se amplía el espacio de Login
  y del contenido del cliente en móvil, y se añade un gorro navideño estacional
  al logo del bodegón.
- **2026-11-06:** se permite en Content Security Policy el script de Google
  Tag Manager usado por Analytics y las conexiones a DolarApi y endpoints de
  medición. El workflow de protección desactiva el escape octal de Git para
  reconocer correctamente la ruta acentuada de los scripts administrativos.
- **2026-11-06:** se elimina la caché runtime genérica de recursos estáticos para
  evitar que intercepte Analytics o sirva chunks antiguos; ante errores de
  importación diferida se intenta una recarga y se muestra una alternativa
  manual. Los fallos de carga de Analytics quedan explícitos en consola sin
  impedir el uso de la app.
- **2026-11-02:** los cierres de ciclo consultan las transacciones por intervalo
  directamente desde el servidor, en lugar de calcular los acumulados desde el
  historial administrativo limitado a 1.000 documentos; el documento de cierre
  se crea en una transacción solo si aún no existe. Se añade una prueba con
  emuladores para 1.505 movimientos, límites de período, permisos administrativos
  y preservación de cierres existentes.
- **2026-11-02:** la interfaz de reporte de pagos acepta referencias numéricas
  de 4 a 12 dígitos, alineada con las reglas de Firestore; la comprobación del
  pago recibido continúa siendo manual por parte del administrador.
- **2026-11-02:** se añade el script administrativo `recalc-balances.mjs` para
  comparar los saldos de clientes y acumulados globales con el historial, con
  simulacro predeterminado, exclusión opcional de clientes y respaldo previo a
  cualquier escritura. Se establece la política de no modificación de scripts
  administrativos por agentes sin autorización explícita, con CODEOWNERS y un
  check de CI para PRs.
- **2026-10-13:** se añade el agente de auditoría del repositorio
  (`repo-audit.agent.md`) para producir informes detallados del estado del
  proyecto, riesgos y ajustes necesarios. No cambia la funcionalidad de la app.
- **2026-10-06:** se agregó la actualización diaria de la tasa desde DolarApi
  (promedio oficial/paralelo cuando ambas fuentes están disponibles), el aviso
  de día de corte con saldo pendiente y los controles de formato y duplicados
  para referencias de pago; también se difirió la carga de vistas y del service
  worker. App Check quedó temporalmente desactivado porque reCAPTCHA bloqueaba
  Firestore en producción.
- **2026-10-06 a 2026-10-07:** se mejoró la presentación de inicio de sesión con
  animación temática y se ajustó el texto de sus mensajes. También se añadió el
  agente especializado UX Expert y se incorporó su alcance a la documentación
  de agentes.
- **2026-10-07:** se establece como requisito actualizar este README ante cada
  cambio del repositorio y comprobar la cobertura documental antes de autorizar
  un commit.
- **2026-10-07:** se añade selección de tema en Login, se comparte la preferencia
  `rb_theme` al entrar a ClientView y se alinean sus colores, controles y estados
  con la paleta del inicio de sesión, con overrides legibles en modo claro y
  respeto por `prefers-reduced-motion`.
- **2026-10-07:** se extiende la misma identidad visual a AdminView, incluidos
  gráficos, controles y estados de modo claro. Se documentan convenciones para
  que nuevas funciones administrativas mantengan la paleta y accesibilidad.
- **2026-10-07:** AdminView permite revisar consumos completados del cliente en
  el ciclo vigente y registrar egresos en USD. Los egresos se descuentan del
  recaudado neto del ciclo y del disponible global acumulado; se agregan el
  ledger financiero y su inicialización única con Admin SDK.
- **2026-10-08:** se integra Google Analytics 4 con consentimiento previo,
  opción para rechazar o retirar la autorización, vistas generales para la SPA
  y límites explícitos para no enviar identificadores ni datos financieros.
- **2026-10-09:** la tasa automática vuelve a comprobarse al cambiar el día
  venezolano mientras el panel administrativo permanece abierto; las fallas se
  reintentan cada cinco minutos y se mantiene el límite de una actualización
  diaria.
- **2026-10-09:** se amplían las instrucciones de Copilot con comandos
  comprobados, arquitectura activa de la app y límites entre el cliente
  Firestore y el scaffold no conectado de Cloud Functions; se configura
  Playwright MCP en VS Code para interacción de navegador.
- **2026-11-02:** Login y ClientView reciben una paleta navideña temporal,
  activa según la fecha local hasta el 6 de enero de 2027, respetando los temas
  claro y oscuro y sin modificar AdminView.
- **2026-11-02:** se añade un fondo decorativo compartido con motivos navideños
  en Login y ClientView; esta última incorpora cascanueces, árbol, luces y renos
  flotantes. Los adornos respetan movimiento reducido y no bloquean controles.
- **2026-11-06:** se cierra el diálogo de privacidad después de guardar
  correctamente la aceptación o el rechazo de analítica.
- **2026-12-02:** el reporte, aprobación y rechazo de pagos se trasladan desde
  Callable Cloud Functions a `POST /api/payments` en Vercel con Firebase Admin
  SDK. Se verifican tokens y roles en servidor; la creación, aprobación y
  rechazo de pagos mantienen validaciones de referencia, deuda y contador
  pendiente mediante transacciones atómicas. Se retira el SDK Functions del
  frontend y la configuración de despliegue/emulador de Functions de
  `firebase.json`. Se requiere configurar `FIREBASE_SERVICE_ACCOUNT_JSON` en
  Vercel antes de habilitar el flujo en producción.

## Licencia

Apache-2.0