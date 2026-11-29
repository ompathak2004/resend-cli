import { parseInline, stripInline } from '../ast/inline';
import { brandHostname } from '../ast/links';
import type { AstContext } from '../ast/types';
import { findPlaceholders } from '../ast/variables';
import type { AutoFix, Block, EmailAst, Issue, Item } from '../types';
import {
  actionSlotIndex,
  EXTRA_BLOCK_TYPES,
  MAX_EXTRA_BLOCKS,
  matchSlots,
  RECIPES,
} from './recipes';
import {
  ACTION_VERBS,
  DEADLINE_PATTERN,
  DESIGN_RULES,
  EXPIRY_PATTERN,
  IGNORE_PATTERN,
  isSecretRequest,
  PASSWORD_REQUEST_PATTERN,
  PROMO_PATTERNS,
  SCARCITY_PATTERNS,
  SECURITY_TYPES,
  URGENCY_WORDS,
} from './rules';

export const PRIMARY_MAX_INDEX = 4;
export const PRIMARY_MAX_COPY_BEFORE = 350;
export const MAX_SECONDARY_LINKS = 3;
export const LONG_EMAIL_WORDS = 150;
export const LONG_PARAGRAPH_WORDS = 80;
export const MAX_AVERAGE_SENTENCE_WORDS = 20;
export const MAX_SENTENCE_WORDS = 30;
export const CENTERED_HERO_MAX = 60;
export const VAGUE_LINK_TEXT = [
  'click here',
  'here',
  'link',
  'this',
  'click',
  'more',
];

export interface CopyEntry {
  index: number;
  path: string;
  text: string;
}

const make = (
  path: string,
  rule: string,
  message: string,
  severity: Issue['severity'] = 'error',
): Issue => ({ path, rule, message, severity });

export const copyEntries = (ast: EmailAst): CopyEntry[] => {
  const entries: CopyEntry[] = [];
  const push = (index: number, field: string, text: string) => {
    if (text !== '') {
      entries.push({
        index,
        path: `/blocks/${index}/${field}`,
        text: stripInline(text),
      });
    }
  };
  ast.blocks.forEach((block, index) => {
    switch (block.type) {
      case 'hero':
        push(index, 'title', block.title);
        push(index, 'text', block.text);
        break;
      case 'heading':
      case 'text':
        push(index, 'text', block.text);
        break;
      case 'button':
        push(index, 'text', block.text);
        push(index, 'note', block.note);
        break;
      case 'image':
        push(index, 'note', block.note);
        break;
      case 'code':
        push(index, 'title', block.title);
        push(index, 'text', block.text);
        push(index, 'note', block.note);
        break;
      case 'callout':
        push(index, 'title', block.title);
        push(index, 'text', block.text);
        break;
      case 'columns':
      case 'list':
        block.items.forEach((item: Item, itemIndex: number) => {
          push(index, `items/${itemIndex}/title`, item.title);
          push(index, `items/${itemIndex}/text`, item.text);
        });
        break;
      case 'footer':
        push(index, 'text', block.text);
        break;
      default:
        break;
    }
  });
  return entries;
};

