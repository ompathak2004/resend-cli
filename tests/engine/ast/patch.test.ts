import { describe, expect, it } from 'vitest';
import {
  applyPatch,
  MAX_PATCH_OPS,
  parsePatchPath,
} from '../../../src/engine/ast/patch';
import { toWireBlock } from '../../../src/engine/ast/schema';
import type { EmailAst, PatchOp } from '../../../src/engine/types';
import { FIXTURE_ASTS } from '../render/asts';

const base = (): EmailAst =>
  JSON.parse(JSON.stringify(FIXTURE_ASTS.password_reset)) as EmailAst;

const op = (
  fields: Partial<PatchOp> & Pick<PatchOp, 'op' | 'path'>,
): PatchOp => ({
  from: '',
  value: '',
  blocks: [],
  ...fields,
});

const divider = () =>
  toWireBlock({ type: 'divider', why: 'R05: a rule separates the sections' });

describe('applyPatch', () => {
  it('replaces string fields at the root, in a block, and in an item', () => {
    const result = applyPatch(base(), {
      message: '',
      ops: [
        op({ op: 'replace', path: '/subject', value: 'New subject' }),
        op({ op: 'replace', path: '/blocks/1/text', value: 'New heading' }),
        op({
          op: 'replace',
          path: '/blocks/6/items/0/title',
          value: 'Support',
        }),
      ],
    });
    expect(result.ok).toBe(true);
    if (!result.ok) {
      return;
    }
    expect(result.ast.subject).toBe('New subject');
    expect((result.ast.blocks[1] as { text: string }).text).toBe('New heading');
    expect(
      (result.ast.blocks[6] as { items: { title: string }[] }).items[0].title,
    ).toBe('Support');
    expect(result.ast.variables).toEqual(base().variables);
  });

  it('resolves indexes against the input, in the order replace, remove, move, add', () => {
    const input = base();
    const result = applyPatch(input, {
      message: '',
      ops: [
        op({ op: 'add', path: '/blocks/2', blocks: [divider()] }),
        op({ op: 'remove', path: '/blocks/4' }),
        op({ op: 'move', from: '/blocks/5', path: '/blocks/1' }),
      ],
    });
    expect(result.ok).toBe(true);
    if (!result.ok) {
      return;
    }
    expect(result.ast.blocks.map((block) => block.type)).toEqual([
      'header',
      'callout',
      'heading',
      'divider',
      'text',
      'button',
      'footer',
    ]);
    expect(result.ast.blocks).toHaveLength(input.blocks.length);
  });

  it('adds at the end with N equal to the number of blocks', () => {
    const input = base();
    const result = applyPatch(input, {
      message: '',
      ops: [
        op({
          op: 'add',
          path: `/blocks/${input.blocks.length}`,
          blocks: [divider()],
        }),
      ],
    });
    expect(result.ok && result.ast.blocks.at(-1)?.type).toBe('divider');
  });

  it.each([
    [
      'a forbidden path',
      [op({ op: 'replace', path: '/rationale', value: 'x' })],
    ],
    [
      'the items list',
      [op({ op: 'replace', path: '/blocks/6/items', value: 'x' })],
    ],
    [
      'the type field',
      [op({ op: 'replace', path: '/blocks/1/type', value: 'text' })],
    ],
    ['an index out of range', [op({ op: 'remove', path: '/blocks/40' })]],
    [
      'a bad variant',
      [op({ op: 'replace', path: '/blocks/1/variant', value: 'h9' })],
    ],
    ['add with no block', [op({ op: 'add', path: '/blocks/1' })]],
    [
      'two ops on one block',
      [
        op({ op: 'remove', path: '/blocks/2' }),
        op({ op: 'remove', path: '/blocks/2' }),
      ],
    ],
    [
      'more than 12 ops',
      Array.from({ length: MAX_PATCH_OPS + 1 }, () =>
        op({ op: 'replace', path: '/subject', value: 'x' }),
      ),
    ],
  ])('rejects %s', (_name, ops) => {
    expect(applyPatch(base(), { message: '', ops }).ok).toBe(false);
  });

  it('parses the five path forms', () => {
    expect(parsePatchPath('/preheader')).toEqual({
      kind: 'root',
      field: 'preheader',
    });
    expect(parsePatchPath('/blocks/3')).toEqual({ kind: 'block', index: 3 });
    expect(parsePatchPath('/blocks/3/href')).toEqual({
      kind: 'field',
      index: 3,
      field: 'href',
    });
    expect(parsePatchPath('/blocks/3/items/1/text')).toEqual({
      kind: 'item',
      index: 3,
      item: 1,
      field: 'text',
    });
    expect(parsePatchPath('/schemaVersion')).toBeNull();
    expect(parsePatchPath('/variables')).toBeNull();
  });
});
