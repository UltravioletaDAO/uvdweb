#!/usr/bin/env node
// Checks on the production artifact (build/) that Amplify publishes as-is.
//
// 1. Source maps: craco.config.js turns them off, and this fails if any of them comes back.
//    Every file in build/ is served publicly, so a .map, or a bundle that still links one,
//    would publish the original sources again.
// 2. Inline scripts: the Content-Security-Policy in customHttp.yml has no 'unsafe-inline' (nor
//    hashes) in script-src, so an inline <script>, an on*="" handler or a javascript: URL in a
//    published HTML file would be blocked in the browser. This catches the ones the build adds
//    (e.g. CRA inlining the webpack runtime) on top of the ones written in public/.
//
// Usage: node scripts/checkBuildArtifacts.js [buildDir]   (default: build)
// Exit 0 when the artifact is clean, 1 with the list of problems otherwise, 2 if buildDir is missing.
const fs = require('fs');
const path = require('path');

// Comment that webpack appends to a bundle to link its map: `//# sourceMappingURL=x.js.map`
// in JS, `/*# sourceMappingURL=x.css.map*/` in CSS (`@` is the legacy form of `#`).
const SOURCE_MAPPING_COMMENT = /^\s*(?:\/\/|\/\*)\s*[#@]\s*sourceMappingURL\s*=/m;
const LINKABLE = new Set(['.js', '.mjs', '.cjs', '.css']);

// <script type> values the browser executes (HTML "JavaScript MIME type essence match", plus
// module, importmap and speculationrules, which CSP also gates). Anything else
// (application/ld+json...) is a data block: never executed, so CSP does not apply to it.
const EXECUTABLE_SCRIPT_TYPES = new Set([
  '', 'module', 'importmap', 'speculationrules', 'application/ecmascript', 'application/javascript', 'application/x-ecmascript',
  'application/x-javascript', 'text/ecmascript', 'text/javascript', 'text/javascript1.0', 'text/javascript1.1',
  'text/javascript1.2', 'text/javascript1.3', 'text/javascript1.4', 'text/javascript1.5', 'text/jscript',
  'text/livescript', 'text/x-ecmascript', 'text/x-javascript',
]);

const toPosix = (relative) => relative.split(path.sep).join('/');

function walk(dir) {
  const files = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) files.push(...walk(full));
    else if (entry.isFile()) files.push(full);
  }
  return files;
}

// Every *.map file under buildDir (any case: Amplify serves .MAP just the same).
function findSourceMaps(buildDir) {
  return walk(buildDir)
    .filter((file) => path.extname(file).toLowerCase() === '.map')
    .map((file) => toPosix(path.relative(buildDir, file)))
    .sort();
}

// Every JS/CSS file under buildDir that still links a source map.
function findSourceMappingComments(buildDir) {
  return walk(buildDir)
    .filter((file) => LINKABLE.has(path.extname(file).toLowerCase()))
    .filter((file) => SOURCE_MAPPING_COMMENT.test(fs.readFileSync(file, 'utf8')))
    .map((file) => toPosix(path.relative(buildDir, file)))
    .sort();
}