const words = (text: string): string[] =>
  text.split(/\s+/).filter((word) => /[\p{L}\p{N}{]/u.test(word));

const sentences = (text: string): string[] =>
  text
    .split(/(?<=[.!?])\s+/)
    .map((sentence) => sentence.trim())
    .filter((sentence) => sentence !== '');

const isEnglish = (language: string): boolean =>
  language.toLowerCase().startsWith('en');

const blockCopyLength = (block: Block): number => {
  switch (block.type) {
    case 'hero':
      return block.title.length + block.text.length;
    case 'heading':
    case 'text':
      return stripInline(block.text).length;
    case 'callout':
      return block.title.length + stripInline(block.text).length;
    case 'code':
      return block.title.length + block.text.length + block.note.length;
    case 'list':
    case 'columns':
      return block.items.reduce(
        (sum: number, item: Item) =>
          sum + item.title.length + stripInline(item.text).length,
        0,
      );
    default:
      return 0;
  }
};

const urgencyPattern = new RegExp(
  `\\b(${URGENCY_WORDS.map((word) => word.replace(/\s+/g, '\\s+')).join('|')})\\b`,
  'i',
);

export const inlineTexts = (block: Block): string[] => {
  switch (block.type) {
    case 'text':
    case 'callout':
    case 'footer':
      return [block.text];
    case 'list':
    case 'columns':
      return block.items.map((item: Item) => item.text);
    default:
      return [];
  }
};

const linkLabels = (ast: EmailAst): Array<{ path: string; label: string }> => {
  const labels: Array<{ path: string; label: string }> = [];
  ast.blocks.forEach((block, index) => {
    if (block.type === 'button') {
      labels.push({ path: `/blocks/${index}/text`, label: block.text });
    }
    for (const text of inlineTexts(block)) {
      for (const segment of parseInline(text).segments) {
        if (segment.kind === 'link') {
          labels.push({ path: `/blocks/${index}`, label: segment.label });
        }
      }
    }
    if (block.type === 'footer') {
      block.items.forEach((item: Item, itemIndex: number) => {
        labels.push({
          path: `/blocks/${index}/items/${itemIndex}/title`,
          label: item.title,
        });
      });
    }
  });
  return labels;
};

export const isVagueLabel = (label: string): boolean =>
  VAGUE_LINK_TEXT.includes(
    label
      .trim()
      .toLowerCase()
      .replace(/[.!:]+$/, ''),
  );

export const checkDesign = (ast: EmailAst, ctx: AstContext): Issue[] => {
  const found: Issue[] = [];
  const recipe = RECIPES[ctx.type];
  const security = SECURITY_TYPES.includes(ctx.type);
  const english = isEnglish(ctx.language);
  const copy = copyEntries(ast);
  const allCopy = [
    ast.subject,
    ast.preheader,
    ...copy.map((entry) => entry.text),
  ];

  if (ast.subject.length < 10) {
    found.push(
      make(
        '/subject',
        'R01',
        'The subject needs at least 10 characters to state the job.',
      ),
    );
  }
  if (ast.subject.length > 50) {
    found.push(
      make(
        '/subject',
        'R02',
        'The subject is longer than 50 characters; clients may cut it.',
        'warn',
      ),
    );
  }
  if (ast.preheader.trim().toLowerCase() === ast.subject.trim().toLowerCase()) {
    found.push(
      make(
        '/preheader',
        'R03',
        'The preheader must add information and not repeat the subject.',
      ),
    );
  } else if (ast.preheader.length < 40) {
    found.push(
      make(
        '/preheader',
        'R03',
        'The preheader is shorter than 40 characters.',
        'warn',
      ),
    );
  }

  const leadIndex = ast.blocks.findIndex(
    (block, index) =>
      (index === 1 || index === 2) &&
      (block.type === 'hero' || block.type === 'text'),
  );
  if (leadIndex === -1) {
    found.push(
      make(
        '/blocks',
        'R04',
        'A hero or text block with the lead message must be at index 1 or 2.',
      ),
    );
  }

  const bodyWords = copy
    .filter((entry) => ast.blocks[entry.index].type !== 'footer')
    .reduce((sum, entry) => sum + words(entry.text).length, 0);
  const hasH2 = ast.blocks.some(
    (block) =>
      block.type === 'heading' &&
      (block.variant === 'h2' ||
        (block.variant === 'h1' &&
          ast.blocks.some((other) => other.type === 'hero'))),
  );
  if (bodyWords > LONG_EMAIL_WORDS && !hasH2) {
    found.push(
      make(
        '/blocks',
        'R05',
        `The email has ${bodyWords} words and no level-2 heading.`,
        'warn',
      ),
    );
  }
  ast.blocks.forEach((block, index) => {
    if (
      block.type === 'text' &&
      words(stripInline(block.text)).length > LONG_PARAGRAPH_WORDS
    ) {
      found.push(
        make(
          `/blocks/${index}/text`,
          'R05',
          `This paragraph has more than ${LONG_PARAGRAPH_WORDS} words.`,
          'warn',
        ),
      );
    }
  });

  const buttons = ast.blocks
    .map((block, index) => ({ block, index }))
    .filter((entry) => entry.block.type === 'button');
  const primaries = buttons.filter(
    (entry) =>
      entry.block.type === 'button' && entry.block.variant === 'primary',
  );
  if (ctx.type === 'otp') {
    for (const entry of buttons) {
      found.push(
        make(
          `/blocks/${entry.index}`,
          'R09',
          'An otp email has no button: the code is the action.',
        ),
      );
    }
    const codeIndex = ast.blocks.findIndex((block) => block.type === 'code');
    if (codeIndex === -1) {
      found.push(make('/blocks', 'R12', 'An otp email needs a code block.'));
    } else if (codeIndex > 3) {
      found.push(
        make(
          `/blocks/${codeIndex}`,
          'R07',
          'The code block must be block 3 at the latest.',
        ),
      );
    }
  } else if (primaries.length !== 1) {
    found.push(
      make(
        '/blocks',
        'R09',
        `The email needs exactly one primary button; it has ${primaries.length}.`,
      ),
    );
  }
  const hrefs = buttons.map((entry) =>
    entry.block.type === 'button' ? entry.block.href : '',
  );
  hrefs.forEach((href, position) => {
    if (hrefs.indexOf(href) !== position) {
      found.push(
        make(
          `/blocks/${buttons[position].index}/href`,
          'R09',
          'Two buttons must not have the same link.',
        ),
      );
    }
  });

  const primary = primaries[0];
  if (primary && ctx.type !== 'otp') {
    const limit = Math.max(
      PRIMARY_MAX_INDEX,
      recipe ? actionSlotIndex(recipe) : 0,
    );
    const before = ast.blocks
      .slice(1, primary.index)
      .reduce((sum, block) => sum + blockCopyLength(block), 0);
    if (primary.index > limit) {
      found.push(
        make(
          `/blocks/${primary.index}`,
          'R07',
          `The primary button must be block ${limit} at the latest.`,
        ),
      );
    }
    if (before > PRIMARY_MAX_COPY_BEFORE) {
      found.push(
        make(
          `/blocks/${primary.index}`,
          'R07',
          `The primary button has ${before} characters of copy before it; the limit is ${PRIMARY_MAX_COPY_BEFORE}.`,
        ),
      );
    }
    if (primary.block.type === 'button') {
      const label = primary.block.text;
      const count = words(label).length;
      if (label.length < 2 || label.length > 28 || count < 1 || count > 4) {
        found.push(
          make(
            `/blocks/${primary.index}/text`,
            'R16',
            'The button label needs 2 to 28 characters and 1 to 4 words.',
          ),
        );
      }
      const first = label.trim().split(/\s+/)[0]?.toLowerCase() ?? '';
      if (english && !ACTION_VERBS.includes(first)) {
        found.push(
          make(
            `/blocks/${primary.index}/text`,
            'R16',
            'The button label should start with an action verb.',
            'warn',
          ),
        );
      }
      if (recipe?.primaryAction.fallbackUrl && primary.block.note === '') {
        found.push(
          make(
            `/blocks/${primary.index}/note`,
            'R21',
            'A secure-action button needs the raw-link caption in "note".',
          ),
        );
      }
    }
  }

  if (recipe) {
    const match = matchSlots(
      ast.blocks as Array<Block & { variant?: string }>,
      recipe,
    );
    for (const missing of match.missing) {
      const slot = recipe.slots[missing];
      found.push(
        make(
          '/blocks',
          'R06',
          `The recipe needs a ${slot.block} block for "${slot.role}" in this position.`,
        ),
      );
    }
    const actionIndex = ast.blocks.findIndex((_block, index) => {
      const slotIndex = match.slots[index];
      return slotIndex !== -1 && slotIndex === actionSlotIndex(recipe);
    });
    let extras = 0;
    ast.blocks.forEach((block, index) => {
      if (match.slots[index] !== -1) {
        return;
      }
      extras += 1;
      if (!EXTRA_BLOCK_TYPES.includes(block.type)) {
        found.push(
          make(
            `/blocks/${index}`,
            'R06',
            `A ${block.type} block is not in the recipe and cannot be added.`,
          ),
        );
      } else if (actionIndex === -1 || index < actionIndex) {
        found.push(
          make(
            `/blocks/${index}`,
            'R06',
            'An added block must come after the primary action.',
          ),
        );
      }
    });
    if (extras > MAX_EXTRA_BLOCKS) {
      found.push(
        make(
          '/blocks',
          'R06',
          `At most ${MAX_EXTRA_BLOCKS} blocks can be added to the recipe.`,
        ),
      );
    }
  }

  if (ctx.legalClass === 'transactional') {
    let links = 0;
    ast.blocks.forEach((block) => {
      if (block.type === 'button' && block.variant === 'secondary') {
        links += 1;
      }
      if (block.type === 'image' && block.href !== '') {
        links += 1;
      }
      if (block.type === 'columns') {
        links += block.items.filter((item: Item) => item.href !== '').length;
      }
      for (const text of inlineTexts(block)) {
        links += parseInline(text).segments.filter(
          (segment) => segment.kind === 'link',
        ).length;
      }
    });
    if (links > MAX_SECONDARY_LINKS) {
      found.push(
        make(
          '/blocks',
          'R10',
          `A transactional email has at most ${MAX_SECONDARY_LINKS} secondary links; it has ${links}.`,
        ),
      );
    }
  }

  for (const entry of linkLabels(ast)) {
    if (isVagueLabel(entry.label)) {
      found.push(
        make(
          entry.path,
          'R17',
          `The link text "${entry.label}" does not say where it goes.`,
        ),
      );
    }
  }

  const textHolds = (pattern: RegExp) =>
    allCopy.some((text) => pattern.test(text));
  if (english && recipe?.mustMention.includes('expiry')) {
    const variableExpiry = allCopy.some((text) =>
      findPlaceholders(text).some((key) => key.includes('expiry')),
    );
    if (!textHolds(EXPIRY_PATTERN) && !variableExpiry) {
      found.push(
        make('/blocks', 'R22', 'State when the link or code expires.'),
      );
    }
  }
  if (
    english &&
    recipe?.mustMention.includes('ignore') &&
    !textHolds(IGNORE_PATTERN)
  ) {
    found.push(
      make(
        '/blocks',
        'R23',
        'Tell the reader what to do if the request was not theirs.',
      ),
    );
  }
  if (security) {
    const host = brandHostname(ctx.brand);
    if (host && !allCopy.some((text) => text.toLowerCase().includes(host))) {
      found.push(
        make(
          '/blocks',
          'R25',
          `The copy does not name ${host}; the footer prints it.`,
          'info',
        ),
      );
    }
  }

  const checkSentences = (path: string, text: string) => {
    for (const sentence of sentences(text)) {
      if (english && isSecretRequest(sentence, PASSWORD_REQUEST_PATTERN)) {
        found.push(
          make(path, 'R24', 'The copy must never ask for a password.'),
        );
      }
      if (
        english &&
        DEADLINE_PATTERN.test(sentence) &&
        findPlaceholders(sentence).length === 0
      ) {
        found.push(
          make(
            path,
            'R27',
            'A deadline must use a date variable so that it is real.',
            'warn',
          ),
        );
      }
    }
    if (english && security && urgencyPattern.test(text)) {
      found.push(
        make(path, 'R26', 'Security mail must not use urgency words.'),
      );
    }
    if (security && text.includes('!')) {
      found.push(
        make(path, 'R26', 'Security mail must not use exclamation marks.'),
      );
    }
    if (english && SCARCITY_PATTERNS.some((pattern) => pattern.test(text))) {
      found.push(
        make(
          path,
          'R28',
          'The copy must not make a scarcity or "other viewers" claim.',
        ),
      );
    }
    if (
      english &&
      ctx.legalClass === 'transactional' &&
      PROMO_PATTERNS.some((pattern) => pattern.test(text))
    ) {
      found.push(
        make(
          path,
          'R33',
          'A transactional email must not promote an offer or a discount.',
        ),
      );
    }
  };
  checkSentences('/subject', ast.subject);
  checkSentences('/preheader', ast.preheader);
  for (const entry of copy) {
    checkSentences(entry.path, entry.text);
  }

  const footer = ast.blocks.find((block) => block.type === 'footer');
  if (ctx.legalClass === 'marketing') {
    if (!footer || footer.variant !== 'marketing') {
      found.push(
        make(
          '/blocks',
          'R30',
          'A marketing email needs the marketing footer with the postal address.',
        ),
      );
      found.push(
        make(
          '/blocks',
          'R31',
          'A marketing email needs the marketing footer with the unsubscribe link.',
        ),
      );
    }
  }

  ast.blocks.forEach((block, index) => {
    if (
      block.type === 'hero' &&
      block.align === 'center' &&
      block.title.length > CENTERED_HERO_MAX
    ) {
      found.push(
        make(
          `/blocks/${index}/align`,
          'R39',
          `A centred headline must have at most ${CENTERED_HERO_MAX} characters.`,
          'warn',
        ),
      );
    }
    if (
      block.type === 'callout' &&
      (block.variant === 'warning' || block.variant === 'danger') &&
      block.title === ''
    ) {
      found.push(
        make(
          `/blocks/${index}/title`,
          'R43',
          'A warning callout needs a title that says what is wrong.',
        ),
      );
    }
  });

  const levels: number[] = [];
  ast.blocks.forEach((block) => {
    if (block.type === 'hero') {
      levels.push(1);
    }
    if (block.type === 'heading' && /^h[123]$/.test(block.variant)) {
      const level = Number(block.variant.slice(1));
      levels.push(
        level === 1 && ast.blocks.some((other) => other.type === 'hero')
          ? 2
          : level,
      );
    }
  });
  const ones = levels.filter((level) => level === 1).length;
  const jump = levels.some(
    (level, index) => index > 0 && level > levels[index - 1] + 1,
  );
  if (ones !== 1 || jump) {
    found.push(
      make(
        '/blocks',
        'R42',
        'The email needs exactly one level-1 heading and no jump of more than one level.',
      ),
    );
  }

  const counts = copy
    .filter(
      (entry) =>
        ast.blocks[entry.index].type === 'text' ||
        ast.blocks[entry.index].type === 'hero' ||
        ast.blocks[entry.index].type === 'callout',
    )
    .flatMap((entry) => sentences(entry.text))
    .map((sentence) => words(sentence).length);
  if (counts.length > 0) {
    const average =
      counts.reduce((sum, value) => sum + value, 0) / counts.length;
    if (
      average > MAX_AVERAGE_SENTENCE_WORDS ||
      counts.some((value) => value > MAX_SENTENCE_WORDS)
    ) {
      found.push(
        make(
          '/blocks',
          'R47',
          'Keep sentences short: under 20 words on average and none above 30.',
          'warn',
        ),
      );
    }
  }

  return found;
};

export type CheckStatus = 'pass' | 'fail' | 'warn' | 'manual';

export interface RuleResult {
  id: string;
  label: string;
  status: CheckStatus;
  detail: string;
}

export interface RubricResult {
  id: string;
  status: CheckStatus;
  detail: string;
}

export interface LintSummary {
  id: string;
  status: CheckStatus;
}

export interface BlockReport {
  index: number;
  type: Block['type'];
  why: string;
  rules: string[];
  whySource: 'model' | 'recipe';
}

export interface DesignReport {
  blocks: BlockReport[];
  rules: RuleResult[];
  rubric: RubricResult[];
  manualReview: string[];
}

const statusOf = (issues: Issue[], ids: string[]): CheckStatus => {
  const relevant = issues.filter((entry) => ids.includes(entry.rule));
  if (relevant.some((entry) => entry.severity === 'error')) {
    return 'fail';
  }
  if (relevant.some((entry) => entry.severity === 'warn')) {
    return 'warn';
  }
  return 'pass';
};

const lintStatus = (lint: LintSummary[], ids: string[]): CheckStatus => {
  const relevant = lint.filter((entry) => ids.includes(entry.id));
  if (relevant.length === 0) {
    return 'manual';
  }
  if (relevant.some((entry) => entry.status === 'fail')) {
    return 'fail';
  }
  if (relevant.some((entry) => entry.status === 'warn')) {
    return 'warn';
  }
  return 'pass';
};

const combine = (...statuses: CheckStatus[]): CheckStatus => {
  for (const status of ['fail', 'warn', 'manual'] as const) {
    if (statuses.includes(status)) {
      return status;
    }
  }
  return 'pass';
};

export const runRubric = (
  ast: EmailAst,
  ctx: AstContext,
  issues: Issue[],
  lint: LintSummary[],
): RubricResult[] => {
  const english = isEnglish(ctx.language);
  const footer = ast.blocks.find((block) => block.type === 'footer');
  const q04 =
    ast.blocks[0]?.type === 'header' &&
    statusOf(issues, ['R04']) === 'pass' &&
    footer !== undefined &&
    footer.type === 'footer' &&
    footer.text !== '';
  const marketing = ctx.legalClass === 'marketing';
  const entries: Array<[string, CheckStatus, string]> = [
    ['Q01', 'manual', 'Check that the subject says the one job.'],
    ['Q02', statusOf(issues, ['R02', 'A04']), ''],
    ['Q03', statusOf(issues, ['R03']), ''],
    ['Q04', q04 ? 'pass' : 'fail', ''],
    ['Q05', statusOf(issues, ['R09']), ''],
    ['Q06', lintStatus(lint, ['L37', 'L38']), ''],
    ['Q07', statusOf(issues, ['R16']), ''],
    ['Q08', statusOf(issues, ['R21']), ''],
    [
      'Q09',
      combine(lintStatus(lint, ['L29', 'L30']), statusOf(issues, ['R17'])),
      '',
    ],
    ['Q10', statusOf(issues, ['R43']), ''],
    ['Q11', lintStatus(lint, ['L47']), ''],
    ['Q12', lintStatus(lint, ['L14', 'L55']), ''],
    ['Q13', statusOf(issues, ['R42']), ''],
    [
      'Q14',
      combine(
        lintStatus(lint, ['L05', 'L06']),
        ast.blocks.some(
          (block) => block.type === 'image' || block.type === 'hero',
        )
          ? 'manual'
          : 'pass',
      ),
      'Check that each alt text says what the image shows.',
    ],
    ['Q15', lintStatus(lint, ['L03']), ''],
    [
      'Q16',
      'manual',
      'Check that the sender name agrees with the header name.',
    ],
    ['Q17', english ? statusOf(issues, ['R22', 'R23']) : 'manual', ''],
    [
      'Q18',
      marketing ? combine(statusOf(issues, ['R30', 'R31']), 'manual') : 'pass',
      marketing ? 'Check that the unsubscribe link works at send time.' : '',
    ],
    ['Q19', 'manual', 'Check that each deadline and claim is true.'],
    [
      'Q20',
      ctx.legalClass === 'transactional' ? statusOf(issues, ['R33']) : 'pass',
      '',
    ],
    ['Q21', statusOf(issues, ['R47']), ''],
    ['Q22', lintStatus(lint, ['IMG']), ''],
    ['Q23', lintStatus(lint, ['R45']), ''],
    ['Q24', lintStatus(lint, ['L01', 'L02']), ''],
  ];
  return entries.map(([id, status, detail]) => ({ id, status, detail }));
};

export const manualReview = (
  ast: EmailAst,
  ctx: AstContext,
  rubric: RubricResult[],
): string[] => {
  const lines: string[] = [];
  const name = ctx.brand?.site.name.value ?? '';
  lines.push(
    `Q16: check that the sender name agrees with the header name '${name}'.`,
  );
  for (const entry of rubric) {
    if (
      entry.status === 'manual' &&
      entry.id !== 'Q16' &&
      entry.detail !== ''
    ) {
      lines.push(`${entry.id}: ${entry.detail}`);
    }
  }
  const recipe = RECIPES[ctx.type];
  if (ctx.legalClass === 'marketing') {
    lines.push(
      'If you send this template through the Emails API, replace {{{RESEND_UNSUBSCRIBE_URL}}} with your own variable.',
      'R32: keep the Gmail spam rate below 0.10%. A template cannot check this.',
      'R34: get consent before you send marketing to EU and Canadian recipients.',
      'L50: add List-Unsubscribe headers at send time.',
    );
  }
  if (recipe?.legalAmbiguous) {
    lines.push(
      `This ${ctx.type} email becomes commercial if it promotes a product (CAN-SPAM primary-purpose test).`,
    );
  }
  ast.blocks.forEach((block, index) => {
    if (block.type === 'image') {
      lines.push(
        `R40: check that the image of block ${index} holds no essential text.`,
      );
    }
  });
  if (!isEnglish(ctx.language)) {
    lines.push(
      'R22, R23, R24, R26, R27, R28, R33: the copy is not English; check these rules by hand.',
    );
  }
  if (ctx.brand?.logo.url.value) {
    lines.push(
      'Dark mode: Gmail and classic Outlook apply their own colours; check that the logo stays visible.',
    );
  }
  lines.push(
    'template.tsx imports from react-email; a paste into the dashboard code editor needs @react-email/components.',
  );
  return lines;
};

export const designReport = (
  ast: EmailAst,
  ctx: AstContext,
  fixes: AutoFix[],
  issues: Issue[],
  lint: LintSummary[],
): DesignReport => {
  const recipeWhy = new Set(
    fixes.filter((entry) => entry.rule === 'A05').map((entry) => entry.path),
  );
  const blocks: BlockReport[] = ast.blocks.map((block, index) => ({
    index,
    type: block.type,
    why: block.why,
    rules: block.why
      .slice(0, Math.max(0, block.why.indexOf(':')))
      .split(',')
      .filter((id) => id !== ''),
    whySource: recipeWhy.has(`/blocks/${index}/why`) ? 'recipe' : 'model',
  }));
  const rules: RuleResult[] = DESIGN_RULES.map((rule) => {
    const relevant = issues.filter((entry) => entry.rule === rule.id);
    const status =
      relevant.length === 0 && !rule.enforce.includes('V')
        ? 'pass'
        : statusOf(issues, [rule.id]);
    return {
      id: rule.id,
      label: rule.label,
      status:
        relevant.some((entry) => entry.severity === 'info') && status === 'pass'
          ? 'manual'
          : status,
      detail: relevant.map((entry) => entry.message).join(' '),
    };
  });
  const rubric = runRubric(ast, ctx, issues, lint);
  return {
    blocks,
    rules,
    rubric,
    manualReview: manualReview(ast, ctx, rubric),
  };
};
