import type { EmailType } from '../types';

export type RuleGroup =
  | 'attention'
  | 'action'
  | 'copy'
  | 'colour'
  | 'layout'
  | 'trust'
  | 'legal'
  | 'accessibility';

export type RuleLabel = 'EVIDENCE' | 'PRACTICE' | 'CONTESTED';
export type RuleScope = 'all' | 'transactional' | 'marketing' | 'security';
export type Enforcement = 'P' | 'R' | 'V' | 'X';

export interface DesignRule {
  id: string;
  group: RuleGroup;
  rule: string;
  reason: string;
  label: RuleLabel;
  appliesTo: RuleScope;
  enforce: Enforcement[];
  source: string;
}

export const SECURITY_TYPES: readonly EmailType[] = [
  'verification',
  'otp',
  'password_reset',
  'invitation',
  'security_alert',
];

const WCAG = 'https://www.w3.org/TR/WCAG22/';
const NNG_READ = 'https://www.nngroup.com/articles/how-people-read-online/';
const NNG_SCROLL = 'https://www.nngroup.com/articles/scrolling-and-attention/';
const LITMUS_READ = 'https://www.litmus.com/blog/email-read-rates';
const BAYMARD = 'https://baymard.com/blog/button-design';
const BAYMARD_CHECKOUT =
  'https://baymard.com/research-articles/checkout-usability-apply-buttons';
const IQPC = 'https://www.iqpc.com/media/1003982/60262.pdf';
const GOVUK =
  'https://www.gov.uk/service-manual/design/sending-emails-and-text-messages';
const NCSC = 'https://www.ncsc.gov.uk/guidance/phishing';
const GOOGLE_ACCOUNTS =
  'https://support.google.com/accounts/answer/27446?hl=en';
const FTC_DARK =
  'https://www.ftc.gov/system/files/ftc_gov/pdf/P214800%20Dark%20Patterns%20Report%209.14.2022%20-%20FINAL.pdf';
const CAN_SPAM =
  'https://www.ftc.gov/business-guidance/resources/can-spam-act-compliance-guide-business';
const GOOGLE_BULK = 'https://support.google.com/mail/answer/81126';
const CONSENT =
  'https://workingmarketer.com/articles/email-marketing-consent-rules/';
const LITMUS_A11Y =
  'https://www.litmus.com/blog/ultimate-guide-accessible-emails';
const LITMUS_RESPONSIVE =
  'https://www.litmus.com/blog/using-responsive-email-templates';
const GMAIL_CLIP = 'https://emailtimer.app/html-email/gmail-clipped-message/';
const NNG_F =
  'https://www.nngroup.com/articles/F-shaped-pattern-reading-web-content/';
const COLOUR_TEST =
  'https://www.intelligencygroup.com/blog/your-cta-button-colour-matters-less-than-whats-around-it/';
const APPLE_HIG =
  'https://developer.apple.com/design/human-interface-guidelines/accessibility';
const TARGET_SIZE =
  'https://www.w3.org/WAI/WCAG22/Understanding/target-size-minimum';

