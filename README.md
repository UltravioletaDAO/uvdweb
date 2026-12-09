# UltraVioleta DAO

Plataforma de aplicación y gestión para UltraVioleta DAO, la élite de Web3 en Latinoamérica.

## 🔒 Seguridad del artefacto publicado (Diciembre 2026)

### 🗺️ Sin source maps públicos
- Amplify publica `build/` entero. CRA genera los `.map` salvo que
  `GENERATE_SOURCEMAP` sea exactamente `false`, y el build de Amplify no la seteaba
  (el `GENERATE_SOURCEMAP=false` de `.env.example` no lo lee ningún build): cada deploy
  publicaba `/static/**/*.map` con el código fuente original.
- **Dónde se apaga**: al principio de `craco.config.js`. craco carga ese archivo antes
  de que react-scripts lea la variable, así que vale para Amplify, el CI y cualquier
  build local, en cualquier sistema operativo.
- **Para depurar un bundle de producción en local**: `GENERATE_SOURCEMAP=true npm run build`
  (en el entorno del shell; un `.env` se carga después y no alcanza).
- **Guarda**: `scripts/checkBuildArtifacts.js` falla si `build/` trae un `.map` o un bundle
  que enlaza uno (`sourceMappingURL`). Lo corren el build de Amplify (`amplify.yml`: si falla,
  no se despliega y queda la versión publicada) y el paso «Verificar build» del frontend-ci.
- **Test**: `src/infra/__tests__/sourceMaps.test.js` (el apagado en craco, que Amplify
  construye por craco, el chequeo del artefacto y que Amplify y el CI lo corran).

### 🛡️ CSP aplicada y Permissions-Policy (`customHttp.yml`)
- **`Content-Security-Policy` (aplicada)**: `script-src` sin `'unsafe-inline'`, más
  `worker-src`, `object-src 'none'`, `base-uri 'self'` y `frame-ancestors 'self'`. Es lo que
  frena un XSS por markup inyectado. Lleva `'unsafe-eval'` porque `@snapshot-labs/snapshot.js`
  compila sus validadores (ajv) con `new Function` al importarse: sin eso `/snapshot` no carga.
- **`Content-Security-Policy-Report-Only`**: la política completa (connect-src, frame-src,
  img-src...), lista para pasar a aplicada. Sigue en Report-Only porque los flujos de wallet
  (conexión, firma, WalletConnect) y la ejecución del swap no se pueden medir en headless.
- **`Permissions-Policy`**: apaga cámara, micrófono, geolocalización, pagos, USB, HID, serie y
  Bluetooth (nada del bundle los usa). No toca fullscreen, portapapeles, compartir, passkeys ni
  autoplay, que la app o sus iframes sí usan.
- **Sin script inline**: lo que había en `public/index.html` y `public/offline.html` vive en
  `public/js/` (`gtag-init.js`, `boot.js`, `offline.js`); el service worker precachea
  `offline.js`. `craco.config.js` fija `INLINE_RUNTIME_CHUNK=false` para que CRA nunca inline el
  runtime de webpack.
- **Para agregar un servicio externo**: sumar su origen a la directiva que corresponda en las
  dos políticas (si la aplicada la tiene) y correr `npm test`.
- **Guardas**: `src/infra/__tests__/securityHeaders.test.js` (sin script inline en
  `public/*.html`, mínimos de la CSP aplicada, que las dos políticas permitan los endpoints y
  los iframes de la app, la Permissions-Policy y el precache de offline) y
  `scripts/checkBuildArtifacts.js` (sin script inline en el HTML de `build/`).

### 📜 CAA: qué CA puede emitir certificados para el dominio (`infra/terraform/edge/dns.tf`)
- **Antes**: la zona `ultravioletadao.xyz` no tenía CAA: cualquier CA pública podía emitir para
  el dominio y para cada subdominio sin CAA propio.
- **Ahora**: `aws_route53_record.caa` en el apex (TTL 3600) autoriza solo a Amazon (`amazon.com`,
  `amazonaws.com`, `amazontrust.com`, `awstrust.com`, los nombres que documenta ACM), a Let's
  Encrypt (`letsencrypt.org`) y a Google Trust Services (`pki.goog`). Sin `issuewild`: `issue`
  gobierna también los comodines.
