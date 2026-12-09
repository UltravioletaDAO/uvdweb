#!/usr/bin/env node
// Checks on the production artifact (build/) that Amplify publishes as-is.
//
// Source maps: craco.config.js turns them off, and this fails if any of them comes back.
// Every file in build/ is served publicly, so a .map, or a bundle that still links one,
// would publish the original sources again.
//
// Usage: node scripts/checkBuildArtifacts.js [buildDir]   (default: build)
// Exit 0 when the artifact is clean, 1 with the list of problems otherwise, 2 if buildDir is missing.
const fs = require('fs');
const path = require('path');

// Comment that webpack appends to a bundle to link its map: `//# sourceMappingURL=x.js.map`
// in JS, `/*# sourceMappingURL=x.css.map*/` in CSS (`@` is the legacy form of `#`).
const SOURCE_MAPPING_COMMENT = /^\s*(?:\/\/|\/\*)\s*[#@]\s*sourceMappingURL\s*=/m;
const LINKABLE = new Set(['.js', '.mjs', '.cjs', '.css']);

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

function checkBuild(buildDir) {
  const problems = [];
  for (const file of findSourceMaps(buildDir)) problems.push(`source map published: ${file}`);
  for (const file of findSourceMappingComments(buildDir)) problems.push(`bundle links a source map: ${file}`);
  return problems;
}

module.exports = { SOURCE_MAPPING_COMMENT, findSourceMaps, findSourceMappingComments, checkBuild };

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
  console.log(`checkBuildArtifacts: ${buildDir} OK (no source maps)`);
}