export const DESIGN_RULES: DesignRule[] = [
  {
    id: 'R01',
    group: 'attention',
    rule: 'The subject states the one job of the email.',
    reason: 'Readers decide in seconds.',
    label: 'EVIDENCE',
    appliesTo: 'all',
    enforce: ['P', 'R', 'V'],
    source: LITMUS_READ,
  },
  {
    id: 'R02',
    group: 'attention',
    rule: 'Subject is at most 50 characters, key claim first.',
    reason: 'Clients cut long subjects.',
    label: 'PRACTICE',
    appliesTo: 'all',
    enforce: ['P', 'V'],
    source: 'https://reallygoodemails.com/school/blog/guide-to-email-design',
  },
  {
    id: 'R03',
    group: 'attention',
    rule: 'Preheader is 40 to 80 characters and adds information.',
    reason: 'It is the second line that the reader scans.',
    label: 'PRACTICE',
    appliesTo: 'all',
    enforce: ['P', 'V'],
    source:
      'https://reallygoodemails.com/school/blog/what-makes-a-really-good-emails',
  },
  {
    id: 'R04',
    group: 'attention',
    rule: 'The first sentence gives the action and the reason.',
    reason: 'The start of text gets the most attention.',
    label: 'EVIDENCE',
    appliesTo: 'all',
    enforce: ['P', 'R', 'V'],
    source: NNG_READ,
  },
  {
    id: 'R05',
    group: 'attention',
    rule: 'Above 150 words, use real headings and short paragraphs.',
    reason: 'Readers scan headings.',
    label: 'EVIDENCE',
    appliesTo: 'all',
    enforce: ['P', 'V'],
    source:
      'https://www.nngroup.com/articles/text-scanning-patterns-eyetracking/',
  },
  {
    id: 'R06',
    group: 'attention',
    rule: 'Do not design for an F-pattern. Put the lead message first.',
    reason: 'The F-pattern is not an email law.',
    label: 'CONTESTED',
    appliesTo: 'all',
    enforce: ['R'],
    source: NNG_F,
  },
  {
    id: 'R07',
    group: 'attention',
    rule: 'Put the primary action after the value statement and on the first phone screen.',
    reason: 'The top gets the most attention.',
    label: 'EVIDENCE',
    appliesTo: 'all',
    enforce: ['P', 'R', 'V'],
    source: NNG_SCROLL,
  },
  {
    id: 'R08',
    group: 'attention',
    rule: 'Repeat the primary action at the end of a long email.',
    reason: 'Readers who scroll still need the action.',
    label: 'PRACTICE',
    appliesTo: 'marketing',
    enforce: ['X'],
    source:
      'https://www.nngroup.com/articles/scrolling-and-attention-original-research/',
  },
  {
    id: 'R09',
    group: 'action',
    rule: 'Exactly one primary button.',
    reason: 'Competing buttons are overlooked (checkout study).',
    label: 'EVIDENCE',
    appliesTo: 'all',
    enforce: ['P', 'R', 'V'],
    source: BAYMARD_CHECKOUT,
  },
  {
    id: 'R10',
    group: 'action',
    rule: 'At most 3 secondary links in a transactional email.',
    reason: 'Fewer choices, faster decision.',
    label: 'PRACTICE',
    appliesTo: 'transactional',
    enforce: ['V'],
    source: GOVUK,
  },
  {
    id: 'R11',
    group: 'action',
    rule: 'Do not claim that one button always wins. Limit choices in high-stakes mail.',
    reason: 'The average choice-overload effect is near zero.',
    label: 'CONTESTED',
    appliesTo: 'all',
    enforce: ['R'],
    source: IQPC,
  },
  {
    id: 'R12',
    group: 'action',
    rule: 'The main action is a button, not a text link.',
    reason: 'A hidden option is abandoned.',
    label: 'EVIDENCE',
    appliesTo: 'all',
    enforce: ['R', 'V'],
    source:
      'https://baymard.com/research-articles/make-guest-checkout-prominent',
  },
  {
    id: 'R13',
    group: 'action',
    rule: 'The primary button is at least 44 px tall (Apple HIG 44 pt and WCAG 2.5.5 AAA; the AA minimum is 24 px). Classic Outlook ignores padding on links, so the cell carries the fill and only the label is clickable there.',
    reason: 'Larger targets cause fewer errors.',
    label: 'EVIDENCE',
    appliesTo: 'all',
    enforce: ['X', 'V'],
    source: APPLE_HIG,
  },
  {
    id: 'R14',
    group: 'action',
    rule: 'The button is full width on phones and 8 px or more from other links.',
    reason: 'Prevents wrong taps.',
    label: 'EVIDENCE',
    appliesTo: 'all',
    enforce: ['X'],
    source: BAYMARD,
  },
  {
    id: 'R15',
    group: 'action',
    rule: 'Each tappable element is at least 24 by 24 px.',
    reason: 'WCAG 2.2 SC 2.5.8 (AA).',
    label: 'EVIDENCE',
    appliesTo: 'all',
    enforce: ['X', 'V'],
    source: TARGET_SIZE,
  },
  {
    id: 'R16',
    group: 'copy',
    rule: 'The button label starts with a verb and names the result.',
    reason: 'The reader knows what happens next.',
    label: 'PRACTICE',
    appliesTo: 'all',
    enforce: ['P', 'R', 'V'],
    source: BAYMARD,
  },
  {
    id: 'R17',
    group: 'copy',
    rule: 'No "click here" or vague link text.',
    reason: 'WCAG 2.4.4.',
    label: 'EVIDENCE',
    appliesTo: 'all',
    enforce: ['P', 'V'],
    source: WCAG,
  },
  {
    id: 'R18',
    group: 'colour',
    rule: 'The button contrasts with the background. The label contrasts with the fill.',
    reason: 'Isolation works through contrast. The hue is CONTESTED.',
    label: 'EVIDENCE',
    appliesTo: 'all',
    enforce: ['X', 'V'],
    source: COLOUR_TEST,
  },
  {
    id: 'R19',
    group: 'colour',
    rule: 'Never select a colour because "it converts".',
    reason: 'The claim comes from one test.',
    label: 'CONTESTED',
    appliesTo: 'all',
    enforce: ['X'],
    source: 'https://buildgrowscale.com/color-psychology-conversion-rates',
  },
  {
    id: 'R20',
    group: 'action',
    rule: 'Keep clear space around the button.',
    reason: 'Space isolates the action.',
    label: 'EVIDENCE',
    appliesTo: 'all',
    enforce: ['X'],
    source: 'https://www.nngroup.com/articles/gestalt-proximity/',
  },
  {
    id: 'R21',
    group: 'action',
    rule: 'A secure-action button has a raw-URL fallback below it.',
    reason: 'Buttons can fail; the reader can check the domain.',
    label: 'PRACTICE',
    appliesTo: 'security',
    enforce: ['R', 'V', 'X'],
    source:
      'https://www.gov.uk/service-manual/technology/how-to-email-your-users',
  },
  {
    id: 'R22',
    group: 'trust',
    rule: 'State when a link or code expires.',
    reason: 'Fewer dead links; timely action.',
    label: 'EVIDENCE',
    appliesTo: 'security',
    enforce: ['P', 'R', 'V'],
    source: GOVUK,
  },
  {
    id: 'R23',
    group: 'trust',
    rule: 'Say who asked, and "if this was not you, ignore this email".',
    reason: 'Google and NCSC advice.',
    label: 'EVIDENCE',
    appliesTo: 'security',
    enforce: ['R', 'V'],
    source: GOOGLE_ACCOUNTS,
  },
  {
    id: 'R24',
    group: 'trust',
    rule: 'Never ask for a password.',
    reason: 'Phishing defence.',
    label: 'EVIDENCE',
    appliesTo: 'all',
    enforce: ['P', 'V'],
    source: NCSC,
  },
  {
    id: 'R25',
    group: 'trust',
    rule: 'Security mail shows the domain of the service in text.',
    reason: 'Readers check the domain.',
    label: 'EVIDENCE',
    appliesTo: 'security',
    enforce: ['V', 'X'],
    source:
      'https://www.ncsc.gov.uk/blog-post/telling-users-to-avoid-clicking-bad-links-still-isnt-working',
  },
  {
    id: 'R26',
    group: 'trust',
    rule: 'No urgency words in security mail.',
    reason: 'Urgency is a phishing cue.',
    label: 'EVIDENCE',
    appliesTo: 'security',
    enforce: ['P', 'V'],
    source: 'https://www.ncsc.ie/pdfs/NCSC_Quick_Guide_Phishing.pdf',
  },
  {
    id: 'R27',
    group: 'trust',
    rule: 'Show a deadline only if it is real.',
    reason: 'FTC: fake timers are deceptive.',
    label: 'EVIDENCE',
    appliesTo: 'all',
    enforce: ['P', 'R', 'V'],
    source: FTC_DARK,
  },
  {
    id: 'R28',
    group: 'trust',
    rule: 'No scarcity or "other viewers" claim.',
    reason: 'FTC: such claims are deceptive when false.',
    label: 'EVIDENCE',
    appliesTo: 'all',
    enforce: ['P', 'V'],
    source: FTC_DARK,
  },
  {
    id: 'R29',
    group: 'trust',
    rule: 'One consistent sender name and header.',
    reason: 'Recognition builds trust.',
    label: 'PRACTICE',
    appliesTo: 'all',
    enforce: ['R'],
    source: 'https://www.nngroup.com/articles/gestalt-principles/',
  },
  {
    id: 'R30',
    group: 'legal',
    rule: 'Marketing mail has a postal address.',
    reason: 'CAN-SPAM.',
    label: 'EVIDENCE',
    appliesTo: 'marketing',
    enforce: ['X', 'V'],
    source: CAN_SPAM,
  },
  {
    id: 'R31',
    group: 'legal',
    rule: 'Marketing mail has a working unsubscribe link.',
    reason: 'CAN-SPAM, CASL, Google bulk-sender rule.',
    label: 'EVIDENCE',
    appliesTo: 'marketing',
    enforce: ['X', 'V'],
    source: GOOGLE_BULK,
  },
  {
    id: 'R32',
    group: 'legal',
    rule: 'Keep the Gmail spam rate below 0.10%.',
    reason: 'Google bulk-sender threshold.',
    label: 'EVIDENCE',
    appliesTo: 'marketing',
    enforce: ['V'],
    source: GOOGLE_BULK,
  },
  {
    id: 'R33',
    group: 'legal',
    rule: 'No promotion in a transactional email.',
    reason: 'FTC primary-purpose test.',
    label: 'EVIDENCE',
    appliesTo: 'transactional',
    enforce: ['P', 'R', 'V'],
    source: CAN_SPAM,
  },
  {
    id: 'R34',
    group: 'legal',
    rule: 'Get consent before marketing to EU and Canadian recipients.',
    reason: 'GDPR, CASL (secondary source).',
    label: 'EVIDENCE',
    appliesTo: 'marketing',
    enforce: ['V'],
    source: CONSENT,
  },
  {
    id: 'R35',
    group: 'layout',
    rule: 'One fluid column, 600 px maximum.',
    reason: 'The phone is the primary screen.',
    label: 'PRACTICE',
    appliesTo: 'all',
    enforce: ['X', 'V'],
    source: LITMUS_RESPONSIVE,
  },
  {
    id: 'R36',
    group: 'layout',
    rule: 'Body text is 16 px or larger.',
    reason: 'Readable with no zoom.',
    label: 'PRACTICE',
    appliesTo: 'all',
    enforce: ['X', 'V'],
    source: LITMUS_A11Y,
  },
  {
    id: 'R37',
    group: 'layout',
    rule: 'Body line height is 1.5 or more.',
    reason: 'WCAG 1.4.12.',
    label: 'EVIDENCE',
    appliesTo: 'all',
    enforce: ['X'],
    source: 'https://www.w3.org/TR/WCAG22/#text-spacing',
  },
  {
    id: 'R38',
    group: 'layout',
    rule: 'About 45 to 75 characters in a line.',
    reason: 'Readability range (secondary source).',
    label: 'EVIDENCE',
    appliesTo: 'all',
    enforce: ['X'],
    source: 'https://accessibility.build/guides/accessible-email',
  },
  {
    id: 'R39',
    group: 'layout',
    rule: 'Left-align body copy. Centre only short headings and buttons.',
    reason: 'Long centred text is hard to scan.',
    label: 'PRACTICE',
    appliesTo: 'all',
    enforce: ['X', 'V'],
    source: LITMUS_A11Y,
  },
  {
    id: 'R40',
    group: 'layout',
    rule: 'No essential text and no action inside an image.',
    reason: 'Clients block images.',
    label: 'EVIDENCE',
    appliesTo: 'all',
    enforce: ['V'],
    source: LITMUS_A11Y,
  },
  {
    id: 'R41',
    group: 'accessibility',
    rule: 'Meaningful images have alt text. Decorative images have alt="".',
    reason: 'WCAG 1.1.1.',
    label: 'EVIDENCE',
    appliesTo: 'all',
    enforce: ['P', 'V'],
    source: WCAG,
  },
  {
    id: 'R42',
    group: 'accessibility',
    rule: 'Real h1 and h2 tags in order.',
    reason: 'Screen-reader navigation.',
    label: 'EVIDENCE',
    appliesTo: 'all',
    enforce: ['X', 'V'],
    source:
      'https://www.litmus.com/wp-content/uploads/pdf/email-accessibility-checklist-2025.pdf',
  },
  {
    id: 'R43',
    group: 'colour',
    rule: 'Do not show meaning with colour only.',
    reason: 'WCAG 1.4.1.',
    label: 'EVIDENCE',
    appliesTo: 'all',
    enforce: ['X', 'V'],
    source: 'https://www.w3.org/TR/WCAG22/#use-of-color',
  },
  {
    id: 'R44',
    group: 'colour',
    rule: '4.5:1 for text; 3:1 for large text and boundaries.',
    reason: 'WCAG 1.4.3 and 1.4.11.',
    label: 'EVIDENCE',
    appliesTo: 'all',
    enforce: ['V', 'X'],
    source: 'https://www.w3.org/TR/WCAG22/#contrast-minimum',
  },
  {
    id: 'R45',
    group: 'colour',
    rule: 'Each cell has an explicit background colour and text colour.',
    reason: 'Clients invert colours in different ways.',
    label: 'EVIDENCE',
    appliesTo: 'all',
    enforce: ['X', 'V'],
    source:
      'https://www.enchantagency.com/blog/dark-mode-email-design-best-practices-css-guide-2026',
  },
  {
    id: 'R46',
    group: 'accessibility',
    rule: 'Set lang on the root element.',
    reason: 'WCAG 3.1.1.',
    label: 'EVIDENCE',
    appliesTo: 'all',
    enforce: ['X', 'V'],
    source: 'https://www.w3.org/WAI/WCAG22/Understanding/language-of-page',
  },
  {
    id: 'R47',
    group: 'copy',
    rule: 'Plain words. Sentences below 20 words.',
    reason: 'Plain language helps comprehension.',
    label: 'PRACTICE',
    appliesTo: 'all',
    enforce: ['P', 'V'],
    source: GOVUK,
  },
  {
    id: 'R48',
    group: 'layout',
    rule: 'Keep the HTML small.',
    reason:
      'Gmail clips at about 102 KB (industry-measured, not published by Google).',
    label: 'PRACTICE',
    appliesTo: 'all',
    enforce: ['V'],
    source: GMAIL_CLIP,
  },
];