// Value of an attribute in the attribute text of a tag (double, single or no quotes), or null.
function attribute(attrs, name) {
  const m = attrs.match(new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'>]+))`, 'i'));
  if (!m) return null;
  return m[1] !== undefined ? m[1] : m[2] !== undefined ? m[2] : m[3];
}

const hasAttribute = (attrs, name) => new RegExp(`(?:^|\\s)${name}(?:\\s*=|\\s|$)`, 'i').test(attrs);

// Attributes whose value is a URL the browser may navigate to or load.
const URL_ATTRIBUTES = new Set(['href', 'src', 'action', 'formaction', 'xlink:href', 'data', 'poster']);

// The (name, value) pairs of the attribute text of a tag, as the HTML tokenizer splits them:
// text inside a quoted value is never taken for another attribute.
function attributes(attrs) {
  const pairs = [];
  const re = /([^\s"'<>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
  for (const [, name, dq, sq, bare] of attrs.matchAll(re)) {
    pairs.push([name.toLowerCase(), dq !== undefined ? dq : sq !== undefined ? sq : bare !== undefined ? bare : '']);
  }
  return pairs;
}

// A numeric character reference as the HTML tokenizer decodes it: NUL, surrogates and code
// points past U+10FFFF become U+FFFD instead of throwing.
function codePoint(code) {
  const invalid = code === 0 || code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff);
  return invalid ? '\ufffd' : String.fromCodePoint(code);
}

// What the URL parser sees: character references decoded, ASCII tab/newline removed anywhere,
// leading C0 controls and spaces trimmed. `&#106;ava&Tab;script:` is javascript: to a browser.
function normalizedUrl(value) {
  const named = { colon: ':', tab: '\t', newline: '\n', lpar: '(', rpar: ')', sol: '/', amp: '&' };
  return value
    .replace(/&#x([0-9a-f]+);?/gi, (_, hex) => codePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);?/g, (_, dec) => codePoint(parseInt(dec, 10)))
    .replace(/&([a-z]+);/gi, (entity, name) => named[name.toLowerCase()] || entity)
    .replace(/[\t\n\r]/g, '')
    .replace(/^[\u0000- ]+/, '')
    .toLowerCase();
}

// Script that a CSP without 'unsafe-inline' would block in this HTML: inline <script> elements
// the browser executes, on*="" event handler attributes and javascript: URLs. Comments and the
// text inside <script>/<style> elements (e.g. JSON-LD) are not markup and are ignored. Returns
// short descriptions, in document order.
function findInlineScripts(html) {
  const found = [];
  const source = html.replace(/<!--[\s\S]*?-->/g, '');
  for (const [, attrs = ''] of source.matchAll(/<script\b([^>]*)>/gi)) {
    if (hasAttribute(attrs, 'src')) continue;
    const type = (attribute(attrs, 'type') || '').trim().toLowerCase().split(';')[0].trim();
    if (EXECUTABLE_SCRIPT_TYPES.has(type)) found.push(`inline <script${attrs.trimEnd()}>`);
  }
  const markup = source.replace(/(<(script|style)\b[^>]*>)[\s\S]*?(<\/\2\s*>)/gi, '$1$3');
  for (const [, name, attrs = ''] of markup.matchAll(/<([a-zA-Z][\w:-]*)(\s[^>]*)?>/g)) {
    for (const [attr, value] of attributes(attrs)) {
      if (/^on[a-z]+$/.test(attr)) found.push(`${attr}="" handler on <${name}>`);
      else if (URL_ATTRIBUTES.has(attr) && normalizedUrl(value).startsWith('javascript:')) {
        found.push(`${attr}="${value.slice(0, 40)}" on <${name}>`);
      }
    }
  }
  return found;
}

// Every HTML file under buildDir with inline script, as "<file>: <description>".
function findInlineScriptsInBuild(buildDir) {
  const problems = [];
  const htmlFiles = walk(buildDir)
    .filter((file) => ['.html', '.htm'].includes(path.extname(file).toLowerCase()))
    .sort();
  for (const file of htmlFiles) {
    for (const what of findInlineScripts(fs.readFileSync(file, 'utf8'))) {
      problems.push(`${toPosix(path.relative(buildDir, file))}: ${what}`);
    }
  }
  return problems;
}

function checkBuild(buildDir) {
  const problems = [];
  for (const file of findSourceMaps(buildDir)) problems.push(`source map published: ${file}`);
  for (const file of findSourceMappingComments(buildDir)) problems.push(`bundle links a source map: ${file}`);
  for (const what of findInlineScriptsInBuild(buildDir)) problems.push(`inline script blocked by the CSP: ${what}`);
  return problems;
}

module.exports = {
  SOURCE_MAPPING_COMMENT,
  findSourceMaps,
  findSourceMappingComments,
  findInlineScripts,
  findInlineScriptsInBuild,
  checkBuild,
};

if (require.main === module) {
  const buildDir = path.resolve(process.argv[2] || 'build');
  if (!fs.existsSync(buildDir) || !fs.statSync(buildDir).isDirectory()) {
    console.error(`checkBuildArtifacts: ${buildDir} is not a directory (run npm run build first)`);
    process.exit(2);
  }
  const problems = checkBuild(buildDir);
  if (problems.length > 0) {
    console.error(`checkBuildArtifacts: ${problems.length} problem(s) in ${buildDir}:`);
    for (const problem of problems) console.error(`  - ${problem}`);
    process.exit(1);
  }
  console.log(`checkBuildArtifacts: ${buildDir} OK (no source maps, no inline scripts)`);
}
