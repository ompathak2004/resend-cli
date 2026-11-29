import { toWire } from '../ast/schema';
import type { EmailAst, Issue } from '../types';
import { escapeTags, section, sectionJson, wireJson } from './wrap';

export const PATCH_RULES = `# Patch format
Return {"message":"","ops":[...]}. Each op has all 5 fields: op, path, from, value, blocks.
- replace a string field: path such as /subject, /blocks/2/text, /blocks/4/items/0/title. Put the new string in value. from is "". blocks is [].
- replace a whole block: path /blocks/N. Put one complete block in blocks. value is "". from is "".
- add: path /blocks/N. Code inserts the one block in blocks before block N. Use N = the number of blocks to add at the end.
- remove: path /blocks/N. value is "", from is "", blocks is [].
- move: from /blocks/A, path /blocks/B. Code moves block A to position B.
All indexes refer to the email as it is given below, before any change. At most 12 ops.
If you cannot make the change with these fields, return "ops": [] and say why in message.`;

export const REPAIR_PATCH_LAST_LINE =
  'Fix only the listed errors. Change nothing else. Return the patch.';
export const REPAIR_REWRITE_LAST_LINE =
  'Return the complete corrected email as one JSON object. Keep all content that has no error.';

export const REPAIR_MAX_ISSUES = 12;
export const LINK_RULES = ['A06', 'A07', 'A09'];

const PHASE_ORDER = ['S', 'A', 'R', 'L'];

const phaseOf = (rule: string): number => {
  const index = PHASE_ORDER.indexOf(rule[0]);
  return index === -1 ? PHASE_ORDER.length : index;
};

export const repairIssues = (issues: Issue[]): Issue[] =>
  issues
    .filter((entry) => entry.severity === 'error' || entry.severity === 'warn')
    .map((entry, order) => ({ entry, order }))
    .sort(
      (a, b) =>
        (a.entry.severity === 'error' ? 0 : 1) -
          (b.entry.severity === 'error' ? 0 : 1) ||
        phaseOf(a.entry.rule) - phaseOf(b.entry.rule) ||
        a.entry.path.localeCompare(b.entry.path) ||
        a.order - b.order,
    )
    .slice(0, REPAIR_MAX_ISSUES)
    .map(({ entry }) => entry);

export interface RepairUserInput {
  ast: EmailAst;
  issues: Issue[];
  allowedUrls: string[];
  variables: string[];
  round: 1 | 2;
}

export const emailSection = (ast: EmailAst): string =>
  section('email', escapeTags(wireJson(toWire(ast))));

export const buildRepairUser = (input: RepairUserInput): string => {
  const errors = input.issues.map((entry) => ({
    message: entry.message,
    path: entry.path,
    rule: entry.rule,
  }));
  const lines: string[] = [];
  if (input.round === 1) {
    lines.push(PATCH_RULES);
  }
  lines.push(emailSection(input.ast), section('errors', sectionJson(errors)));
  if (input.issues.some((entry) => LINK_RULES.includes(entry.rule))) {
    lines.push(
      section('allowed_urls', sectionJson(input.allowedUrls)),
      section('variables', sectionJson([...input.variables].sort())),
    );
  }
  lines.push(
    input.round === 1 ? REPAIR_PATCH_LAST_LINE : REPAIR_REWRITE_LAST_LINE,
  );
  return lines.join('\n');
};