export const RULE_IDS: readonly string[] = DESIGN_RULES.map((rule) => rule.id);

export const findRule = (id: string): DesignRule | undefined =>
  DESIGN_RULES.find((rule) => rule.id === id);

export const ruleApplies = (
  rule: DesignRule,
  type: EmailType,
  legalClass: 'transactional' | 'marketing',
): boolean => {
  if (rule.appliesTo === 'all') {
    return true;
  }
  if (rule.appliesTo === 'security') {
    return SECURITY_TYPES.includes(type);
  }
  return rule.appliesTo === legalClass;
};

export const URGENCY_WORDS = [
  'urgent',
  'immediately',
  'act now',
  'asap',
  'right away',
  'hurry',
  'final warning',
  'last chance',
];

export const SCARCITY_PATTERNS: RegExp[] = [
  /only \d+ left/i,
  /\d+ (people|others) (are )?(viewing|looking)/i,
  /selling fast/i,
  /almost gone/i,
];

export const PROMO_PATTERNS: RegExp[] = [
  /\d+% off/i,
  /\b(coupon|promo code|discount|sale|limited[- ]time|special offer)\b/i,
];

export const ACTION_VERBS = [
  'verify',
  'confirm',
  'reset',
  'sign',
  'accept',
  'join',
  'view',
  'download',
  'track',
  'update',
  'manage',
  'review',
  'read',
  'see',
  'shop',
  'return',
  'complete',
  'get',
  'start',
  'open',
  'rate',
  'share',
  'add',
  'choose',
  'keep',
  'renew',
  'secure',
  'explore',
  'try',
  'book',
  'register',
  'reserve',
];

