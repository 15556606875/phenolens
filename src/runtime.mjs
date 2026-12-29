import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PhenoEngine } from './engine.mjs';
import { SAMPLES } from './samples.mjs';

export const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export function loadOntologyBundle(rootDir = ROOT_DIR) {
  return JSON.parse(fs.readFileSync(path.join(rootDir, 'data', 'ontology.json'), 'utf8'));
}

export function loadCoreTerms(rootDir = ROOT_DIR) {
  return JSON.parse(fs.readFileSync(path.join(rootDir, 'data', 'core-terms.json'), 'utf8'));
}

export function createRuntime(rootDir = ROOT_DIR) {
  const ontology = loadOntologyBundle(rootDir);
  const coreTerms = loadCoreTerms(rootDir);
  const engine = new PhenoEngine(ontology, coreTerms);
  return { engine, ontology, coreTerms, samples: SAMPLES };
}
