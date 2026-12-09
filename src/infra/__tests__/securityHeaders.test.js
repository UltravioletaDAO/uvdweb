/**
 * @jest-environment node
 */
// Cabeceras de seguridad de ultravioletadao.xyz (customHttp.yml, patrón '/**'): la
// Content-Security-Policy aplicada, la Report-Only con la política completa y la
// Permissions-Policy. Este test se pone rojo si:
//   - vuelve un <script> inline, un on*="" o un javascript: a public/*.html (la CSP aplicada no
//     tiene 'unsafe-inline' ni hashes: el navegador lo bloquearía), o un <script src> de
//     public/index.html apunta a un archivo que no existe (Amplify devolvería el index.html como
//     text/html y nosniff lo bloquearía);
//   - la CSP aplicada pierde lo mínimo (script-src sin 'unsafe-inline', object-src 'none',
//     base-uri 'self', frame-ancestors 'self') o deja de permitir el gtag.js que carga
//     public/js/gtag-init.js;
//   - la Report-Only diverge de la aplicada en una directiva que comparten (sería otra política);
//   - alguna de las dos deja de permitir un endpoint que la app llama (las cotizaciones del swap,
//     Safe, Snapshot, el grafo, el MCP de KarmaKadabra) o un sitio que enmarca (observatorio de
//     KarmaKadabra, meshrelay.xyz). La Report-Only anterior no tenía a Kyber ni a ParaSwap: al
//     aplicarla, el swap se rompía entero;
//   - la Permissions-Policy deja de apagar camera/microphone/geolocation o apaga algo que la app
//     usa (fullscreen de los embeds, portapapeles, compartir, passkeys, autoplay del player);
//   - el service worker deja de precachear el script de offline.html (sin él, la página offline
//     queda sin botón de reintentar justo cuando no hay red).
const fs = require('fs');
const path = require('path');
const { findInlineScripts } = require('../../../scripts/checkBuildArtifacts');

const ROOT = path.join(__dirname, '..', '..', '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n');
const SELF = 'https://ultravioletadao.xyz';

// Cabeceras de un patrón de customHttp.yml: { 'nombre-en-minúsculas': valor }.
function headersOf(pattern) {
  const lines = read('customHttp.yml').split('\n');
  const start = lines.findIndex((line) => line.trim() === `- pattern: '${pattern}'`);
  if (start === -1) throw new Error(`customHttp.yml no tiene el patrón ${pattern}`);
  const next = lines.findIndex((line, i) => i > start && line.trim().startsWith('- pattern:'));
  const block = lines.slice(start + 1, next === -1 ? undefined : next);
  const headers = {};
  block.forEach((line, i) => {
    const key = line.match(/^\s*- key:\s*'([^']*)'\s*$/);
    if (!key) return;
    const value = block[i + 1].match(/^\s*value:\s*(?:'([^']*)'|"([^"]*)")\s*$/);
    if (!value) throw new Error(`la cabecera ${key[1]} no tiene un value de una línea`);
    headers[key[1].toLowerCase()] = value[1] !== undefined ? value[1] : value[2];
  });
  return headers;
}

// Política CSP como { directiva: [fuentes] } (directivas en minúsculas; una repetida no cuenta,
// como en el navegador).
function parseCsp(value) {
  const policy = {};
  for (const part of value.split(';')) {
    const [name, ...sources] = part.trim().split(/\s+/);
    if (name && !(name.toLowerCase() in policy)) policy[name.toLowerCase()] = sources;
  }
  return policy;
}

const FALLBACK = {
  'script-src-elem': ['script-src-elem', 'script-src', 'default-src'],
  'connect-src': ['connect-src', 'default-src'],
  'frame-src': ['frame-src', 'child-src', 'default-src'],
  'worker-src': ['worker-src', 'child-src', 'script-src', 'default-src'],
};

// ¿La fuente CSP `source` permite `url`? Subconjunto de CSP3 que usa este sitio: 'self',
// esquemas (https:), hosts con *. y rutas (prefijo si terminan en /). https y http también
// valen para wss y ws (CSP3 §6.7.2.9).
function sourceAllows(source, url) {
  const u = new URL(url);
  const scheme = u.protocol.slice(0, -1);
  if (source === "'self'") return u.origin === SELF;
  if (/^[a-z][a-z0-9+.-]*:$/i.test(source)) {
    const s = source.slice(0, -1).toLowerCase();
    return s === scheme || (s === 'https' && scheme === 'wss') || (s === 'http' && ['https', 'ws', 'wss'].includes(scheme));
  }
  const m = source.match(/^(?:([a-z][a-z0-9+.-]*):\/\/)?(\*\.)?([^/:*]+|\*)(?::(\d+|\*))?(\/.*)?$/i);
  if (!m) return false;
  const [, srcScheme, wildcard, host, port, srcPath] = m;
  if (srcScheme) {
    const s = srcScheme.toLowerCase();
    const ok = s === scheme || (s === 'https' && scheme === 'wss') || (s === 'http' && ['https', 'ws', 'wss'].includes(scheme));
    if (!ok) return false;
  } else if (!['https', 'wss'].includes(scheme)) return false;
  const hostname = u.hostname.toLowerCase();
  if (host !== '*') {
    if (wildcard ? !hostname.endsWith(`.${host.toLowerCase()}`) : hostname !== host.toLowerCase()) return false;
  }
  if (port && port !== '*' && u.port !== port) return false;
  if (srcPath) {
    return srcPath.endsWith('/') ? u.pathname.startsWith(srcPath) : u.pathname === srcPath;
  }
  return true;
}

