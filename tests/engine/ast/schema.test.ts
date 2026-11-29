import { describe, expect, it } from 'vitest';
import {
  EMAIL_AST_SCHEMA,
  FORBIDDEN_SCHEMA_KEYWORDS,
  fromWire,
  STRICT_SCHEMA_LIMITS,
  schemaCharCount,
  schemaStats,
  toWire,
} from '../../../src/engine/ast/schema';
import {
  checkShape,
  parseEmailAst,
  parseWireAst,
} from '../../../src/engine/ast/validate';
import type { AutoFix, WireAst } from '../../../src/engine/types';
import { FIXTURE_ASTS } from '../render/asts';

describe('strict JSON schema for Cerebras', () => {
  const stats = schemaStats(EMAIL_AST_SCHEMA);

  it('counts 284 characters as the Cerebras rule defines them', () => {
    expect(schemaCharCount(EMAIL_AST_SCHEMA)).toBe(284);
    expect(stats.characters).toBeLessThanOrEqual(
      STRICT_SCHEMA_LIMITS.testCharacters,
    );
  });

  it('stays inside the strict-mode limits', () => {
    expect(stats.depth).toBeLessThanOrEqual(STRICT_SCHEMA_LIMITS.depth);
    expect(stats.objectProperties).toBeLessThanOrEqual(
      STRICT_SCHEMA_LIMITS.objectProperties,
    );
    expect(stats.enumValues).toBeLessThanOrEqual(
      STRICT_SCHEMA_LIMITS.enumValues,
    );
    expect(stats.forbidden).toEqual([]);
    expect(stats.arraysWithoutItems).toEqual([]);
    expect(stats.recursiveRefs).toEqual([]);
    expect(stats.externalRefs).toEqual([]);
    expect(stats.depth).toBe(5);
    expect(stats.enumValues).toBe(32);
  });

  it('uses no forbidden keyword anywhere in the JSON text', () => {
    const json = JSON.stringify(EMAIL_AST_SCHEMA);
    for (const keyword of FORBIDDEN_SCHEMA_KEYWORDS) {
      expect(json).not.toContain(`"${keyword}":`);
    }
    expect(json).not.toContain('"nullable":true');
  });

  it('detects planted violations', () => {
    const planted = {
      type: 'object',
      properties: {
        a: { type: 'string', pattern: '^x$' },
        b: { type: 'array' },
        c: { oneOf: [{ type: 'string' }] },
        d: { $ref: '#/$defs/node' },
        e: { $ref: 'https://example.com/schema' },
        f: { type: 'string', nullable: true },
      },
      $defs: {
        node: {
          type: 'object',
          properties: { child: { $ref: '#/$defs/node' } },
        },
      },
    };
    const result = schemaStats(planted);
    expect(result.forbidden).toEqual(
      expect.arrayContaining([
        '/properties/a/pattern',
        '/properties/c/oneOf',
        '/properties/f/nullable',
      ]),
    );
    expect(result.arraysWithoutItems).toEqual(['/properties/b']);
    expect(result.recursiveRefs.length).toBeGreaterThan(0);
    expect(result.externalRefs).toEqual(['/properties/e']);
  });

  it('measures nesting depth through references', () => {
    let schema: Record<string, unknown> = { type: 'string' };
    for (let level = 0; level < 11; level += 1) {
      schema = { type: 'object', properties: { x: schema } };
    }
    expect(schemaStats(schema).depth).toBeGreaterThan(
      STRICT_SCHEMA_LIMITS.depth,
    );
  });
});

describe('wire and stored forms', () => {
  it('round-trips every fixture through toWire and fromWire', () => {
    for (const ast of Object.values(FIXTURE_ASTS)) {
      const wire = toWire(ast);
      expect(checkShape(wire, 'wire')).toEqual([]);
      const back = fromWire(wire, {
        type: ast.type,
        variables: ast.variables.map((variable) => ({
          key: variable.key,
          type: variable.type,
          fallback:
            variable.fallbackValue === undefined
              ? ''
              : String(variable.fallbackValue),
        })),
      });
      expect(back).toEqual(ast);
    }
  });

  it('drops fields that a block type does not use and records F08', () => {
    const wire = toWire(FIXTURE_ASTS.password_reset);
    wire.blocks[0].title = 'stray';
    const fixes: AutoFix[] = [];
    const ast = fromWire(
      wire,
      { type: 'password_reset', variables: [] },
      [],
      fixes,
    );
    expect(ast.blocks[0]).toEqual({
      type: 'header',
      why: wire.blocks[0].why,
      align: 'left',
    });
    expect(fixes).toEqual([
      expect.objectContaining({ path: '/blocks/0/title', rule: 'F08' }),
    ]);
  });

  it('lets a --var flag win over the plan variable', () => {
    const wire: WireAst = toWire(FIXTURE_ASTS.otp);
    const ast = fromWire(
      wire,
      {
        type: 'otp',
        variables: [{ key: 'expiry_minutes', type: 'number', fallback: '10' }],
      },
      [{ key: 'expiry_minutes', type: 'number', fallbackValue: 5 }],
    );
    expect(ast.variables).toEqual([
      { key: 'expiry_minutes', type: 'number', fallbackValue: 5 },
    ]);
  });

  it('S01: parses JSON and rejects missing or extra keys', () => {
    expect(parseWireAst('{').issues[0].rule).toBe('S01');
    const wire = toWire(FIXTURE_ASTS.otp) as unknown as Record<string, unknown>;
    wire.extra = 1;
    const result = parseWireAst(JSON.stringify(wire));
    expect(result.value).toBeUndefined();
    expect(result.issues).toEqual([
      expect.objectContaining({ rule: 'S01', path: '/extra' }),
    ]);
    const stored = parseEmailAst(JSON.stringify(FIXTURE_ASTS.otp));
    expect(stored.issues).toEqual([]);
    expect(stored.value).toEqual(FIXTURE_ASTS.otp);
    const broken = JSON.parse(JSON.stringify(FIXTURE_ASTS.otp));
    delete broken.blocks[1].text;
    expect(parseEmailAst(JSON.stringify(broken)).issues).toEqual([
      expect.objectContaining({ rule: 'S01', path: '/blocks/1/text' }),
    ]);
  });
});
