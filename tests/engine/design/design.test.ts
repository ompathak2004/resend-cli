import { describe, expect, it } from 'vitest';
import { isValidWhy } from '../../../src/engine/ast/autofix';
import {
  matchSlots,
  RECIPE_PROMPT_MAX,
  RECIPES,
  recipePrompt,
} from '../../../src/engine/design/recipes';
import {
  checkDesign,
  designReport,
  runRubric,
} from '../../../src/engine/design/rubric';
import {
  ACTION_VERBS,
  DESIGN_RULES,
  DESIGN_RULES_PROMPT,
  RULE_IDS,
} from '../../../src/engine/design/rules';
import {
  EMAIL_TYPES,
  type EmailAst,
  type EmailType,
} from '../../../src/engine/types';
import { block, contextFor, copyOf } from '../ast/helpers';
import { FIXTURE_ASTS } from '../render/asts';

const designRules = (
  ast: EmailAst,
  severity: 'error' | 'warn' | 'info' = 'error',
  language = 'en',
) =>
  checkDesign(ast, contextFor(ast.type, { language }))
    .filter((entry) => entry.severity === severity)
    .map((entry) => entry.rule);

describe('rule base (5.2)', () => {
  it('has the 48 rules R01 to R48, each once', () => {
    const expected = Array.from(
      { length: 48 },
      (_, index) => `R${String(index + 1).padStart(2, '0')}`,
    );
    expect([...RULE_IDS].sort()).toEqual(expected);
    for (const rule of DESIGN_RULES) {
      expect(rule.source).toMatch(/^https:\/\//);
      expect(rule.enforce.length).toBeGreaterThan(0);
    }
  });

  it('states the 44 px target with its real sources', () => {
    const rule = DESIGN_RULES.find((entry) => entry.id === 'R13');
    expect(rule?.rule).toContain('Apple HIG');
    expect(rule?.rule).toContain('2.5.5 AAA');
    expect(rule?.rule).toContain('AA minimum is 24 px');
  });

  it('exports the prompt summary under the 2,400 character limit', () => {
    expect(DESIGN_RULES_PROMPT.startsWith('# Design rules')).toBe(true);
    expect(DESIGN_RULES_PROMPT.length).toBeLessThanOrEqual(2400);
    expect(ACTION_VERBS).toContain('reset');
  });
});

describe('recipes (5.4)', () => {
  it('has one recipe for each of the 19 types', () => {
    expect(Object.keys(RECIPES).sort()).toEqual([...EMAIL_TYPES].sort());
  });

  it.each(
    EMAIL_TYPES,
  )('%s starts with header, ends with footer, and has valid reasons', (type) => {
    const recipe = RECIPES[type];
    expect(recipe.type).toBe(type);
    expect(recipe.slots[0].block).toBe('header');
    expect(recipe.slots.at(-1)?.block).toBe('footer');
    for (const slot of recipe.slots) {
      expect(
        isValidWhy(slot.defaultWhy, { type, legalClass: recipe.legalClass }),
        slot.defaultWhy,
      ).toBe(true);
    }
    expect(
      recipe.slots.some((slot) => slot.block === 'image' && slot.required),
    ).toBe(false);
    expect(recipePrompt(type).length).toBeLessThanOrEqual(RECIPE_PROMPT_MAX);
    expect(matchSlots(FIXTURE_ASTS[type].blocks, recipe).missing).toEqual([]);
  });

  it('gives otp a code action and the access types a raw-link fallback', () => {
    expect(RECIPES.otp.primaryAction.kind).toBe('code');
    for (const type of [
      'verification',
      'password_reset',
      'invitation',
    ] as EmailType[]) {
      expect(RECIPES[type].primaryAction.fallbackUrl).toBe(true);
    }
    expect(RECIPES.event.secondaryButtonAllowed).toBe(true);
  });
});

describe('design checks (planted errors)', () => {
  it('R01 and R02 check the subject length', () => {
    const short = copyOf('otp');
    short.subject = 'Code';
    expect(designRules(short)).toContain('R01');
    const long = copyOf('otp');
    long.subject =
      'Your Acme sign-in code for the account that you use at work';
    expect(designRules(long, 'warn')).toContain('R02');
  });

  it('R03 rejects a preheader equal to the subject and warns when short', () => {
    const same = copyOf('otp');
    same.preheader = same.subject.toUpperCase();
    expect(designRules(same)).toContain('R03');
    const short = copyOf('otp');
    short.preheader = 'Your code.';
    expect(designRules(short, 'warn')).toContain('R03');
  });

  it('R04 needs a lead block at index 1 or 2', () => {
    const ast = copyOf('feedback');
    ast.blocks.splice(
      2,
      1,
      { type: 'divider', why: 'R05: x' },
      { type: 'divider', why: 'R05: y' },
    );
    expect(designRules(ast)).toContain('R04');
  });

  it('R05 warns on a long paragraph', () => {
    const ast = copyOf('welcome');
    block(ast, 5).text = 'word '.repeat(85).trim();
    expect(designRules(ast, 'warn')).toContain('R05');
  });

  it('R06 checks the recipe structure', () => {
    const missing = copyOf('password_reset');
    missing.blocks.splice(5, 1);
    expect(designRules(missing)).toContain('R06');
    const early = copyOf('receipt');
    early.blocks.splice(2, 0, {
      type: 'callout',
      why: 'R43: x',
      variant: 'info',
      title: '',
      text: 'Early.',
    });
    expect(designRules(early)).toContain('R06');
  });

  it('R07 keeps the primary button near the top', () => {
    const ast = copyOf('receipt');
    block(ast, 2).text = 'A long lead. '.repeat(30).trim();
    expect(designRules(ast)).toContain('R07');
  });

  it('R09 needs exactly one primary button and no button in otp', () => {
    const none = copyOf('receipt');
    block(none, 4).variant = 'secondary';
    expect(designRules(none)).toContain('R09');
    const otp = copyOf('otp');
    otp.blocks.splice(4, 0, {
      type: 'button',
      why: 'R07: x',
      variant: 'primary',
      align: 'left',
      text: 'Sign in',
      href: '{{{x}}}',
      note: '',
    });
    expect(designRules(otp)).toContain('R09');
    const same = copyOf('event');
    block(same, 5).href = '{{{rsvp_url}}}';
    expect(designRules(same)).toContain('R09');
  });

  it('R10 limits secondary links in transactional mail', () => {
    const ast = copyOf('receipt');
    block(ast, 5).text =
      'See [a](https://acme.com/a), [b](https://acme.com/b), [c](https://acme.com/c), [d](https://acme.com/d).';
    expect(designRules(ast)).toContain('R10');
  });

  it('R16 and R17 check the button label', () => {
    const vague = copyOf('receipt');
    block(vague, 4).text = 'Click here';
    expect(designRules(vague)).toContain('R17');
    const long = copyOf('receipt');
    block(long, 4).text = 'View the full receipt online now';
    expect(designRules(long)).toContain('R16');
    const noun = copyOf('receipt');
    block(noun, 4).text = 'Receipt';
    expect(designRules(noun, 'warn')).toContain('R16');
  });

  it('R21 needs the raw-link caption for secure actions', () => {
    const ast = copyOf('invitation');
    block(ast, 3).note = '';
    expect(designRules(ast)).toContain('R21');
  });

  it('R22 and R23 need expiry and ignore text in English', () => {
    const ast = copyOf('verification');
    block(ast, 4).text = 'Thanks for joining.';
    expect(designRules(ast)).toEqual(expect.arrayContaining(['R22', 'R23']));
    expect(designRules(ast, 'error', 'de')).not.toContain('R22');
  });

  it('R24 rejects a request for a password', () => {
    const ast = copyOf('welcome');
    block(ast, 5).text = 'Please confirm your password here.';
    expect(designRules(ast)).toContain('R24');
  });

  it('R25 notes a security email that does not name the domain', () => {
    const ast = copyOf('verification');
    expect(designRules(ast, 'info')).toContain('R25');
  });

  it('R26 rejects urgency words and exclamation marks in security mail', () => {
    const ast = copyOf('otp');
    block(ast, 2).text = 'Act now and enter this code immediately!';
    expect(designRules(ast).filter((rule) => rule === 'R26')).toHaveLength(2);
  });

  it('R27 warns on a deadline with no variable', () => {
    const ast = copyOf('promotion');
    block(ast, 2).text = 'The offer ends on Friday.';
    expect(designRules(ast, 'warn')).toContain('R27');
  });

  it('R28 rejects scarcity claims', () => {
    const ast = copyOf('promotion');
    block(ast, 2).text = 'Only 3 left at this price.';
    expect(designRules(ast)).toContain('R28');
  });

  it('R30 and R31 need the marketing footer', () => {
    const ast = copyOf('newsletter');
    block(ast, ast.blocks.length - 1).variant = 'transactional';
    expect(designRules(ast)).toEqual(expect.arrayContaining(['R30', 'R31']));
  });

  it('R33 rejects promotion in transactional mail', () => {
    const ast = copyOf('receipt');
    block(ast, 5).text = 'Use code SAVE for 20% off your next order.';
    expect(designRules(ast)).toContain('R33');
  });

  it('R39 warns on a long centred headline', () => {
    const ast = copyOf('welcome');
    block(ast, 1).title =
      'A very long welcome headline that goes on past the limit of sixty';
    expect(designRules(ast, 'warn')).toContain('R39');
  });

  it('R42 rejects two level-1 headings', () => {
    const ast = copyOf('verification');
    ast.blocks.splice(4, 0, {
      type: 'heading',
      why: 'R01: x',
      variant: 'h1',
      align: 'left',
      text: 'Again',
    });
    expect(designRules(ast)).toContain('R42');
  });

  it('R43 needs a title on a warning callout', () => {
    const ast = copyOf('payment_failed');
    block(ast, 4).title = '';
    expect(designRules(ast)).toContain('R43');
  });

  it('R47 warns on long sentences', () => {
    const ast = copyOf('welcome');
    block(ast, 2).text =
      `${'This sentence keeps going with more and more words '.repeat(4).trim()}.`;
    expect(designRules(ast, 'warn')).toContain('R47');
  });
});

describe('rubric and design report (5.5)', () => {
  it('answers the 24 questions and lists manual review lines', () => {
    const ast = FIXTURE_ASTS.newsletter;
    const ctx = contextFor('newsletter');
    const rubric = runRubric(ast, ctx, [], [{ id: 'L01', status: 'pass' }]);
    expect(rubric.map((entry) => entry.id)).toEqual(
      Array.from(
        { length: 24 },
        (_, index) => `Q${String(index + 1).padStart(2, '0')}`,
      ),
    );
    const report = designReport(
      ast,
      ctx,
      [{ path: '/blocks/2/why', rule: 'A05', message: 'x' }],
      [],
      [],
    );
    expect(report.blocks[2].whySource).toBe('recipe');
    expect(report.blocks[1].rules).toEqual(['R04']);
    expect(report.rules).toHaveLength(48);
    expect(report.manualReview.join('\n')).toContain('RESEND_UNSUBSCRIBE_URL');
    expect(report.manualReview.join('\n')).toContain('@react-email/components');
  });
});