// ¿La política permite cargar `url` como `kind` (script-src-elem, connect-src, frame-src...)?
// Sin directiva aplicable, la CSP no restringe ese tipo de carga.
function policyAllows(policy, kind, url) {
  const directive = FALLBACK[kind].find((name) => name in policy);
  if (!directive) return true;
  return policy[directive].some((source) => sourceAllows(source, url));
}

// Valor de `const NOMBRE = '<url>'` en un archivo del repo.
function constant(rel, name) {
  const m = read(rel).match(new RegExp(`const ${name}\\s*=\\s*['"\`]([^'"\`$]+)['"\`]`));
  if (!m) throw new Error(`${rel} ya no define ${name}: actualizá la lista de este test`);
  return m[1];
}

const headers = headersOf('/**');
const enforced = parseCsp(headers['content-security-policy'] || '');
const reportOnly = parseCsp(headers['content-security-policy-report-only'] || '');

describe('public/*.html no trae script inline (la CSP aplicada no tiene unsafe-inline)', () => {
  const htmlFiles = fs.readdirSync(path.join(ROOT, 'public')).filter((f) => f.endsWith('.html'));

  it('hay HTML que revisar', () => {
    expect(htmlFiles).toEqual(expect.arrayContaining(['index.html', 'offline.html']));
  });

  it.each(htmlFiles)('public/%s', (file) => {
    expect(findInlineScripts(read(`public/${file}`))).toEqual([]);
  });

  it('cada <script src> de public/index.html existe en public/', () => {
    const srcs = [...read('public/index.html').matchAll(/<script\b[^>]*\ssrc="%PUBLIC_URL%(\/[^"]+)"/g)].map((m) => m[1]);
    expect(srcs).toEqual(expect.arrayContaining(['/js/gtag-init.js', '/js/boot.js']));
    srcs.forEach((src) => expect(fs.existsSync(path.join(ROOT, 'public', ...src.split('/').filter(Boolean)))).toBe(true));
  });
});

describe('craco.config.js no deja que CRA inline el runtime de webpack en index.html', () => {
  const original = process.env.INLINE_RUNTIME_CHUNK;
  afterEach(() => {
    if (original === undefined) delete process.env.INLINE_RUNTIME_CHUNK;
    else process.env.INLINE_RUNTIME_CHUNK = original;
  });

  it.each([undefined, '', 'true'])('con INLINE_RUNTIME_CHUNK=%p queda en false', (valor) => {
    if (valor === undefined) delete process.env.INLINE_RUNTIME_CHUNK;
    else process.env.INLINE_RUNTIME_CHUNK = valor;
    jest.isolateModules(() => {
      require('../../../craco.config.js');
    });
    expect(process.env.INLINE_RUNTIME_CHUNK).toBe('false');
  });
});

describe('findInlineScripts distingue lo que la CSP bloquea', () => {
  it.each([
    ['<script>alert(1)</script>', 1],
    ['<SCRIPT type="text/javascript">x()</SCRIPT>', 1],
    ['<script type="module">import "x"</script>', 1],
    ["<script type='importmap'>{}</script>", 1],
    ['<button onclick="go()">x</button>', 1],
    ['<img src=x onerror=alert(1)>', 1],
    ['<a href="javascript:void(0)">x</a>', 1],
    ['<a href=" JavaScript:alert(1)">x</a>', 1],
    ['<a href="&#106;avascript:alert(1)">x</a>', 1],
    ['<a href="&#x6A;ava&Tab;script&colon;alert(1)">x</a>', 1],
    ['<a href="java\tscript:alert(1)">x</a>', 1],
    ['<form action="javascript:alert(1)"></form>', 1],
    ['<script type="speculationrules">{"prerender":[]}</script>', 1],
  ])('bloquea %s', (html, count) => {
    expect(findInlineScripts(html)).toHaveLength(count);
  });

  it.each([
    '<script src="/js/boot.js"></script>',
    '<script defer="defer" src="/static/js/main.1.js"></script>',
    '<script type="application/ld+json">{"@context":"https://schema.org"}</script>',
    '<!-- <script>viejo()</script> <a onclick="x"> -->',
    '<p>el atributo onclick="" queda fuera de una etiqueta</p>',
    '<a href="https://ultravioletadao.xyz/javascript:">x</a>',
    '<meta name="description" content="hover it: onmouseover=nothing happens">',
    '<script type="application/ld+json">{"text":"<b onclick=x>no es markup</b>"}</script>',
    '<style>.a::after{content:"<i onclick=x>"}</style>',
    '<a href="&#99999999;">referencia fuera de rango: U+FFFD, no un error</a>',
    '<a href="&#xD800;javascript:x">surrogate: U+FFFD delante, no es javascript:</a>',
  ])('deja pasar %s', (html) => {
    expect(findInlineScripts(html)).toEqual([]);
  });
});

