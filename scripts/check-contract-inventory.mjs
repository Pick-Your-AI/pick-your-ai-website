#!/usr/bin/env node
// Offline check for the declared Website contract generator inventory (#450).
// Verifies pinned generator, Node/npm constraints, locked tooling, PROVENANCE.json
// agreement, schema inputs, CODEOWNERS review routing, and every declared output.
import { existsSync, readFileSync, readdirSync, realpathSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const DEFAULT_ROOT = new URL('..', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
const INVENTORY_PATH = 'contracts/GENERATED_INVENTORY.json';
const EXPECTED_TOP_KEYS = [
  'inventoryVersion',
  'family',
  'generator',
  'runtimeConstraints',
  'tooling',
  'provenance',
  'outputDirectory',
  'outputs',
  'ownership',
];

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function nonEmptyString(value) {
  return typeof value === 'string' && value.trim().length > 0;
}

function assertExactKeys(obj, expectedKeys, label, errors) {
  if (!isObject(obj)) {
    errors.push(`${label} must be an object`);
    return false;
  }
  const actual = Object.keys(obj).sort();
  const expected = [...expectedKeys].sort();
  if (actual.join('\n') !== expected.join('\n')) {
    errors.push(`${label} keys must be [${expected.join(', ')}], got [${actual.join(', ')}]`);
    return false;
  }
  return true;
}

function readJson(rootDir, relPath, errors) {
  const fullPath = join(rootDir, relPath);
  if (!existsSync(fullPath)) {
    errors.push(`missing required file: ${relPath}`);
    return null;
  }
  try {
    return JSON.parse(readFileSync(fullPath, 'utf8'));
  } catch (error) {
    errors.push(`invalid JSON in ${relPath}: ${error.message}`);
    return null;
  }
}

function readText(rootDir, relPath, errors) {
  const fullPath = join(rootDir, relPath);
  if (!existsSync(fullPath)) {
    errors.push(`missing required file: ${relPath}`);
    return null;
  }
  return readFileSync(fullPath, 'utf8');
}

function assertNonEmptyFile(rootDir, relPath, label, errors) {
  const fullPath = join(rootDir, relPath);
  if (!existsSync(fullPath)) {
    errors.push(`missing ${label}: ${relPath}`);
    return false;
  }
  const st = statSync(fullPath);
  if (!st.isFile() || st.size === 0) {
    errors.push(`empty or non-file ${label}: ${relPath}`);
    return false;
  }
  return true;
}

function sortedDirFiles(dirPath) {
  if (!existsSync(dirPath)) return null;
  return readdirSync(dirPath)
    .filter((entry) => statSync(join(dirPath, entry)).isFile())
    .sort();
}

function parseCodeowners(text) {
  const map = new Map();
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const parts = line.split(/\s+/);
    if (parts.length >= 2) {
      map.set(parts[0], parts.slice(1).join(' '));
    }
  }
  return map;
}

function checkGeneratorAndRuntime(rootDir, inventory, pkg, lock, errors) {
  if (
    !assertExactKeys(
      inventory.generator,
      ['path', 'packageScript', 'scriptCommand', 'regenerateCommand', 'verifyCommand'],
      'inventory.generator',
      errors,
    )
  ) {
    return;
  }
  for (const [k, v] of Object.entries(inventory.generator)) {
    if (!nonEmptyString(v)) errors.push(`inventory.generator.${k} must be a nonempty string`);
  }
  const generatorSource = nonEmptyString(inventory.generator.path)
    ? assertNonEmptyFile(rootDir, inventory.generator.path, 'contract generator', errors)
      ? readText(rootDir, inventory.generator.path, errors)
      : null
    : null;

  if (
    !assertExactKeys(
      inventory.runtimeConstraints,
      [
        'enginesNode',
        'nvmrc',
        'ciNodeVersion',
        'packageManager',
        'installCommand',
        'lockfile',
        'lockfileVersion',
      ],
      'inventory.runtimeConstraints',
      errors,
    )
  ) {
    return generatorSource;
  }
  const rc = inventory.runtimeConstraints;
  if (rc.packageManager !== 'npm') errors.push('runtimeConstraints.packageManager must be "npm"');
  if (rc.installCommand !== 'npm ci')
    errors.push('runtimeConstraints.installCommand must be "npm ci"');
  if (rc.lockfile !== 'package-lock.json') {
    errors.push('runtimeConstraints.lockfile must be "package-lock.json"');
  }

  if (pkg) {
    const genScript = inventory.generator.packageScript;
    if (pkg.scripts?.[genScript] !== inventory.generator.scriptCommand) {
      errors.push(
        `package.json scripts["${genScript}"] mismatch: expected "${inventory.generator.scriptCommand}", got "${pkg.scripts?.[genScript]}"`,
      );
    }
    if (inventory.generator.regenerateCommand !== `npm run ${genScript}`) {
      errors.push(`inventory.generator.regenerateCommand must be "npm run ${genScript}"`);
    }
    if (pkg.scripts?.['contracts:inventory'] !== 'node scripts/check-contract-inventory.mjs') {
      errors.push(
        'package.json scripts["contracts:inventory"] must invoke check-contract-inventory.mjs',
      );
    }
    if (inventory.generator.verifyCommand !== 'npm run contracts:inventory') {
      errors.push('inventory.generator.verifyCommand must be "npm run contracts:inventory"');
    }
    if (pkg.engines?.node !== rc.enginesNode) {
      errors.push(
        `package.json engines.node mismatch: expected "${rc.enginesNode}", got "${pkg.engines?.node}"`,
      );
    }
  }

  const nvmrc = readText(rootDir, '.nvmrc', errors);
  if (nvmrc !== null && nvmrc.trim() !== rc.nvmrc) {
    errors.push(`.nvmrc mismatch: expected "${rc.nvmrc}", got "${nvmrc.trim()}"`);
  }

  const ciWorkflow = readText(rootDir, '.github/workflows/ci.yml', errors);
  if (ciWorkflow !== null) {
    if (!new RegExp(`NODE_VERSION:\\s*['"]${rc.ciNodeVersion}['"]`).test(ciWorkflow)) {
      errors.push(`.github/workflows/ci.yml NODE_VERSION does not match "${rc.ciNodeVersion}"`);
    }
    if (!new RegExp(`run:\\s*${rc.installCommand}\\b`).test(ciWorkflow)) {
      errors.push(`.github/workflows/ci.yml does not invoke "${rc.installCommand}"`);
    }
  }

  if (lock && lock.lockfileVersion !== rc.lockfileVersion) {
    errors.push(
      `package-lock.json lockfileVersion mismatch: expected ${rc.lockfileVersion}, got ${lock.lockfileVersion}`,
    );
  }

  return generatorSource;
}

function checkTooling(rootDir, inventory, pkg, lock, generatorSource, errors) {
  if (
    !assertExactKeys(
      inventory.tooling,
      ['dependencies', 'devDependencies', 'prettier', 'eslint'],
      'inventory.tooling',
      errors,
    )
  ) {
    return;
  }

  for (const [section, expectedPkgs] of [
    ['dependencies', ['ajv', 'ajv-formats']],
    ['devDependencies', ['json-schema-to-typescript', 'prettier']],
  ]) {
    const pinned = inventory.tooling[section];
    if (!assertExactKeys(pinned, expectedPkgs, `inventory.tooling.${section}`, errors)) continue;
    for (const [name, version] of Object.entries(pinned)) {
      if (!nonEmptyString(version)) {
        errors.push(`inventory.tooling.${section}.${name} must be a nonempty string`);
        continue;
      }
      if (pkg && pkg[section]?.[name] !== version) {
        errors.push(
          `package.json ${section}["${name}"] mismatch: expected "${version}", got "${pkg[section]?.[name]}"`,
        );
      }
      if (lock && lock.packages?.[`node_modules/${name}`]?.version !== version) {
        errors.push(
          `package-lock.json version mismatch for ${name}: expected "${version}", got "${lock.packages?.[`node_modules/${name}`]?.version}"`,
        );
      }
    }
  }

  const prettier = inventory.tooling.prettier;
  if (
    assertExactKeys(
      prettier,
      ['configFile', 'ignoreFile', 'generatorInlineOptions'],
      'inventory.tooling.prettier',
      errors,
    )
  ) {
    if (prettier.configFile !== '.prettierrc.json') {
      errors.push('tooling.prettier.configFile must be ".prettierrc.json"');
    } else {
      readJson(rootDir, prettier.configFile, errors);
    }
    const prettierIgnore =
      prettier.ignoreFile === '.prettierignore'
        ? readText(rootDir, prettier.ignoreFile, errors)
        : (errors.push('tooling.prettier.ignoreFile must be ".prettierignore"'), null);
    if (
      prettierIgnore !== null &&
      !prettierIgnore.split(/\r?\n/).some((line) => line.trim() === `${inventory.outputDirectory}/`)
    ) {
      errors.push(`.prettierignore must ignore ${inventory.outputDirectory}/`);
    }
    const inline = prettier.generatorInlineOptions;
    if (
      assertExactKeys(
        inline,
        ['parser', 'singleQuote', 'printWidth'],
        'inventory.tooling.prettier.generatorInlineOptions',
        errors,
      ) &&
      generatorSource !== null
    ) {
      const expectedCall = `parser: '${inline.parser}', singleQuote: ${inline.singleQuote}, printWidth: ${inline.printWidth}`;
      if (!generatorSource.includes(expectedCall)) {
        errors.push(`generator Prettier options do not match "${expectedCall}"`);
      }
    }
  }

  const eslint = inventory.tooling.eslint;
  if (
    assertExactKeys(eslint, ['configFile', 'ignoredDirectory'], 'inventory.tooling.eslint', errors)
  ) {
    if (eslint.configFile !== 'eslint.config.js') {
      errors.push('tooling.eslint.configFile must be "eslint.config.js"');
    }
    if (eslint.ignoredDirectory !== inventory.outputDirectory) {
      errors.push(`tooling.eslint.ignoredDirectory must match "${inventory.outputDirectory}"`);
    }
    const eslintConfig = readText(rootDir, eslint.configFile, errors);
    if (eslintConfig !== null && !eslintConfig.includes(`'${eslint.ignoredDirectory}'`)) {
      errors.push(`${eslint.configFile} must ignore '${eslint.ignoredDirectory}'`);
    }
  }
}

function checkProvenanceAndInputs(rootDir, inventory, errors) {
  if (
    !assertExactKeys(
      inventory.provenance,
      [
        'provenanceFile',
        'sourceRepository',
        'sourcePath',
        'schemaDirectory',
        'sourceShaSource',
        'inputsSource',
      ],
      'inventory.provenance',
      errors,
    )
  ) {
    return null;
  }

  const invProv = inventory.provenance;
  const provFile = invProv.provenanceFile;
  if (provFile !== 'contracts/PROVENANCE.json') {
    errors.push('provenance.provenanceFile must be "contracts/PROVENANCE.json"');
  }
  if (invProv.sourceShaSource !== `${provFile}#sourceSha`) {
    errors.push(`provenance.sourceShaSource must be "${provFile}#sourceSha"`);
  }
  if (invProv.inputsSource !== `${provFile}#files (${invProv.schemaDirectory}/)`) {
    errors.push(
      `provenance.inputsSource must be "${provFile}#files (${invProv.schemaDirectory}/)"`,
    );
  }

  const provenance = readJson(rootDir, provFile, errors);
  if (!provenance) return null;

  for (const field of ['sourceRepository', 'sourcePath']) {
    if (provenance[field] !== invProv[field]) {
      errors.push(
        `${provFile} ${field} mismatch: expected "${invProv[field]}", got "${provenance[field]}"`,
      );
    }
  }
  if (typeof provenance.sourceSha !== 'string' || !/^[0-9a-f]{40}$/.test(provenance.sourceSha)) {
    errors.push(`${provFile} sourceSha must be a 40-char hex git SHA`);
  }
  if (!nonEmptyString(provenance.contractVersion)) {
    errors.push(`${provFile} contractVersion must be a nonempty string`);
  }

  const schemaPrefix = 'schemas/';
  const expectedInputs = Array.isArray(provenance.files)
    ? provenance.files
        .map((entry) => entry?.path)
        .filter((p) => typeof p === 'string' && p.startsWith(schemaPrefix))
        .map((p) => p.slice(schemaPrefix.length))
        .sort()
    : [];

  if (expectedInputs.length === 0 || !expectedInputs.includes('component-registry.json')) {
    errors.push(
      `${provFile} files must declare vendored schemas including component-registry.json`,
    );
  }

  const actualInputs = sortedDirFiles(join(rootDir, invProv.schemaDirectory));
  if (!actualInputs) {
    errors.push(`missing schema directory: ${invProv.schemaDirectory}`);
  } else {
    for (const name of expectedInputs) {
      if (!actualInputs.includes(name)) {
        errors.push(`missing declared input schema: ${invProv.schemaDirectory}/${name}`);
      }
    }
    for (const name of actualInputs) {
      if (!expectedInputs.includes(name)) {
        errors.push(`undeclared input schema in ${invProv.schemaDirectory}: ${name}`);
      }
    }
  }

  return { sourceSha: provenance.sourceSha, inputsCount: expectedInputs.length };
}

function checkOutputsAndOwnership(rootDir, inventory, errors) {
  const outputDir = inventory.outputDirectory;
  if (!nonEmptyString(outputDir)) {
    errors.push('inventory.outputDirectory must be a nonempty string');
    return 0;
  }

  const declaredOutputs = inventory.outputs;
  if (!Array.isArray(declaredOutputs) || declaredOutputs.length === 0) {
    errors.push('inventory.outputs must declare at least one generated output');
  } else {
    const declaredNames = new Set();
    for (const output of declaredOutputs) {
      if (
        !assertExactKeys(output, ['path', 'kind', 'description'], 'inventory.outputs[]', errors)
      ) {
        continue;
      }
      if (!nonEmptyString(output.kind) || !nonEmptyString(output.description)) {
        errors.push(`output entry must have nonempty kind and description: ${output.path}`);
      }
      if (!nonEmptyString(output.path) || !output.path.startsWith(`${outputDir}/`)) {
        errors.push(`declared output outside ${outputDir}: ${output.path}`);
        continue;
      }
      const relName = output.path.slice(outputDir.length + 1);
      if (declaredNames.has(relName)) {
        errors.push(`duplicate declared output: ${output.path}`);
      }
      declaredNames.add(relName);
      assertNonEmptyFile(rootDir, output.path, `declared ${output.kind} output`, errors);
    }

    const actualOutputs = sortedDirFiles(join(rootDir, outputDir));
    if (!actualOutputs) {
      errors.push(`missing generated output directory: ${outputDir}`);
    } else {
      for (const name of actualOutputs) {
        if (!declaredNames.has(name)) {
          errors.push(`undeclared file in ${outputDir}: ${name}`);
        }
      }
    }
  }

  if (
    assertExactKeys(
      inventory.ownership,
      ['codeownersFile', 'upstreamSource', 'contractsReviewOwners', 'defaultReviewOwners'],
      'inventory.ownership',
      errors,
    )
  ) {
    const own = inventory.ownership;
    for (const [k, v] of Object.entries(own)) {
      if (!nonEmptyString(v)) errors.push(`inventory.ownership.${k} must be a nonempty string`);
    }
    const codeownersText = readText(rootDir, own.codeownersFile, errors);
    if (codeownersText !== null) {
      const rules = parseCodeowners(codeownersText);
      if (rules.get('/contracts/') !== own.contractsReviewOwners) {
        errors.push(
          `${own.codeownersFile} /contracts/ routing mismatch: expected "${own.contractsReviewOwners}", got "${rules.get('/contracts/')}"`,
        );
      }
      if (rules.get('*') !== own.defaultReviewOwners) {
        errors.push(
          `${own.codeownersFile} * default routing mismatch: expected "${own.defaultReviewOwners}", got "${rules.get('*')}"`,
        );
      }
    }
  }

  return Array.isArray(declaredOutputs) ? declaredOutputs.length : 0;
}

export function checkContractInventory(rootDir = DEFAULT_ROOT) {
  const errors = [];
  const inventory = readJson(rootDir, INVENTORY_PATH, errors);
  if (!inventory) {
    throw new Error(`Contract inventory check FAILED:\n  - ${errors.join('\n  - ')}`);
  }
  assertExactKeys(inventory, EXPECTED_TOP_KEYS, 'inventory', errors);
  if (!nonEmptyString(inventory.inventoryVersion) || !nonEmptyString(inventory.family)) {
    errors.push('inventoryVersion and family must be nonempty strings');
  }

  const pkg = readJson(rootDir, 'package.json', errors);
  const lock = readJson(rootDir, 'package-lock.json', errors);

  const generatorSource = checkGeneratorAndRuntime(rootDir, inventory, pkg, lock, errors);
  checkTooling(rootDir, inventory, pkg, lock, generatorSource ?? null, errors);
  const provSummary = checkProvenanceAndInputs(rootDir, inventory, errors);
  const outputsCount = checkOutputsAndOwnership(rootDir, inventory, errors);

  if (errors.length > 0) {
    throw new Error(
      `Contract inventory check FAILED (${errors.length}):\n  - ${errors.join('\n  - ')}`,
    );
  }

  return {
    generator: inventory.generator.path,
    sourceSha: provSummary.sourceSha,
    inputsCount: provSummary.inputsCount,
    outputsCount,
  };
}

const isEntrypoint =
  process.argv[1] &&
  pathToFileURL(realpathSync(process.argv[1])).href ===
    pathToFileURL(realpathSync(new URL(import.meta.url))).href;

if (isEntrypoint) {
  try {
    const summary = checkContractInventory();
    console.log(
      `Contract inventory OK: ${summary.generator} @ ${summary.sourceSha.slice(0, 12)} ` +
        `(${summary.inputsCount} inputs -> ${summary.outputsCount} declared outputs).`,
    );
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
}