- **Por qué esa lista**: el CAA del apex vale para cada subdominio que no tenga uno propio (un
  CNAME usa el del destino si lo publica), también los de otras pilas. Se midió en Certificate
  Transparency qué CA emite los certificados de la zona: Amazon salvo `irc` (Let's Encrypt; su
  CNAME apunta a un destino sin CAA, así que hereda este), `vault` (Let's Encrypt) y `bingo`
  (Vercel, que alterna Let's Encrypt y GTS). Una CA en uso que falte no rompe nada al aplicar:
  rompe la próxima renovación de ese certificado. El comentario de `dns.tf` dice cómo volver a medir.
- **Tests**: `run "caa_nombra_a_cada_emisor_en_uso"` en `infra/terraform/edge/tests/borde.tftest.hcl`
  y `describe('borde: CAA del dominio')` en `src/infra/__tests__/edgeTerraform.test.js` (corre en el CI).

## 📜 Términos del Servicio — /terms (Septiembre 2026)

Página de términos mínimos de la casa, en los 4 idiomas del sitio. La publica
`src/pages/Terms.js` y la sirve la ruta `/terms`; hasta ahora esa URL caía en el
catch-all (`<Route path="*" element={<NotFound />} />`) y devolvía un 404 con un
enlace a la portada.

### 📌 Versión de los términos
- **Versión vigente**: `v1-2026-09`, vigente desde `2026-09-21`.
- **Fuente única**: las constantes `TERMS_VERSION` y `TERMS_EFFECTIVE_DATE` de
  `src/pages/Terms.js`. No se tipean en los diccionarios i18n: un test lo impide.
- **Legible por máquina, con JavaScript**: la versión sale en tres lugares del HTML —
  `<meta name="terms-version">`, `<meta name="terms-effective-date">` y el atributo
  `data-terms-version` del contenedor de la página.
- **Legible por máquina, sin JavaScript**: los tres de arriba los inyecta Helmet en
  el navegador, así que un `curl` a `/terms` recibe el shell de la SPA. Para eso está
  **`public/terms/version.json`**, estático: `{"version", "effective", "url"}`. Es lo
  que otro servicio de la casa (Emporium) puede leer directo para saber qué versión
  hay publicada.
- **Para publicar una versión nueva**: cambiar las dos constantes, el texto del
  bloque `terms` en `src/i18n/{es,en,pt,fr}.json` y `public/terms/version.json`. Un
  test compara ese archivo contra las constantes, así que no se puede subir uno y
  olvidar el otro. El resto (SEO, sitemap, pie) ya apunta solo.

### 🧱 Contenido y forma
- Secciones: quién opera, alcance (incluido Emporium), aceptación y terminación,
  servicio tal cual, limitación de responsabilidad, uso aceptable, ley aplicable
  (Wyoming, EE.UU.), reclamos y contacto, y cambios a los términos.
- El «no custodiamos fondos ni llaves» está redactado **con el sujeto en la casa**,
  no solo en Emporium: el sitio conecta billeteras en `/safestats`, `/wheel`,
  `/token`, `/snapshot`, `/facilitator` y el swap.
- La entidad, el domicilio y el correo de contacto **no se re-tipean**: se
  interpolan desde las claves `footer.*` que ya publica el pie del sitio y el
  JSON-LD de la portada.
- Layout, tipografía y componentes copiados de `src/pages/Delegations.js` (la
  página de texto que el sitio ya tenía). No se diseñó nada nuevo.

### 🔍 Descubrimiento
- Enlace en el pie, junto al aviso de copyright.
- `/terms` agregado a `scripts/generateSitemap.js`, a
  `scripts/generateAdvancedSitemap.js` y a `public/robots.txt`.
- Título, descripción y canonical propios vía el componente `SEO`.

### 🧪 Test
`src/pages/__tests__/terms.test.js` monta la página en español y en inglés y
verifica la versión, la entidad publicada, la mención a Emporium y que no quede
ninguna interpolación sin resolver. Además monta **la tabla de rutas real**
(`src/AppRoutes.js`) para comprobar que `/terms` gana y no cae en el 404, con un
control negativo sobre una ruta inventada, y compara `public/terms/version.json`
contra las constantes de la página.

La tabla de rutas se movió de `App.js` a `src/AppRoutes.js`: dentro de `App.js`
venía pegada a los providers (thirdweb, wallet, react-query), y un test del routing
tenía que arrastrar toda esa cadena para preguntar qué sirve una URL. `App.js`
sigue montando exactamente lo mismo.

## 📦 Productos y Servicios (Diciembre 2024)

### 🛍️ Nueva Página de Productos y Servicios
- **Ruta**: `/services` - Página dedicada para productos y servicios del DAO
- **Ultra Servicios**: División profesional de servicios Web3
  - **Comunidades**: Educación blockchain y tokenización adaptada a LATAM
  - **Representación de Marca**: Brand awareness y soporte online 24/7
  - **Validación Profesional**: Servicios en más de 55 blockchains
  - **Herramientas IA**: Karma-Hello (chat to earn) y Abracadabra (stream to market)
- **Productos**:
  - **Libro de @lualjarami**: Miembro del DAO con libro en Amazon
    - 60% de ganancias dedicadas al multisig del DAO
    - 50% descuento en UVD para versiones digital y física
    - Link directo a Amazon (ASIN: B0FMQPFTVL)
- **Traducciones**: Soporte completo en ES, EN, PT y FR

## 🎖️ Actualización Legal - DUNA LLC (Septiembre 2025)

### ✅ Registro Legal Completado
- **Estructura Legal**: UltraVioleta DAO es ahora una DAO LLC registrada en Wyoming, EE.UU.
- **Tipo de Entidad**: DUNA (Decentralized Unincorporated Nonprofit Association)
- **Fecha de Registro**: 26 de Septiembre de 2025
- **ID de Registro**: 2025-001777576
- **Tesorería Multisig**: 0x52110a2Cc8B6bBf846101265edAAe34E753f3389 (Avalanche C-Chain)

### 📄 Actualizaciones en la Plataforma
- **Nueva sección en About**: Información completa sobre el estatus legal DUNA con detalles del registro
- **Timeline actualizado**: Nuevo hito agregado para el registro DUNA en septiembre 2025
- **Métrica en Home**: Box de estatus legal agregado al dashboard principal
- **Traducciones**: Soporte completo en español e inglés para toda la información legal

## 🎯 SEO Optimización Completa (Enero 2025)

### 📈 Mejoras SEO Implementadas
- **React Helmet Async**: Meta tags dinámicos para cada página con títulos y descripciones optimizadas
- **Datos Estructurados (JSON-LD)**: Schema markup para Organization, Website, FAQs, Events, y Articles
- **Open Graph & Twitter Cards**: Meta tags completos para compartir en redes sociales
- **Sitemap XML**: Generación automática de sitemap con soporte multi-idioma
- **Robots.txt**: Control de rastreo de bots con directivas optimizadas
- **Lazy Loading de Imágenes**: Componente OptimizedImage con carga diferida para mejor rendimiento
- **URLs Canónicas**: Prevención de contenido duplicado con canonical URLs
- **Hreflang Tags**: Soporte completo para 4 idiomas (ES, EN, PT, FR)
- **Utilidades SEO**: Helper functions para generar metadata, schemas, y optimización de contenido

### 🌐 Características Multi-idioma
- Soporte completo para 4 idiomas con hreflang tags
- Meta descriptions traducidas para cada idioma
- URLs alternativas para cada versión de idioma en el sitemap

### 🚀 Scripts de Generación
- `npm run generate:sitemap`: Genera sitemap.xml automáticamente
- `npm run prebuild`: Ejecuta generación de sitemap antes del build

## 🚀 Características Actuales

### 📊 Dashboard y Métricas
- **Dashboard Principal**: Página de inicio con sección hero, resumen de métricas y información de la comunidad
- **Dashboard de Métricas** (`/metrics`): Panel analítico completo con métricas detalladas del DAO
- **DAO Storyteller**: Análisis del DAO impulsado por IA usando OpenAI GPT-3.5 con interpretación de métricas en tiempo real
  - **Text-to-Speech con ElevenLabs**: Narración de voz natural en múltiples idiomas (ES, EN, PT, FR)
  - **Fallback a TTS del navegador**: Síntesis de voz del navegador cuando ElevenLabs no está disponible
  - **Controles de reproducción**: Play, pausa, y reanudación de narración

### 🗳️ Gobernanza y Votación
- **Integración con Snapshot** (`/snapshot`):
  - Visualización de propuestas de gobernanza
  - Votación con integración de MetaMask
  - Poder de voto, quórum y estados de propuestas
  - Soporte para múltiples espacios de Snapshot
  - Ranking de principales votantes
  - Historial de votaciones
- **Sistema de Delegaciones** (`/delegations`): Funcionalidad de staking de validadores en Beam Network

### 💰 Tesorería y Finanzas
- **Gestión de Tesorería**: Integración con Safe multisig en Avalanche
- **Safe Stats** (`/safestats`):
  - Estadísticas y rankings de multifirmantes
  - Análisis del historial de transacciones
  - Filtrado por rango de fechas
  - Seguimiento de porcentaje de actividad
- **Gestión de Fondos**:
  - Seguimiento del balance de la bóveda comunitaria
  - Display del balance de tesorería en USD
  - Requisitos de umbral de multifirmantes

### 🪙 Características del Token
- **Página del Token** (`/token`):
  - Información y métricas del token UVD
  - Integración con gráfico de Dexscreener
  - Funcionalidad de swap de tokens
  - Capacidades de wrapping/unwrapping de tokens
- **Widget de Swap**: Integración DEX usando Arena Router
- **Métricas del Token**:
  - Seguimiento de precio (USD/AVAX)
  - Conteo de holders e historial de transacciones
  - Información del pool de liquidez
  - Gráficos de evolución del precio

### 👥 Comunidad y Membresía
- **Sistema de Aplicación** (`/aplicar`):
  - Formulario de aplicación multi-paso para membresía del DAO
  - Recolección de información personal, redes sociales y experiencia
  - Validación y envío de formularios
- **Estado de Aplicación** (`/status`): Verificación del estado de aplicación
- **Gestión de Miembros**:
  - Sistema de purga (`/purge`) para usuarios inactivos
  - Estadísticas y seguimiento de actividad de miembros
- **Redes Sociales** (`/links`): Enlaces comunitarios y redes sociales

### 📚 Educación y Contenido
- **Cursos** (`/courses`): Contenido educativo y cursos
- **Sistema de Blog** (`/blog`):
  - Listado de publicaciones
  - Páginas individuales de blog (`/blog/:slug`)
- **Sistema de Eventos** (`/events`): 
  - Display de próximos eventos comunitarios
  - Página dedicada para Ultra Evento 2025 con horario detallado
  - Información de fecha, hora y ubicación del evento
  - Agenda completa con actividades categorizadas por tipo

### 🎮 Características Interactivas
- **Rueda UVD** (`/wheel`):
  - Rueda de premios/decisiones con segmentos personalizables
  - Sistema de gestión de participantes
  - Resultados basados en probabilidad
  - Funcionalidad de exportación de resultados (CSV en el formato de la app CSV Airdrop de Safe)
  - Multiplicador del día (x5, x10) que aplica a la vez al CSV, al airdrop directo y a la propuesta al Safe
  - Botón "Proponer en el Safe": con una wallet firmante conectada, deja el airdrop en la cola de la multifirma de la DAO (un `transfer` por ganador, firmado con Safe Protocol Kit y enviado al Transaction Service sin API key); los demás firmantes confirman en Safe
  - Integración con Twitch para recompensas
  - Verificación opcional de billeteras contra base de datos (configurable con `REACT_APP_WHEEL_VERIFY_WALLET`)

### 🔗 Integraciones
- **Integración con Twitch**:
  - Autenticación OAuth
  - Gestión de recompensas
  - Manejo de callbacks (`/twitch-callback`)
- **Integraciones Web3**:
  - Conexión de wallet MetaMask
  - Integración con Thirdweb
  - Soporte para múltiples wallets (MetaMask, Rabby, Core)
- **Integración con Snapshot.js**: Integración oficial de Snapshot Labs
- **Integración con Safe**: Gnosis Safe para gestión de tesorería

### 🌐 Características Técnicas
- **Soporte Multi-idioma**: Internacionalización completa (i18n) con traducciones en inglés y español
- **Modo Oscuro**: Cambio de tema de interfaz de usuario
- **Diseño Responsivo**: Layout mobile-first responsivo
- **Animaciones con Framer Motion**: Transiciones e interacciones fluidas
- **Sistema de Notificaciones**: Sistema de feedback con toast notifications
- **Manejo de Errores**: Gestión elegante de errores y fallbacks
- **Caché de Datos**: Múltiples capas de caché para respuestas de API
- **Optimización de Performance**: Lazy loading y code splitting

### 🔧 Servicios y APIs
- **Servicio de Métricas de Token**: Obtención de datos de token en tiempo real
- **Servicio de Evolución de Precio**: Seguimiento histórico de precios
- **Servicio de Snapshot**: Gestión de datos de gobernanza
- **Servicio de Safe**: Gestión de transacciones y propietarios multisig
- **Servicio de Eventos**: Gestión de eventos comunitarios
- **Servicio de Cursos**: Gestión de contenido educativo

### 🔄 Funcionalidades en Desarrollo (TODO)
- Mostrar últimas propuestas en carrusel en la sección de métricas
- Scroll automático para top votantes
- Ocultar multisigs con balance menor a 1 USD

## 🛠️ Tecnologías

- **Frontend**
  - React
  - TailwindCSS
  - Framer Motion
  - React Router
  - Heroicons

- **Backend**
  - Node.js
  - Express
  - MongoDB
  - Mongoose

## 📦 Instalación

1. Clona el repositorio:

```bash
git clone https://github.com/tu-usuario/ultravioleta-dao.git
cd ultravioleta-dao
```

2. Instala las dependencias del frontend:

```bash
npm install
```

3. Instala las dependencias del backend:
```bash
cd server
npm install
```

4. Crea los archivos de variables de entorno:
   - Copia `.env.example` a `.env` en la raíz
   - Copia `server/.env.example` a `server/.env`
   - Actualiza las variables con tus valores

5. Inicia el servidor de desarrollo:
```bash

# Terminal 1: Frontend
npm start

# Terminal 2: Backend
cd server
npm start
```

## 🧪 Testing y Performance

### Performance Testing con Lighthouse

Para analizar el rendimiento, accesibilidad, mejores prácticas y SEO de la aplicación:

```bash
# Instalar Lighthouse globalmente (si no está instalado)
npm install -g lighthouse

# Ejecutar Lighthouse en el servidor de desarrollo
npx lighthouse http://localhost:3000 --view

# Ejecutar en producción
npx lighthouse https://ultravioletadao.xyz --view

# Generar reporte específico (performance, accessibility, best-practices, seo)
npx lighthouse http://localhost:3000 --only-categories=performance --view

# Generar reporte en formato JSON
npx lighthouse http://localhost:3000 --output=json --output-path=./lighthouse-report.json

# Ejecutar múltiples auditorías y promediar resultados
npx lighthouse http://localhost:3000 --output=html --output-path=./report.html --chrome-flags="--headless"
```

### Lighthouse CI (Integración Continua)

Para automatizar las pruebas de performance en CI/CD:

```bash
# Instalar Lighthouse CI
npm install -g @lhci/cli

# Ejecutar auditoría de CI
lhci autorun --collect.url=http://localhost:3000
```

### Métricas Clave de Performance

El proyecto está optimizado para alcanzar las siguientes métricas:
- **FCP (First Contentful Paint)**: < 1.8s
- **LCP (Largest Contentful Paint)**: < 2.5s
- **TBT (Total Blocking Time)**: < 200ms
- **CLS (Cumulative Layout Shift)**: < 0.1
- **SI (Speed Index)**: < 3.4s

### Optimizaciones Implementadas

- Lazy loading de imágenes con componente `OptimizedImage`
- Code splitting con React.lazy y Suspense
- Compresión de assets estáticos
- Minificación de CSS y JavaScript
- Caché de respuestas de API con React Query
- Optimización de fuentes web
- Reducción de JavaScript no utilizado

## 🔧 Variables de Entorno

### Frontend (.env)
```env
# API Backend URL
REACT_APP_API_URL=http://localhost:5000

# Snapshot.org Space ID
REACT_APP_SNAPSHOT_SPACE_ID=ultravioletadao.eth

# CoinGecko API Key (requerido para datos de precio del token)
# Obtén tu API key gratis en: https://www.coingecko.com/en/developers/dashboard
REACT_APP_COINGECKO_API_KEY=tu_coingecko_api_key_aqui

# OpenAI API Key (requerido para la funcionalidad DAO Storyteller)
# Sin esta key, el storyteller mostrará contenido estático de fallback
# Obtén tu API key en: https://platform.openai.com/api-keys
REACT_APP_OPENAI_API_KEY=tu_openai_api_key_aqui

# Thirdweb Client ID (requerido para conexiones de wallet Web3)
# Obtén tu client ID en: https://thirdweb.com/dashboard

# Verificación de billeteras en la ruleta (opcional)
# Cuando está en true, valida las billeteras contra la base de datos
# Cuando está en false, acepta cualquier billetera válida sin verificación
REACT_APP_WHEEL_VERIFY_WALLET=true
REACT_APP_THIRDWEB_CLIENT_ID=tu_thirdweb_client_id_aqui
```

⚠️ **Nota importante sobre DAO Storyteller**: 
- Si no configuras `REACT_APP_OPENAI_API_KEY`, el componente funcionará pero mostrará análisis estático predefinido
- El mensaje "Análisis generado por IA basado en métricas en tiempo real" NO aparecerá cuando se use el fallback
- **IMPORTANTE**: Por seguridad y para evitar problemas de CORS, la API key de OpenAI NO debe usarse directamente desde el frontend en producción
- En producción (AWS Amplify), se recomienda implementar un endpoint en el backend API que maneje las llamadas a OpenAI
- El código intenta primero usar el endpoint del backend (`/storyteller/analyze`) antes de intentar la llamada directa

### Backend (server/.env)
```env
MONGO_URI=mongodb+srv://[usuario]:[password]@[cluster].mongodb.net/[database]
CLIENT_URL=http://localhost:3000
PORT=5000
```

## 📝 Licencia

Este proyecto es privado y de uso exclusivo para UltraVioleta DAO.

## 👥 Contribuciones

Para contribuir al proyecto:

1. Crea un fork del repositorio
2. Crea una rama para tu feature (`git checkout -b feature/AmazingFeature`)
3. Haz commit de tus cambios (`git commit -m 'Add some AmazingFeature'`)
4. Push a la rama (`git push origin feature/AmazingFeature`)
5. Abre un Pull Request

## 🌐 Enlaces

- [X](https://x.com/UltravioletaDAO)

## 📝 Cambios Recientes

### Superficies para agentes: agent-ready (2026-10-02)
- **Antes**: agent-ready (la herramienta de c0der) medía 65 % en ultravioletadao.xyz: faltaban
  `/openapi.json` y `/skill.md`, la MCP server card escondía su endpoint (array con `url`) y el
  índice de agent-skills declaraba un `$schema` en un host que no resuelve.
- **Ahora**: `public/openapi.json` describe `api.ultravioletadao.xyz` contra el código del backend
  (copia idéntica en `/.well-known/openapi/uvdao-api.json`), `public/skill.md` es el manual para
  agentes (flujos, operaciones por `operationId`, errores), la card publica `transport.endpoint` y el
  `$schema` muerto se fue. A2A y x402 no se publican: no hay servidor A2A y el dominio no cobra.
- **Tests**: `src/agent/__tests__/agentReadySurfaces.test.js` ata cada ruta a su content-type, a que
  la regla SPA de Amplify no la reescriba a `index.html` y a que el borde no la cambie por Markdown.
  Detalle, pasos de deploy y exclusiones en `docs/AGENT_READY.md`.

### La memoria de los streams se reindexa sola (2026-09-23)
- **Antes**: el índice de búsqueda de `/stream-summaries` (y de la tool WebMCP `search_stream_memory`)
  se reconstruía a mano; el 23-sep llevaba 26 streams de atraso (último refresh: 26-ago, 402 streams).
- **Ahora**: `scripts/refresh_stream_search.py` corre cada hora como tarea programada en la máquina
  del streamer (`scripts/install_stream_search_task.ps1`). Si AbraKadabra dejó una transcripción nueva,
  reconstruye el índice completo (16 s para 428 streams), lo sube a S3 y reinicia la Lambda. Una vez
  al día lo republica igual, para que `built_at` sirva de latido.
- **Guardas**: no publica si el índice nuevo pierde más de 2 streams contra el máximo publicado o más
  del 10 % de los segmentos, ni si el db no pasa `integrity_check` y la misma consulta de la Lambda.
  Publica con un perfil AWS de privilegio mínimo (`--profile` / `-AwsProfile`).
- **Señal de frescura**: `GET /stats` suma `last_stream_date`, `failed` y `refresh` (`auto`/`manual`) a
  `built_at`/`streams`/`segments`, sin tocar la Lambda. Más de 3 días sin moverse `built_at` = rojo.
- **Tests**: `python3 -m unittest discover -s tests/stream-search -v`. Detalle en `docs/STREAM_SEARCH.md`.

### Text-to-Speech con ElevenLabs - Optimización y Cache (2025-08-10)
- **Agregado**: Sistema de caché inteligente para audio TTS
  - Cache en IndexedDB del navegador para almacenar audio generado
  - Expiración automática del cache después de 1 hora
  - Reutilización de audio para el mismo texto e idioma
  - Reducción significativa de costos de API (evita llamadas repetidas)
  - Cache persistente entre sesiones del navegador
  - Nota: Para desactivar TTS completamente, configura `REACT_APP_TTS_ENABLED=false`
- **Mejorado**: Compatibilidad móvil para TTS
  - Detección automática de dispositivos móviles
  - Manejo robusto de errores de IndexedDB en navegadores móviles
  - Timeouts configurados para evitar bloqueos en conexiones lentas
  - Fallback graceful cuando IndexedDB no está disponible (modo incógnito, etc.)
  - Timeouts de 15 segundos para llamadas API y 2 segundos para cache
- **Mejorado**: Sistema de Text-to-Speech con ElevenLabs API
  - Corregida validación incorrecta de API keys que comenzaban con "sk_"
  - Agregado indicador de carga con spinner mientras se genera el audio
  - Removidos logs de consola que exponían información sensible de APIs
  - Actualizado mensaje de carga en todos los idiomas (ES, EN, FR, PT)
  - El sistema ahora acepta correctamente las API keys de ElevenLabs sin restricciones

### Sección de Contribuidores (Contributors)
- **Eliminada**: Página de purga de usuarios inactivos (`/purge`)
- **Agregada**: Nueva página de Contribuidores (`/contributors`) que muestra:
  - Lista completa de los 122 miembros actuales del DAO
  - Búsqueda en tiempo real de miembros
  - Estadísticas de miembros totales, activos y nuevos
  - Filtros para ver todos, activos o nuevos miembros
  - Integración con API para obtener aplicaciones aprobadas pendientes
- **Actualizada**: Navegación reemplazando "Purge" con "Contributors"
- **Mejorado**: Dashboard de métricas ahora incluye sección de contribuidores
- **Traducciones**: Agregadas traducciones completas en español e inglés
- **Nueva Sección de Eventos**: Agregada página `/events` con el horario completo del Ultra Evento 2025 en Medellín
  - Horario detallado desde 1:00 PM hasta 9:00 PM del 23 de agosto
  - Categorización visual de actividades con iconos y colores distintivos
  - Información de ponentes, rifas, activaciones y networking
  - Diseño responsivo con animaciones usando Framer Motion
  - Traducciones completas en español e inglés para toda la sección