describe('Content-Security-Policy aplicada', () => {
  it('existe', () => {
    expect(headers['content-security-policy']).toBeTruthy();
  });

  it("script-src sin 'unsafe-inline' (ni comodines de esquema)", () => {
    expect(enforced['script-src']).toEqual(expect.arrayContaining(["'self'"]));
    expect(enforced['script-src']).not.toContain("'unsafe-inline'");
    ['https:', 'http:', '*', 'data:', 'blob:'].forEach((source) => expect(enforced['script-src']).not.toContain(source));
  });

  // @snapshot-labs/snapshot.js compila sus validadores (ajv + ajv-errors) con new Function al
  // importarse: sin 'unsafe-eval', /snapshot no carga (medido). Sacarlo como "endurecimiento"
  // exige antes sacar esa dependencia.
  it("mientras snapshot.js sea dependencia, script-src lleva 'unsafe-eval'", () => {
    const { dependencies } = JSON.parse(read('package.json'));
    if (dependencies['@snapshot-labs/snapshot.js']) {
      expect(enforced['script-src']).toContain("'unsafe-eval'");
    }
  });

  it("object-src 'none', base-uri 'self' y frame-ancestors 'self'", () => {
    expect(enforced['object-src']).toEqual(["'none'"]);
    expect(enforced['base-uri']).toEqual(["'self'"]);
    expect(enforced['frame-ancestors']).toEqual(["'self'"]);
  });

  it('permite el gtag.js que carga public/js/gtag-init.js y los scripts propios', () => {
    const gtag = read('public/js/gtag-init.js').match(/script\.src\s*=\s*'([^']+)'/)[1];
    expect(policyAllows(enforced, 'script-src-elem', gtag)).toBe(true);
    expect(policyAllows(enforced, 'script-src-elem', `${SELF}/js/boot.js`)).toBe(true);
    expect(policyAllows(enforced, 'script-src-elem', `${SELF}/static/js/main.1.js`)).toBe(true);
    expect(policyAllows(enforced, 'script-src-elem', 'https://evil.example/x.js')).toBe(false);
  });
});

describe('Content-Security-Policy-Report-Only (la política completa)', () => {
  it('existe y comparte cada directiva de la aplicada con el mismo valor', () => {
    expect(headers['content-security-policy-report-only']).toBeTruthy();
    Object.entries(enforced).forEach(([name, sources]) => {
      expect([name, reportOnly[name]]).toEqual([name, sources]);
    });
  });

  it("restringe todo lo demás desde default-src 'self'", () => {
    expect(reportOnly['default-src']).toEqual(["'self'"]);
  });
});

