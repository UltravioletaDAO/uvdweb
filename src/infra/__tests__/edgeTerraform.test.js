// Guardas del borde propio (infra/terraform/edge) que se sostienen en cada PR, también donde
// no hay Terraform: el CI de este repo solo corre jest. El comportamiento se prueba con
// terraform test (infra/terraform/edge/tests/borde.tftest.hcl); aquí se fija lo que
// terraform test no puede comprobar:
//   - prevent_destroy en la validación de ACM (Terraform no deja esperar ese error en un test);
//   - que .gitattributes dé eol=lf a las plantillas de las funciones en cualquier checkout;
//   - que functions.tf normalice CRLF, que en un checkout con LF no cambia nada visible.
// Y, para que el CI lo vea en cada PR, el CAA del apex (dns.tf): un emisor en uso que falte
// hace fallar la próxima renovación de su certificado en cada subdominio que hereda el CAA.
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = path.join(__dirname, '..', '..', '..');
const EDGE = 'infra/terraform/edge';
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n');

// HCL sin comentarios, para que algo citado en un comentario no cuente como configurado: primero
// las líneas que empiezan con # o // (un `functions/*.tftpl` en una de ellas no abre un bloque),
// después los bloques /* */.
const sinComentarios = (text) =>
  text
    .split('\n')
    .map((line) => line.replace(/^\s*(#|\/\/).*$/, ''))
    .join('\n')
    .replace(/\/\*[\s\S]*?\*\//g, '');

// Cuerpo de un bloque resource "<tipo>" "<nombre>" { ... }, sin comentarios.
const resourceBody = (source, type, name) => {
  const header = 'resource "' + type + '" "' + name + '" {';
  const start = source.indexOf(header);
  if (start === -1) throw new Error('no está el recurso ' + type + '.' + name);
  let depth = 0;
  for (let i = start + header.length - 1; i < source.length; i += 1) {
    if (source[i] === '{') depth += 1;
    if (source[i] === '}') {
      depth -= 1;
      if (depth === 0) {
        return sinComentarios(source.slice(start, i + 1));
      }
    }
  }
  throw new Error('el recurso ' + type + '.' + name + ' no cierra');
};

describe('borde: validación de ACM', () => {
  const body = resourceBody(read(EDGE + '/main.tf'), 'aws_route53_record', 'cert_validation');

  it('no adopta un CNAME que ya existía fuera del estado (allow_overwrite = false)', () => {
    expect(body).toMatch(/^\s*allow_overwrite\s*=\s*false\s*$/m);
  });

  it('no lo borra al quitar un nombre del certificado (prevent_destroy)', () => {
    expect(body).toMatch(/lifecycle\s*\{[^}]*prevent_destroy\s*=\s*true[^}]*\}/);
  });
});

describe('borde: fin de línea del código de las CloudFront Functions', () => {
  const functionsTf = read(EDGE + '/functions.tf');
  const templates = fs
    .readdirSync(path.join(ROOT, EDGE, 'functions'))
    .filter((name) => name.endsWith('.tftpl'))
    .map((name) => EDGE + '/functions/' + name);

  it.each(['request', 'response'])('functions.tf normaliza CRLF en la función %s', (name) => {
    const body = resourceBody(functionsTf, 'aws_cloudfront_function', name);
    expect(body).toMatch(/code\s*=\s*replace\(templatefile\(/);
    expect(body).toMatch(/\}\),\s*"\\r\\n",\s*"\\n"\)\s*\}$/);
  });

  it('las dos plantillas existen', () => {
    expect(templates).toHaveLength(2);
  });

  it.each(templates)('.gitattributes le da eol=lf a %s', (template) => {
    const out = execFileSync('git', ['check-attr', 'text', 'eol', '--', template], {
      cwd: ROOT,
      encoding: 'utf8',
    });
    expect(out).toContain(template + ': text: set');
    expect(out).toContain(template + ': eol: lf');
  });
});

describe('borde: CAA del dominio', () => {
  // Las CA que renuevan certificados en la zona (medido en Certificate Transparency, ver dns.tf):
  // Amazon con los cuatro nombres que ACM documenta, Let's Encrypt (irc hereda este CAA) y Google
  // Trust Services (Vercel lo alterna con Let's Encrypt en bingo).
  const EMISORES = [
    'amazon.com',
    'amazonaws.com',
    'amazontrust.com',
    'awstrust.com',
    'letsencrypt.org',
    'pki.goog',
  ];
  const body = resourceBody(read(EDGE + '/dns.tf'), 'aws_route53_record', 'caa');
  const lista = body.match(/^\s*records\s*=\s*\[([^\]]*)\]/m);
  // Cada literal de la lista, con \" ya des-escapado. En cada línea se corta en el primer # o //
  // fuera de un literal: lo que sigue es un comentario.
  const records = lista
    ? lista[1].split('\n').flatMap((line) => {
        const literales = [];
        const token = /"((?:[^"\\]|\\.)*)"|#|\/\//g;
        let m = token.exec(line);
        while (m !== null && m[1] !== undefined) {
          literales.push(m[1].replace(/\\"/g, '"'));
          m = token.exec(line);
        }
        return literales;
      })
    : [];

  it('está en el apex, es CAA y tiene TTL 3600', () => {
    expect(body).toMatch(/^\s*name\s*=\s*var\.domain\s*$/m);
    expect(body).toMatch(/^\s*type\s*=\s*"CAA"\s*$/m);
    expect(body).toMatch(/^\s*ttl\s*=\s*3600\s*$/m);
  });

  it('se crea siempre: sin count ni for_each', () => {
    expect(body).not.toMatch(/^\s*(count|for_each)\s*=/m);
  });

  it('es el único CAA del módulo', () => {
    const tfs = fs
      .readdirSync(path.join(ROOT, EDGE))
      .filter((name) => name.endsWith('.tf'))
      .map((name) => sinComentarios(read(EDGE + '/' + name)));
    const caas = tfs.flatMap((tf) => tf.match(/^\s*type\s*=\s*"caa"\s*$/gim) || []);
    expect(caas).toHaveLength(1);
  });

  it('no pisa un CAA que ya existiera fuera del estado (allow_overwrite = false)', () => {
    expect(body).toMatch(/^\s*allow_overwrite\s*=\s*false\s*$/m);
  });

  it.each(EMISORES)('autoriza a %s (renueva certificados en la zona)', (ca) => {
    expect(records).toContain('0 issue "' + ca + '"');
  });

  it('no trae issuewild, iodef, flags críticos ni otra CA sin certificados en la zona', () => {
    expect([...records].sort()).toEqual(EMISORES.map((ca) => '0 issue "' + ca + '"').sort());
  });
});
