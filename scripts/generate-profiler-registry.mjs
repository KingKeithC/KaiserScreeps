// Regenerates src/profiling/ProfilerTargets.generated.ts so every exported class and object literal in src,
// plus Screeps globals whose prototypes the code patches, is registered with the profiler.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const ts = require('typescript');
const prettier = require('prettier');

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const srcDir = path.join(root, 'src');
const outFile = path.join(srcDir, 'profiling', 'ProfilerTargets.generated.ts');
// Colony imports the generated module, so it registers itself instead of importing back (avoids a cycle).
const selfRegisteredFiles = new Set([path.join(srcDir, 'Colony.ts')]);

const toPosix = p => p.split(path.sep).join('/');

function hasExportModifier(node) {
  return node.modifiers?.some(modifier => modifier.kind === ts.SyntaxKind.ExportKeyword) ?? false;
}

function unwrapExpression(expression) {
  let current = expression;
  while (ts.isAsExpression(current) || ts.isParenthesizedExpression(current)) current = current.expression;
  return current;
}

function collectExportedTargets(sourceFile) {
  const labels = [];
  for (const statement of sourceFile.statements) {
    if (ts.isClassDeclaration(statement) && statement.name && hasExportModifier(statement))
      labels.push(statement.name.text);

    if (ts.isVariableStatement(statement) && hasExportModifier(statement))
      for (const declaration of statement.declarationList.declarations) {
        const initializer = declaration.initializer && unwrapExpression(declaration.initializer);
        if (ts.isIdentifier(declaration.name) && initializer && ts.isObjectLiteralExpression(initializer))
          labels.push(declaration.name.text);
      }
  }
  return labels;
}

// A `Foo.prototype` access where `Foo` is declared by @types/screeps is a Screeps global, not a local import.
function collectPatchedScreepsGlobals(sourceFile, checker) {
  const globals = new Set();
  const visit = node => {
    if (ts.isPropertyAccessExpression(node) && node.name.text === 'prototype' && ts.isIdentifier(node.expression)) {
      let symbol = checker.getSymbolAtLocation(node.expression);
      if (symbol && symbol.flags & ts.SymbolFlags.Alias) symbol = checker.getAliasedSymbol(symbol);
      const isScreepsGlobal = symbol?.declarations?.some(declaration =>
        toPosix(declaration.getSourceFile().fileName).includes('/node_modules/@types/screeps/'),
      );
      if (isScreepsGlobal) globals.add(node.expression.text);
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return globals;
}

function loadProgram() {
  const configFile = ts.readConfigFile(path.join(root, 'tsconfig.json'), ts.sys.readFile);
  if (configFile.error) throw new Error(ts.flattenDiagnosticMessageText(configFile.error.messageText, '\n'));
  const parsed = ts.parseJsonConfigFileContent(configFile.config, ts.sys, root);
  return ts.createProgram(parsed.fileNames, parsed.options);
}

function compareStrings(a, b) {
  if (a === b) return 0;
  return a < b ? -1 : 1;
}

async function main() {
  const program = loadProgram();
  const checker = program.getTypeChecker();
  const srcPrefix = `${toPosix(srcDir)}/`;

  const sourceFiles = program
    .getSourceFiles()
    .filter(sf => toPosix(sf.fileName).startsWith(srcPrefix) && !sf.isDeclarationFile)
    .filter(sf => path.resolve(sf.fileName) !== outFile);

  // Each entry is { label, specifier } where specifier is the import path for a local export, or null for a global.
  const entries = [];
  const labelOrigins = new Map();
  const addEntry = (label, specifier) => {
    const origin = specifier ?? 'Screeps global';
    if (labelOrigins.has(label))
      throw new Error(`Duplicate profiler label "${label}" from ${labelOrigins.get(label)} and ${origin}.`);
    labelOrigins.set(label, origin);
    entries.push({ label, specifier });
  };

  for (const sourceFile of sourceFiles) {
    if (selfRegisteredFiles.has(path.resolve(sourceFile.fileName))) continue;
    const specifier = toPosix(path.relative(srcDir, sourceFile.fileName)).replace(/\.ts$/, '');
    for (const label of collectExportedTargets(sourceFile)) addEntry(label, specifier);
  }

  const globals = new Set();
  for (const sourceFile of sourceFiles)
    for (const name of collectPatchedScreepsGlobals(sourceFile, checker)) globals.add(name);
  for (const name of [...globals].sort(compareStrings)) addEntry(name, null);

  entries.sort((a, b) => compareStrings(a.label, b.label));

  const namesBySpecifier = new Map();
  for (const { label, specifier } of entries) {
    if (specifier === null) continue;
    if (!namesBySpecifier.has(specifier)) namesBySpecifier.set(specifier, []);
    namesBySpecifier.get(specifier).push(label);
  }
  const imports = [...namesBySpecifier.keys()]
    .sort(compareStrings)
    .map(specifier => `import { ${namesBySpecifier.get(specifier).join(', ')} } from '${specifier}';`);

  const targetLines = entries.map(({ label }) => `    ['${label}', ${label}],`);

  const source = `// Generated by scripts/generate-profiler-registry.mjs. Do not edit by hand.
${imports.join('\n')}

// Lazy so the classes are only read when the profiler is enabled.
export function GetProfilerTargets(): [label: string, target: object][] {
  return [
${targetLines.join('\n')}
  ];
}
`;

  const config = (await prettier.resolveConfig(outFile)) ?? {};
  const formatted = await prettier.format(source, { ...config, filepath: outFile });

  mkdirSync(path.dirname(outFile), { recursive: true });
  const previous = existsSync(outFile) ? readFileSync(outFile, 'utf8') : null;
  if (previous === formatted) {
    console.log(`Profiler targets are up to date (${entries.length} targets).`);
    return;
  }
  writeFileSync(outFile, formatted);
  console.log(`Regenerated ${path.relative(root, outFile)} with ${entries.length} profiler targets.`);
  console.log(`You should add the updated file to your current or next commit.`);
  process.exitCode = 1;
}

main().catch(err => {
  console.error(err.message);
  process.exitCode = 1;
});
