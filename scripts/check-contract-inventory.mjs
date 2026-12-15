#!/usr/bin/env node
// Offline check for the declared Website contract generator inventory (W448-1).
// Verifies pinned generator, Node/npm constraints, locked tooling, provenance SHA,
// schema inputs, and every declared TypeScript, JavaScript, and declaration output.
import { existsSync, readFileSync, readdirSync, realpathSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const DEFAULT_ROOT = new URL('..', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
const INVENTORY_PATH = 'contracts/GENERATED_INVENTORY.json';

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

export function checkContractInventory(rootDir = DEFAULT_ROOT) {
  const errors = [];
  const inventory = readJson(rootDir, INVENTORY_PATH, errors);
  if (!inventory) {
    throw new Error(`Contract inventory check FAILED:\n  - ${errors.join('\n  - ')}`);
  }

  const generatorPath = inventory.generator?.path;
  if (typeof generatorPath !== 'string' || !generatorPath) {
    errors.push('inventory.generator.path must be a nonempty string');
  } else {
    assertNonEmptyFile(rootDir, generatorPath, 'contract generator', errors);
  }

  const pkg = readJson(rootDir, 'package.json', errors);
  const lock = readJson(rootDir, 'package-lock.json', errors);
  const nvmrc = readText(rootDir, '.nvmrc', errors);

  if (pkg) {
    const genScriptName = inventory.generator?.packageScript;
    if (pkg.scripts?.[genScriptName] !== inventory.generator?.scriptCommand) {
      errors.push(
        `package.json scripts["${genScriptName}"] mismatch: expected "${inventory.generator?.scriptCommand}", got "${pkg.scripts?.[genScriptName]}"`,
      );
    }
    if (pkg.scripts?.['contracts:inventory'] !== 'node scripts/check-contract-inventory.mjs') {
      errors.push(
        'package.json scripts["contracts:inventory"] must invoke check-contract-inventory.mjs',
      );
    }
    if (pkg.engines?.node !== inventory.runtimeConstraints?.enginesNode) {
      errors.push(
        `package.json engines.node mismatch: expected "${inventory.runtimeConstraints?.enginesNode}", got "${pkg.engines?.node}"`,
      );
    }
  }

  if (nvmrc !== null && nvmrc.trim() !== inventory.runtimeConstraints?.nvmrc) {
    errors.push(
      `.nvmrc mismatch: expected "${inventory.runtimeConstraints?.nvmrc}", got "${nvmrc.trim()}"`,
    );
  }

  if (lock) {
    if (lock.lockfileVersion !== inventory.runtimeConstraints?.lockfileVersion) {
      errors.push(
        `package-lock.json lockfileVersion mismatch: expected ${inventory.runtimeConstraints?.lockfileVersion}, got ${lock.lockfileVersion}`,
      );
    }
  }

  for (const section of ['dependencies', 'devDependencies']) {
    const pinned = inventory.tooling?.[section] ?? {};
    for (const [name, version] of Object.entries(pinned)) {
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

  const provenanceFile = inventory.provenance?.provenanceFile ?? 'contracts/PROVENANCE.json';
  const provenance = readJson(rootDir, provenanceFile, errors);
  if (provenance) {
    for (const field of ['sourceRepository', 'sourcePath', 'contractVersion', 'sourceSha']) {
      if (provenance[field] !== inventory.provenance?.[field]) {
        errors.push(
          `${provenanceFile} ${field} mismatch: expected "${inventory.provenance?.[field]}", got "${provenance[field]}"`,
        );
      }
    }
  }

  const schemaDir = inventory.provenance?.schemaDirectory ?? 'contracts/v1/schemas';
  const expectedInputs = [...(inventory.provenance?.inputs ?? [])].sort();
  const actualInputs = sortedDirFiles(join(rootDir, schemaDir));
  if (!actualInputs) {
    errors.push(`missing schema directory: ${schemaDir}`);
  } else {
    for (const name of expectedInputs) {
      if (!actualInputs.includes(name))
        errors.push(`missing declared input schema: ${schemaDir}/${name}`);
    }
    for (const name of actualInputs) {
      if (!expectedInputs.includes(name))
        errors.push(`undeclared input schema in ${schemaDir}: ${name}`);
    }
  }

  const outputDir = inventory.outputDirectory ?? 'src/contracts/generated';
  const declaredOutputs = inventory.outputs ?? [];
  if (!Array.isArray(declaredOutputs) || declaredOutputs.length === 0) {
    errors.push('inventory.outputs must declare at least one generated output');
  }
  const declaredNames = new Set();
  for (const output of declaredOutputs) {
    if (typeof output?.path !== 'string' || !output.path.startsWith(`${outputDir}/`)) {
      errors.push(`declared output outside ${outputDir}: ${output?.path}`);
      continue;
    }
    const relName = output.path.slice(outputDir.length + 1);
    declaredNames.add(relName);
    assertNonEmptyFile(
      rootDir,
      output.path,
      `declared ${output.kind ?? 'generated'} output`,
      errors,
    );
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

  const prettierIgnore = readText(rootDir, '.prettierignore', errors);
  if (
    prettierIgnore !== null &&
    !prettierIgnore.split(/\r?\n/).some((line) => line.trim() === `${outputDir}/`)
  ) {
    errors.push(`.prettierignore must ignore ${outputDir}/`);
  }

  const eslintConfig = readText(rootDir, 'eslint.config.js', errors);
  if (eslintConfig !== null && !eslintConfig.includes(`'${outputDir}'`)) {
    errors.push(`eslint.config.js must ignore '${outputDir}'`);
  }

  if (errors.length > 0) {
    throw new Error(
      `Contract inventory check FAILED (${errors.length}):\n  - ${errors.join('\n  - ')}`,
    );
  }

  return {
    generator: generatorPath,
    sourceSha: inventory.provenance.sourceSha,
    inputsCount: expectedInputs.length,
    outputsCount: declaredOutputs.length,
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
