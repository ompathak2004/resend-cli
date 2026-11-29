import {
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const REPO_ROOT = resolve(__dirname, '..', '..');
const ENGINE_DIR = join(REPO_ROOT, 'src', 'engine');

const BANNED_PACKAGES = [
  'commander',
  '@commander-js/extra-typings',
  '@clack/prompts',
  'picocolors',
  'resend',
];

const BANNED_NODE_MODULES = [
  'fs',
  'http',
  'https',
  'net',
  'dns',
  'child_process',
  'module',
];

const BANNED_TEXT = ['process.env', 'process.exit', 'console.'];

const BANNED_PATTERNS: Array<[RegExp, string]> = [
  [/\bprocess\s*\?\.\s*[[\w]/, 'process?.'],
  [/\bprocess\s*\[/, 'process['],
  [/\bconsole\s*\?\.\s*[[\w]/, 'console?.'],
  [/\bconsole\s*\[/, 'console['],
];

const BANNED_SOURCE_DIRS = ['src/commands', 'src/lib'];

const SPECIFIER_PATTERN =
  /(?:\bfrom\s*|\bimport\s+)['"]([^'"]+)['"]|\b(?:import|require)\s*\(\s*(['"`])([^'"`]+)\2/g;

const SOURCE_EXTENSIONS = /\.(?:ts|tsx|mts|cts|js|jsx|mjs|cjs)$/;

const isBannedSpecifier = (
  specifier: string,
  file: string,
  srcRoot: string,
): string | undefined => {
  const bare = specifier.replace(/^node:/, '');
  const root = bare.split('/')[0];
  if (
    BANNED_NODE_MODULES.includes(root) ||
    BANNED_NODE_MODULES.includes(bare)
  ) {
    return `imports ${specifier}`;
  }
  for (const pkg of BANNED_PACKAGES) {
    if (specifier === pkg || specifier.startsWith(`${pkg}/`)) {
      return `imports ${specifier}`;
    }
  }
  const normalized = specifier.replace(/\\/g, '/');
  for (const dir of BANNED_SOURCE_DIRS) {
    if (normalized === dir || normalized.startsWith(`${dir}/`)) {
      return `imports ${specifier}`;
    }
  }
  if (specifier.startsWith('.')) {
    const target = relative(srcRoot, resolve(dirname(file), specifier))
      .split(sep)
      .join('/');
    for (const dir of ['commands', 'lib']) {
      if (target === dir || target.startsWith(`${dir}/`)) {
        return `imports ${specifier} (src/${dir})`;
      }
    }
  }
  return undefined;
};

const findViolations = (
  source: string,
  file: string,
  srcRoot: string,
): string[] => {
  const found: string[] = [];
  for (const match of source.matchAll(SPECIFIER_PATTERN)) {
    const problem = isBannedSpecifier(match[1] ?? match[3], file, srcRoot);
    if (problem) {
      found.push(problem);
    }
  }
  for (const text of BANNED_TEXT) {
    if (source.includes(text)) {
      found.push(`contains ${text}`);
    }
  }
  for (const [pattern, label] of BANNED_PATTERNS) {
    if (pattern.test(source)) {
      found.push(`contains ${label}`);
    }
  }
  return found;
};

const listSourceFiles = (dir: string): string[] => {
  const files: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...listSourceFiles(full));
    } else if (SOURCE_EXTENSIONS.test(entry.name)) {
      files.push(full);
    }
  }
  return files;
};

const scanEngine = (engineDir: string): string[] => {
  const srcRoot = dirname(engineDir);
  const report: string[] = [];
  for (const file of listSourceFiles(engineDir)) {
    const source = readFileSync(file, 'utf-8');
    for (const problem of findViolations(source, file, srcRoot)) {
      report.push(`${relative(srcRoot, file)}: ${problem}`);
    }
  }
  return report;
};

describe('engine purity', () => {
  it('src/engine has no CLI, Node I/O, env, exit, or console use', () => {
    expect(listSourceFiles(ENGINE_DIR).length).toBeGreaterThan(0);
    expect(scanEngine(ENGINE_DIR)).toEqual([]);
  });

  describe('detects planted violations', () => {
    const file = join(REPO_ROOT, 'src', 'engine', 'model', 'planted.ts');
    const srcRoot = join(REPO_ROOT, 'src');
    const check = (source: string) => findViolations(source, file, srcRoot);

    it.each([
      "import { Command } from 'commander';",
      "import { Command } from '@commander-js/extra-typings';",
      "import * as p from '@clack/prompts';",
      "import pc from 'picocolors';",
      "import { Resend } from 'resend';",
      "import type { X } from 'resend/build';",
      "import { readFileSync } from 'node:fs';",
      "import { readFile } from 'fs/promises';",
      "import { readFile } from 'node:fs/promises';",
      "import http from 'http';",
      "import https from 'node:https';",
      "import net from 'node:net';",
      "import { lookup } from 'dns';",
      "import { lookup } from 'node:dns/promises';",
      "import { spawn } from 'child_process';",
      "const fs = require('node:fs');",
      "const fs = await import('fs');",
      "export { x } from 'node:http';",
      "import 'node:net';",
      "import { getConfigDir } from '../../lib/config';",
      "import { createTemplateCommand } from '../../commands/templates/create';",
      "import { x } from 'src/lib/output';",
      'const key = process.env.CEREBRAS_API_KEY;',
      'process.exit(1);',
      "console.log('hi');",
      "console.error('hi');",
      'const key = process?.env?.KEY;',
      "const key = process['env'].KEY;",
      "process['exit'](1);",
      "console['log']('hi');",
      'const fs = await import(`node:fs`);',
      'const net = require(`net`);',
      "import { createRequire } from 'module';",
      "import { createRequire } from 'node:module';",
      "const m = await import('node:module');",
    ])('flags %s', (source) => {
      expect(check(source)).not.toEqual([]);
    });

    it.each([
      "import { createHash } from 'node:crypto';",
      "import type { Store } from '../types';",
      "import { render } from 'react-email';",
      "import { renderToStaticMarkup } from 'react-dom/server';",
      "import { x } from './lib-helpers';",
      "const resendName = 'resend';",
      "import { x } from './module';",
      "const label = 'process step';",
      'const processed = items?.length;',
    ])('allows %s', (source) => {
      expect(check(source)).toEqual([]);
    });
  });

  describe('scans a planted engine tree', () => {
    let root: string;

    beforeEach(() => {
      root = join(
        tmpdir(),
        `purity-test-${Date.now()}-${Math.random().toString(36).slice(2)}`,
      );
      mkdirSync(join(root, 'src', 'engine', 'render'), { recursive: true });
      mkdirSync(join(root, 'src', 'lib'), { recursive: true });
      writeFileSync(
        join(root, 'src', 'engine', 'index.ts'),
        'export const ok = 1;\n',
      );
    });

    afterEach(() => {
      rmSync(root, { recursive: true, force: true });
    });

    it('passes a clean tree', () => {
      expect(scanEngine(join(root, 'src', 'engine'))).toEqual([]);
    });

    it('fails on a planted .ts violation', () => {
      writeFileSync(
        join(root, 'src', 'engine', 'bad.ts'),
        "import { readFileSync } from 'node:fs';\n",
      );
      expect(scanEngine(join(root, 'src', 'engine'))).toEqual([
        `engine${sep}bad.ts: imports node:fs`,
      ]);
    });

    it('fails on a planted .tsx violation', () => {
      writeFileSync(
        join(root, 'src', 'engine', 'render', 'bad.tsx'),
        "import { x } from '../../lib/config';\nexport const A = () => <p>{process.env.X}</p>;\n",
      );
      const report = scanEngine(join(root, 'src', 'engine'));
      expect(report).toHaveLength(2);
      expect(report[0]).toContain('imports ../../lib/config (src/lib)');
      expect(report[1]).toContain('contains process.env');
    });
  });
});
