import type { AstPatch, EmailAst, PatchOp, WireAst, WireBlock } from '../types';
import {
  BLOCK_TYPES,
  fromWire,
  ITEM_FIELDS,
  PATCH_OPS,
  toWire,
  WIRE_FIELDS,
  WIRE_VARIANTS,
} from './schema';

export const MAX_PATCH_OPS = 12;

export const PATCH_BLOCK_FIELDS = [
  'why',
  'variant',
  'align',
  'title',
  'text',
  'note',
  'href',
  'src',
  'alt',
] as const;

export type PatchTarget =
  | { kind: 'root'; field: 'subject' | 'preheader' }
  | { kind: 'block'; index: number }
  | { kind: 'field'; index: number; field: string }
  | { kind: 'item'; index: number; item: number; field: string };

export type PatchResult =
  | { ok: true; ast: EmailAst; changed: string[] }
  | { ok: false; reason: string };

const ROOT_PATH = /^\/(subject|preheader)$/;
const BLOCK_PATH = /^\/blocks\/(\d{1,2})$/;
const FIELD_PATH = /^\/blocks\/(\d{1,2})\/([a-z]+)$/;
const ITEM_PATH = /^\/blocks\/(\d{1,2})\/items\/(\d{1,2})\/([a-z]+)$/;

export const parsePatchPath = (path: string): PatchTarget | null => {
  const root = ROOT_PATH.exec(path);
  if (root) {
    return { kind: 'root', field: root[1] as 'subject' | 'preheader' };
  }
  const block = BLOCK_PATH.exec(path);
  if (block) {
    return { kind: 'block', index: Number(block[1]) };
  }
  const field = FIELD_PATH.exec(path);
  if (field) {
    if (!(PATCH_BLOCK_FIELDS as readonly string[]).includes(field[2])) {
      return null;
    }
    return { kind: 'field', index: Number(field[1]), field: field[2] };
  }
  const item = ITEM_PATH.exec(path);
  if (item) {
    if (!(ITEM_FIELDS as readonly string[]).includes(item[3])) {
      return null;
    }
    return {
      kind: 'item',
      index: Number(item[1]),
      item: Number(item[2]),
      field: item[3],
    };
  }
  return null;
};

const isWireBlock = (value: unknown): value is WireBlock => {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    return false;
  }
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record);
  if (
    keys.length !== WIRE_FIELDS.length ||
    !WIRE_FIELDS.every((key) => key in record)
  ) {
    return false;
  }
  if (!(BLOCK_TYPES as readonly unknown[]).includes(record.type)) {
    return false;
  }
  if (!(WIRE_VARIANTS as readonly unknown[]).includes(record.variant)) {
    return false;
  }
  if (record.align !== 'left' && record.align !== 'center') {
    return false;
  }
  for (const key of ['why', 'title', 'text', 'note', 'href', 'src', 'alt']) {
    if (typeof record[key] !== 'string') {
      return false;
    }
  }
  return (
    Array.isArray(record.items) &&
    record.items.every(
      (item) =>
        item !== null &&
        typeof item === 'object' &&
        ITEM_FIELDS.every(
          (key) => typeof (item as Record<string, unknown>)[key] === 'string',
        ),
    )
  );
};

const validValue = (field: string, value: string): boolean => {
  if (field === 'variant') {
    return (WIRE_VARIANTS as readonly string[]).includes(value);
  }
  if (field === 'align') {
    return value === 'left' || value === 'center';
  }
  return true;
};

interface Slot {
  id: number;
  block: WireBlock;
  removed: boolean;
}

const fail = (reason: string): PatchResult => ({ ok: false, reason });

const checkOp = (op: PatchOp, length: number): string | null => {
  if (!(PATCH_OPS as readonly string[]).includes(op.op)) {
    return `Unknown op "${op.op}".`;
  }
  const target = parsePatchPath(op.path);
  if (!target) {
    return `Path "${op.path}" is not allowed.`;
  }
  if (target.kind !== 'root') {
    const limit = op.op === 'add' ? length : length - 1;
    if (target.index > limit) {
      return `Path "${op.path}" is out of range.`;
    }
  }
  if (op.op === 'replace') {
    if (target.kind === 'block') {
      return op.blocks.length === 1 && isWireBlock(op.blocks[0])
        ? null
        : 'Replace of a block needs exactly one complete block.';
    }
    if (op.blocks.length !== 0) {
      return 'Replace of a field takes no blocks.';
    }
    if (target.kind === 'field' && !validValue(target.field, op.value)) {
      return `Value "${op.value}" is not valid for ${target.field}.`;
    }
    return null;
  }
  if (target.kind !== 'block') {
    return `Op "${op.op}" needs a path of the form /blocks/N.`;
  }
  if (op.op === 'add') {
    return op.blocks.length === 1 && isWireBlock(op.blocks[0])
      ? null
      : 'Add needs exactly one complete block.';
  }
  if (op.blocks.length !== 0) {
    return `Op "${op.op}" takes no blocks.`;
  }
  if (op.op === 'move') {
    const from = parsePatchPath(op.from);
    if (!from || from.kind !== 'block' || from.index > length - 1) {
      return `Move source "${op.from}" is not allowed.`;
    }
  }
  return null;
};