export const PASSWORD_REQUEST_PATTERN =
  /(reply|send|enter|provide|confirm).{0,30}\bpasswords?\b/i;

export const SECRET_REQUEST_PATTERN =
  /(reply|respond|send|enter|provide|confirm|share).{0,40}\b(passwords?|passcodes?|pins?|card numbers?|cvvs?|security codes?|ssns?|social security( numbers?)?)\b/i;

const NEGATED_VERB =
  /\b(?:never|not|don't|do not|won't|will not|will never)\s+$/i;
const NEGATED_ASK =
  /\b(?:never|not|don't|do not|won't|will not|will never)\s+(?:ask|request|need)(?:\s+(?:you|for|to|anyone|us))*\s+$/i;

export const isSecretRequest = (sentence: string, pattern: RegExp): boolean => {
  const match = pattern.exec(sentence);
  if (!match) {
    return false;
  }
  const before = sentence.slice(0, match.index);
  return !NEGATED_VERB.test(before) && !NEGATED_ASK.test(before);
};

export const DEADLINE_PATTERN =
  /\b(ends?|expires?|until|by|before|deadline|last day)\b.{0,20}\b(today|tonight|tomorrow|midnight|monday|tuesday|wednesday|thursday|friday|saturday|sunday|january|february|march|april|may|june|july|august|september|october|november|december|\d{1,2}[/.]\d{1,2})\b/i;

