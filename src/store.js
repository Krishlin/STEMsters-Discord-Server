import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { compileRules } from './matcher.js';

// Holds the alert rules, validates every change, and saves them to disk so edits made
// with /alerts survive a restart.
//
// On first start there is no saved file, so the store is seeded from `seedRules`
// (the optional config.json). After the first change the saved file is the source of
// truth and config.json is ignored.
export function createStore({ path, seedRules = [] }) {
  let raw;
  let source;
  if (path && existsSync(path)) {
    try {
      raw = JSON.parse(readFileSync(path, 'utf8')).rules;
    } catch (err) {
      throw new Error(`Could not read saved rules at ${path}: ${err.message}`);
    }
    source = 'saved rules';
  } else {
    raw = structuredClone(seedRules);
    source = seedRules.length ? 'config.json' : 'empty';
  }
  let compiled = compileRules({ rules: raw }); // throws on bad data, so problems show at startup

  const save = () => {
    if (!path) return;
    mkdirSync(dirname(path), { recursive: true });
    const tmp = `${path}.tmp`;
    writeFileSync(tmp, `${JSON.stringify({ rules: raw }, null, 2)}\n`);
    renameSync(tmp, path); // atomic: a crash mid-write can't leave a half-written file
  };

  return {
    source,
    path,
    list: () => structuredClone(raw),
    compiled: () => compiled,

    // Applies `fn` to a copy of the rules. Only if the result is valid is it kept and saved,
    // so a bad edit (for example removing the last person from a rule) changes nothing.
    mutate(fn) {
      const next = structuredClone(raw);
      const result = fn(next);
      const names = next.map((r) => r.name?.trim().toLowerCase()).filter(Boolean);
      if (new Set(names).size !== names.length) throw new Error('Two rules would have the same name.');
      const nextCompiled = compileRules({ rules: next });
      raw = next;
      compiled = nextCompiled;
      save();
      return result;
    },
  };
}