describe('las dos políticas permiten lo que la app usa', () => {
  const policies = [
    ['aplicada', enforced],
    ['report-only', reportOnly],
  ];

  // Endpoints que la app llama con fetch (constantes del código; si una cambia de nombre o de
  // archivo, este test lo dice y hay que actualizar la lista).
  const CONNECT = [
    ['src/services/swap/kyber.js', 'BASE_URL'],
    ['src/services/swap/paraswap.js', 'BASE_URL'],
    ['src/services/swap/prices.js', 'BASE_URL'],
    ['src/services/swap/tokens.js', 'DEFAULT_RPC_URL'],
    ['src/services/safe/safeService.js', 'SAFE_TX_SERVICE_BASE'],
    ['src/services/metrics/funds/safeService.js', 'SAFE_API_BASE'],
    ['src/services/metrics/snapshot/SnapshotService.js', 'SNAPSHOT_API_URL'],
    ['src/services/ecosystem/graph.js', 'GRAPH_LIVE_URL'],
    ['src/agent/ecosystemTools.js', 'KK_MCP_URL'],
  ].map(([rel, name]) => [`${rel} ${name}`, constant(rel, name)]);

  // Sitios que la app enmarca: el observatorio de KarmaKadabra y las ventanas 'site' del escritorio
  // de /ecosystem (meshrelay.xyz).
  const sites = [...read('src/components/ecosystem/desktops.js').matchAll(/kind:\s*'site',\s*params:\s*\{\s*url:\s*'([^']+)'/g)].map((m) => m[1]);
  const FRAMES = [
    ['OBSERVATORY_URL', constant('src/components/ecosystem/windows/products/ObservatoryWindow.jsx', 'OBSERVATORY_URL')],
    ['OBSERVATORY_CLASSIC_URL', constant('src/components/ecosystem/windows/products/ObservatoryWindow.jsx', 'OBSERVATORY_CLASSIC_URL')],
    ...sites.map((url) => [`desktops.js site ${url}`, url]),
  ];

  it('el escritorio de /ecosystem enmarca meshrelay.xyz', () => {
    expect(sites).toContain('https://meshrelay.xyz');
  });

  describe.each(policies)('%s', (_, policy) => {
    it.each(CONNECT)('connect-src permite %s (%s)', (_label, url) => {
      expect(policyAllows(policy, 'connect-src', url)).toBe(true);
    });

    it.each(FRAMES)('frame-src permite %s (%s)', (_label, url) => {
      expect(policyAllows(policy, 'frame-src', url)).toBe(true);
    });

    it('worker-src permite el service worker y los workers blob:', () => {
      expect(policyAllows(policy, 'worker-src', `${SELF}/service-worker.js`)).toBe(true);
      expect(policyAllows(policy, 'worker-src', 'blob:https://ultravioletadao.xyz/1')).toBe(true);
    });
  });

  it('el matcher no es un sí a todo', () => {
    expect(policyAllows(reportOnly, 'connect-src', 'https://evil.example/collect')).toBe(false);
    expect(policyAllows(reportOnly, 'frame-src', 'https://evil.example/')).toBe(false);
    expect(policyAllows({ 'connect-src': ['https://*.thirdweb.com'] }, 'connect-src', 'https://thirdweb.com/')).toBe(false);
    expect(policyAllows({ 'connect-src': ['https://*.thirdweb.com'] }, 'connect-src', 'https://43114.rpc.thirdweb.com/')).toBe(true);
    expect(policyAllows({ 'connect-src': ['https://a.example/api/'] }, 'connect-src', 'https://a.example/other')).toBe(false);
    expect(policyAllows({ 'connect-src': ['https://bridge.example'] }, 'connect-src', 'wss://bridge.example/ws')).toBe(true);
  });
});

describe('Permissions-Policy', () => {
  const features = Object.fromEntries(
    (headers['permissions-policy'] || '').split(',').map((part) => {
      const [name, ...rest] = part.trim().split('=');
      return [name.trim(), rest.join('=').trim()];
    }),
  );

  it.each(['camera', 'microphone', 'geolocation'])('apaga %s', (feature) => {
    expect(features[feature]).toBe('()');
  });

  // Lo que la app usa: requestFullscreen (EmbedFacade) y allowFullScreen de los iframes,
  // navigator.clipboard.writeText, navigator.share, passkeys de thirdweb y el autoplay del player.
  it.each(['fullscreen', 'clipboard-write', 'web-share', 'publickey-credentials-get', 'publickey-credentials-create', 'autoplay'])(
    'no toca %s',
    (feature) => {
      expect(features).not.toHaveProperty(feature);
    },
  );

  it('cada entrada es feature=(allowlist)', () => {
    Object.entries(features).forEach(([name, value]) => {
      expect(name).toMatch(/^[a-z][a-z-]*$/);
      expect(value).toMatch(/^\(.*\)$/);
    });
  });
});

describe('offline.html funciona sin red y sin script inline', () => {
  it('el service worker precachea offline.html y cada script que carga', () => {
    const sw = read('public/service-worker.js');
    const list = sw.match(/const STATIC_ASSETS = \[([\s\S]*?)\];/)[1].replace(/\/\/.*$/gm, '');
    const precached = [...list.matchAll(/'([^']+)'/g)].map((m) => m[1]);
    const scripts = [...read('public/offline.html').matchAll(/<script\b[^>]*\ssrc="([^"]+)"/g)].map((m) => m[1]);
    expect(scripts.length).toBeGreaterThan(0);
    expect(precached).toEqual(expect.arrayContaining(['/offline.html', ...scripts]));
  });

  it('el botón de reintentar tiene el id que engancha public/js/offline.js', () => {
    const id = read('public/js/offline.js').match(/getElementById\('([^']+)'\)/)[1];
    expect(read('public/offline.html')).toMatch(new RegExp(`<button\\b[^>]*\\sid="${id}"`));
  });
});