export const EXPIRY_PATTERN = /expire|valid for/i;
export const IGNORE_PATTERN =
  /(did not|didn't|not you|wasn't you|did you not|ignore this email)/i;

export const DESIGN_RULES_PROMPT = `# Design rules
Follow all of them. Cite one rule id in each block's "why".
1. One email, one job. The subject says the job (R01). Subject: max 50 characters, key words first (R02).
2. Preheader: 40-80 characters. It adds new information. It never repeats the subject (R03).
3. First sentence: what happened and what to do (R04). Readers scan. Do not write an introduction.
4. Keep the block order of the recipe. Add only blocks from the "optional" list.
5. Exactly one primary button (R09). Put it after the lead text, before details (R07). For type "otp" there is no button: the code is the action.
6. Button label: 1-4 words, starts with a verb, names the result. Example: "Reset password". Never "Click here" (R16, R17).
7. Security emails (verification, otp, password_reset, invitation, security_alert): state the expiry (R22). Say "If you did not request this, ignore this email" (R23). Never ask for a password (R24). No urgent words, no exclamation marks (R26).
8. Transactional emails: no offers, no discounts, no upsell (R33). Max 3 extra links (R10).
9. Marketing emails: one offer. A deadline is allowed only as a date variable (R27). No scarcity claims, no "N people are viewing" (R28).
10. Plain words. Sentences under 20 words. One idea per sentence (R47). Above 150 words, add level-2 headings (R05).
11. Body text is left-aligned. Centre only a short hero headline (R39).
12. Never put important text in an image. Each image has alt text that says what it shows; decorative images have empty alt (R40, R41).
13. One level-1 heading only. Then level 2 (R42).
14. Do not show meaning with colour only. A warning callout needs a title that says what is wrong (R43).
15. You do not select colours, fonts, sizes, or spacing. The renderer does that from the brand kit.
16. Variables: {{{lower_snake_case}}}. Use the variables of the recipe. Do not invent a URL: use a URL variable.
17. "why" format: "R07: after the lead text, on the first screen". Max 120 characters.`;
