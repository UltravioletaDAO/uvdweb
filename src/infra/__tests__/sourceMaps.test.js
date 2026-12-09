/**
 * @jest-environment node
 */
// Sin source maps públicos. El build de Amplify publicaba /static/**/*.map con el código fuente
// original: CRA los genera salvo que GENERATE_SOURCEMAP sea exactamente 'false', y el
// GENERATE_SOURCEMAP=false de .env.example no lo lee ningún build. Este test se pone rojo si:
//   - craco.config.js deja de apagarlos cuando la variable no está (el caso de Amplify) o
//     cuando trae cualquier cosa que no sea exactamente 'true';
//   - Amplify deja de construir por craco (amplify.yml -> npm run build -> craco build), que es
//     donde vive el apagado, o deja de correr checkBuildArtifacts sobre su propio build (la consola
//     de Amplify puede setear GENERATE_SOURCEMAP=true y el CI de GitHub no lo vería);
//   - scripts/checkBuildArtifacts.js deja de detectar un .map o un bundle que enlaza uno;
//   - el frontend-ci deja de correr ese chequeo sobre build/ después del build.
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.join(__dirname, '..', '..', '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n');
const {
  findSourceMaps,
  findSourceMappingComments,
  checkBuild,
} = require('../../../scripts/checkBuildArtifacts');

describe('craco.config.js apaga los source maps de producción', () => {
  const original = process.env.GENERATE_SOURCEMAP;
  afterEach(() => {
    if (original === undefined) delete process.env.GENERATE_SOURCEMAP;
    else process.env.GENERATE_SOURCEMAP = original;
  });

  const cargarCraco = (valor) => {
    if (valor === undefined) delete process.env.GENERATE_SOURCEMAP;
    else process.env.GENERATE_SOURCEMAP = valor;
    jest.isolateModules(() => {
      require('../../../craco.config.js');
    });
    return process.env.GENERATE_SOURCEMAP;
  };

  it('sin la variable (el build de Amplify) quedan apagados', () => {
    expect(cargarCraco(undefined)).toBe('false');
  });

  it.each(['', 'TRUE', 'True', ' true', 'true ', '1', 'yes', 'false'])(
    'con GENERATE_SOURCEMAP=%p quedan apagados',
    (valor) => {
      expect(cargarCraco(valor)).toBe('false');
    },
  );

  it("solo GENERATE_SOURCEMAP=true exacto los vuelve a prender (depuración local)", () => {
    expect(cargarCraco('true')).toBe('true');
  });
});

describe('Amplify construye por craco, donde vive el apagado', () => {
  it('amplify.yml corre npm run build y publica build/', () => {
    const amplify = read('amplify.yml');
    expect(amplify).toMatch(/^\s*-\s*npm run build\s*$/m);
    expect(amplify).toMatch(/baseDirectory:\s*build\s*$/m);
  });

  it('Amplify corre checkBuildArtifacts sobre build/ después de npm run build (aunque su consola setee GENERATE_SOURCEMAP=true)', () => {
    const amplify = read('amplify.yml');
    const build = amplify.search(/^\s*-\s*npm run build\s*$/m);
    const check = amplify.search(/^\s*-\s*node scripts\/checkBuildArtifacts\.js build\s*$/m);
    expect(build).toBeGreaterThan(-1);
    expect(check).toBeGreaterThan(build);
  });

  it('npm run build es craco build', () => {
    const { scripts } = JSON.parse(read('package.json'));
    expect(scripts.build.trim().split(/\s+/).slice(0, 2)).toEqual(['craco', 'build']);
  });

  it('el frontend-ci corre checkBuildArtifacts sobre build/ después del build', () => {
    const ci = read('.github/workflows/frontend-ci.yml');
    const build = ci.indexOf('run: npm run build');
    const check = ci.indexOf('node scripts/checkBuildArtifacts.js build');
    expect(build).toBeGreaterThan(-1);
    expect(check).toBeGreaterThan(build);
  });
});

describe('scripts/checkBuildArtifacts.js', () => {
  let dir;
  const escribir = (rel, contenido = '') => {
    const file = path.join(dir, ...rel.split('/'));
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, contenido);
  };

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'uvd-build-'));
  });
  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('un build limpio no tiene problemas', () => {
    escribir('index.html', '<!doctype html><script defer="defer" src="/static/js/main.1.js"></script>');
    escribir('static/js/main.1.js', 'console.info(1);\n');
    escribir('static/js/main.1.js.gz', 'binario');
    escribir('static/css/main.1.css', 'body{color:red}\n');
    expect(checkBuild(dir)).toEqual([]);
  });

  it('encuentra los .map en cualquier carpeta y con cualquier mayúscula, con rutas POSIX', () => {
    escribir('static/js/main.1.js.map', '{"version":3}');
    escribir('static/css/main.1.css.MAP', '{"version":3}');
    escribir('raiz.map', '{}');
    expect(findSourceMaps(dir)).toEqual(['raiz.map', 'static/css/main.1.css.MAP', 'static/js/main.1.js.map']);
  });

  it('encuentra los bundles JS y CSS que enlazan un map (forma # y la heredada @)', () => {
    escribir('static/js/a.1.js', 'var a=1;\n//# sourceMappingURL=a.1.js.map');
    escribir('static/js/b.1.chunk.js', 'var b=1;\n//@ sourceMappingURL=b.1.chunk.js.map\n');
    escribir('static/js/c.1.mjs', 'export{};\n//# sourceMappingURL=c.1.mjs.map');
    escribir('static/css/main.1.css', 'body{}\n/*# sourceMappingURL=main.1.css.map*/');
    escribir('static/js/limpio.1.js', 'var c=1;\n');
    expect(findSourceMappingComments(dir)).toEqual([
      'static/css/main.1.css',
      'static/js/a.1.js',
      'static/js/b.1.chunk.js',
      'static/js/c.1.mjs',
    ]);
  });

  it('no cuenta el texto "sourceMappingURL" dentro del código de una librería', () => {
    escribir('static/js/lib.1.js', 'var re=/\\/\\/[#@] ?sourceMappingURL=([^\\s\'"]*)/;var s="//# sourceMappingURL=";\n');
    expect(findSourceMappingComments(dir)).toEqual([]);
  });

  it('no mira los comprimidos ni los HTML (no son bundles enlazables)', () => {
    escribir('static/js/a.1.js.gz', '//# sourceMappingURL=a.1.js.map');
    escribir('index.html', '//# sourceMappingURL=x.map');
    expect(findSourceMappingComments(dir)).toEqual([]);
  });

  it('checkBuild junta los dos problemas', () => {
    escribir('static/js/a.1.js', 'var a=1;\n//# sourceMappingURL=a.1.js.map');
    escribir('static/js/a.1.js.map', '{"version":3}');
    expect(checkBuild(dir)).toEqual([
      'source map published: static/js/a.1.js.map',
      'bundle links a source map: static/js/a.1.js',
    ]);
  });
});