const ORDER: Record<PatchOp['op'], number> = {
  replace: 0,
  remove: 1,
  move: 2,
  add: 3,
};

const copyBlock = (block: WireBlock): WireBlock => ({
  ...block,
  items: block.items.map((item) => ({ ...item })),
});

const positionOf = (slots: Slot[], id: number): number => {
  const index = slots.findIndex((slot) => slot.id === id);
  return index === -1 ? slots.length : index;
};

export const isPatchOp = (value: unknown): value is PatchOp => {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    return false;
  }
  const record = value as Record<string, unknown>;
  return (
    (PATCH_OPS as readonly unknown[]).includes(record.op) &&
    typeof record.path === 'string' &&
    typeof record.from === 'string' &&
    typeof record.value === 'string' &&
    Array.isArray(record.blocks)
  );
};

export const isAstPatch = (value: unknown): value is AstPatch => {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    return false;
  }
  const record = value as Record<string, unknown>;
  return (
    typeof record.message === 'string' &&
    Array.isArray(record.ops) &&
    record.ops.every(isPatchOp)
  );
};

export const applyPatch = (ast: EmailAst, patch: AstPatch): PatchResult => {
  if (!isAstPatch(patch)) {
    return fail('The patch does not match the ast_patch schema.');
  }
  if (patch.ops.length > MAX_PATCH_OPS) {
    return fail(`The patch has more than ${MAX_PATCH_OPS} ops.`);
  }
  const wire: WireAst = toWire(ast);
  const length = wire.blocks.length;
  for (const op of patch.ops) {
    const problem = checkOp(op, length);
    if (problem) {
      return fail(problem);
    }
  }
  let slots: Slot[] = wire.blocks.map((block, id) => ({
    id,
    block: copyBlock(block),
    removed: false,
  }));
  const root = { subject: wire.subject, preheader: wire.preheader };
  const touched = new Set<number>();
  const changed: string[] = [];
  const sorted = patch.ops
    .map((op, order) => ({ op, order }))
    .sort((a, b) => ORDER[a.op.op] - ORDER[b.op.op] || a.order - b.order);

  for (const { op } of sorted) {
    const target = parsePatchPath(op.path) as PatchTarget;
    if (op.op === 'replace') {
      if (target.kind === 'root') {
        root[target.field] = op.value;
      } else {
        const slot = slots.find((entry) => entry.id === target.index);
        if (!slot) {
          return fail(`Path "${op.path}" is out of range.`);
        }
        if (target.kind === 'block') {
          slot.block = copyBlock(op.blocks[0]);
        } else if (target.kind === 'field') {
          (slot.block as unknown as Record<string, string>)[target.field] =
            op.value;
        } else {
          const item = slot.block.items[target.item];
          if (!item) {
            return fail(`Path "${op.path}" is out of range.`);
          }
          (item as unknown as Record<string, string>)[target.field] = op.value;
        }
      }
      changed.push(op.path);
      continue;
    }
    const index = (target as { index: number }).index;
    if (op.op === 'remove') {
      const slot = slots.find((entry) => entry.id === index);
      if (!slot || touched.has(index)) {
        return fail(`Block ${index} is changed by two ops.`);
      }
      touched.add(index);
      slot.removed = true;
      changed.push(op.path);
      continue;
    }
    if (op.op === 'move') {
      const source = (parsePatchPath(op.from) as { index: number }).index;
      if (touched.has(source) || source === index) {
        return fail(`Block ${source} cannot be moved.`);
      }
      touched.add(source);
      const slot = slots.find((entry) => entry.id === source) as Slot;
      slots = slots.filter((entry) => entry.id !== source);
      slots.splice(positionOf(slots, index), 0, slot);
      changed.push(op.from, op.path);
      continue;
    }
    slots.splice(positionOf(slots, index), 0, {
      id: -1,
      block: copyBlock(op.blocks[0]),
      removed: false,
    });
    changed.push(op.path);
  }

  const next: WireAst = {
    rationale: wire.rationale,
    subject: root.subject,
    preheader: root.preheader,
    blocks: slots.filter((slot) => !slot.removed).map((slot) => slot.block),
  };
  const rebuilt = fromWire(next, { type: ast.type, variables: [] });
  return {
    ok: true,
    ast: {
      ...rebuilt,
      variables: ast.variables.map((entry) => ({ ...entry })),
    },
    changed,
  };
};
