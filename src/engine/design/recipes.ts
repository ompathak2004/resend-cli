import type { BlockType, EmailType, WireVariant } from '../types';

export interface Slot {
  block: BlockType;
  role: string;
  required: boolean;
  defaultWhy: string;
  props?: { variant?: WireVariant; emphasizeLast?: boolean };
}

export type Mention = 'expiry' | 'ignore' | 'domain' | 'who';

export interface Recipe {
  type: EmailType;
  readerState: string;
  job: string;
  legalClass: 'transactional' | 'marketing';
  legalAmbiguous: boolean;
  slots: Slot[];
  primaryAction: {
    kind: 'button' | 'code';
    labelExamples: string[];
    urlVariable: string | null;
    fallbackUrl: boolean;
  };
  secondaryButtonAllowed: boolean;
  mustMention: Mention[];
  forbidden: string[];
  variables: Array<{
    key: string;
    type: 'string' | 'number';
    fallback?: string | number;
  }>;
  subjectHint: string;
  preheaderHint: string;
}

export const EXTRA_BLOCK_TYPES: readonly BlockType[] = [
  'text',
  'list',
  'callout',
  'divider',
  'image',
];
export const MAX_EXTRA_BLOCKS = 2;
export const RECIPE_MAX_BLOCKS = 24;
export const EXTRA_BLOCK_WHY = 'R05: extra detail after the primary action';
export const RECIPE_PROMPT_MAX = 1600;

const SECURITY_PREHEADER =
  'State the expiry, or "ignore this email if you did not ask".';
const FACT_PREHEADER =
  'State the key fact: the amount, the date, or the state.';
const BENEFIT_PREHEADER = 'State the benefit for the reader.';

const slot = (
  block: BlockType,
  role: string,
  defaultWhy: string,
  required = true,
  props?: Slot['props'],
): Slot =>
  props
    ? { block, role, required, defaultWhy, props }
    : { block, role, required, defaultWhy };

const header = (): Slot =>
  slot(
    'header',
    'brand',
    'R29: the same logo and name on every email builds recognition',
  );

const footer = (marketing: boolean): Slot =>
  slot(
    'footer',
    'legal',
    marketing
      ? 'R31: address and unsubscribe link, printed by code'
      : 'R33: a transactional footer with no promotion',
  );

const lead = (role: string) =>
  slot(
    'text',
    role,
    'R04: the first sentence says what happened and what to do',
  );

const action = (fallback = false) =>
  slot(
    'button',
    'primary action',
    fallback
      ? 'R07,R21: one primary action after the reason, with the raw link'
      : 'R07: one primary action after the value statement',
  );

const pairs = (role: string, emphasizeLast = false) =>
  slot(
    'list',
    role,
    'R05: label and value rows are easy to scan',
    true,
    emphasizeLast
      ? { variant: 'rows', emphasizeLast: true }
      : { variant: 'rows' },
  );

const heading = (role: string) =>
  slot('heading', role, 'R01: the heading names the one job of the email');

const hero = (role: string) =>
  slot('hero', role, 'R04: the headline gives the reason to read on');

const support = () =>
  slot('text', 'support', 'R10: one support route, no extra choices');

const recipe = (value: Recipe): Recipe => value;

export const RECIPES: Record<EmailType, Recipe> = {
  verification: recipe({
    type: 'verification',
    readerState: 'Just signed up',
    job: 'Confirm the email address',
    legalClass: 'transactional',
    legalAmbiguous: false,
    slots: [
      header(),
      heading('the step'),
      lead('who asked'),
      action(true),
      slot(
        'text',
        'expiry and ignore',
        'R22,R23: state the expiry and what to do if it was not you',
      ),
      footer(false),
    ],
    primaryAction: {
      kind: 'button',
      labelExamples: ['Verify email', 'Confirm email'],
      urlVariable: 'verify_url',
      fallbackUrl: true,
    },
    secondaryButtonAllowed: false,
    mustMention: ['expiry', 'ignore'],
    forbidden: ['Promotion', 'A second action', 'Urgency words'],
    variables: [
      { key: 'verify_url', type: 'string' },
      { key: 'expiry_hours', type: 'number', fallback: 24 },
    ],
    subjectHint: 'Name the step: "Verify your email for Acme"',
    preheaderHint: SECURITY_PREHEADER,
  }),
  otp: recipe({
    type: 'otp',
    readerState: 'In the middle of a login',
    job: 'Get the code',
    legalClass: 'transactional',
    legalAmbiguous: false,
    slots: [
      header(),
      heading('the step'),
      lead('who asked'),
      slot(
        'code',
        'the code',
        'R07: the code is the action, on the first screen',
      ),
      slot(
        'text',
        'expiry, do not share, ignore',
        'R22,R23: state the expiry and what to do if it was not you',
      ),
      footer(false),
    ],
    primaryAction: {
      kind: 'code',
      labelExamples: ['{{{otp_code}}}'],
      urlVariable: null,
      fallbackUrl: false,
    },
    secondaryButtonAllowed: false,
    mustMention: ['expiry', 'ignore'],
    forbidden: [
      'A button',
      'A link as the main action',
      'The code in the subject',
    ],
    variables: [
      { key: 'otp_code', type: 'string' },
      { key: 'expiry_minutes', type: 'number', fallback: 10 },
    ],
    subjectHint: '"Your Acme sign-in code"',
    preheaderHint: SECURITY_PREHEADER,
  }),
  password_reset: recipe({
    type: 'password_reset',
    readerState: 'Forgot the password, or did not ask',
    job: 'Set a new password',
    legalClass: 'transactional',
    legalAmbiguous: false,
    slots: [
      header(),
      heading('the step'),
      slot(
        'text',
        'which account',
        'R23: say who asked, so the reader can judge the request',
      ),
      action(true),
      slot(
        'text',
        'expiry',
        'R22: a stated expiry removes doubt and limits risk',
      ),
      slot(
        'callout',
        'not you',
        'R23,R25: tell the reader what to do if the request is not theirs',
      ),
      footer(false),
    ],
    primaryAction: {
      kind: 'button',
      labelExamples: ['Reset password'],
      urlVariable: 'reset_url',
      fallbackUrl: true,
    },
    secondaryButtonAllowed: false,
    mustMention: ['expiry', 'ignore', 'domain'],
    forbidden: ['A password', 'Urgency words', 'Promotion'],
    variables: [
      { key: 'reset_url', type: 'string' },
      { key: 'expiry_minutes', type: 'number', fallback: 60 },
      { key: 'account_email', type: 'string' },
    ],
    subjectHint: '"Reset your Acme password"',
    preheaderHint: SECURITY_PREHEADER,
  }),
  welcome: recipe({
    type: 'welcome',
    readerState: 'Just joined, still evaluating',
    job: 'Take the first step',
    legalClass: 'transactional',
    legalAmbiguous: true,
    slots: [
      header(),
      hero('welcome'),
      lead('the first step'),
      action(),
      slot(
        'list',
        'three steps',
        'R05: three short steps are easy to scan',
        false,
      ),
      support(),
      footer(false),
    ],
    primaryAction: {
      kind: 'button',
      labelExamples: ['Get started'],
      urlVariable: 'get_started_url',
      fallbackUrl: false,
    },
    secondaryButtonAllowed: false,
    mustMention: [],
    forbidden: ['More than 3 list items', 'More than one offer', 'Promotion'],
    variables: [
      { key: 'user_name', type: 'string', fallback: 'there' },
      { key: 'get_started_url', type: 'string' },
    ],
    subjectHint: '"Welcome to Acme: your first step"',
    preheaderHint: FACT_PREHEADER,
  }),
  invitation: recipe({
    type: 'invitation',
    readerState: 'Invited by a person',
    job: 'Decide to join',
    legalClass: 'transactional',
    legalAmbiguous: false,
    slots: [
      header(),
      slot(
        'heading',
        'who invites, to what',
        'R23: say who invites the reader and to what',
      ),
      lead('what the team is'),
      action(true),
      slot(
        'text',
        'expiry and ignore',
        'R22,R23: state the expiry and what to do if it was not expected',
      ),
      footer(false),
    ],
    primaryAction: {
      kind: 'button',
      labelExamples: ['Accept invitation', 'Join the team'],
      urlVariable: 'invite_url',
      fallbackUrl: true,
    },
    secondaryButtonAllowed: false,
    mustMention: ['expiry', 'ignore', 'who'],
    forbidden: ['Product news'],
    variables: [
      { key: 'inviter_name', type: 'string', fallback: 'A teammate' },
      { key: 'team_name', type: 'string', fallback: 'the team' },
      { key: 'invite_url', type: 'string' },
      { key: 'expiry_days', type: 'number', fallback: 7 },
    ],
    subjectHint: '"{{{inviter_name}}} invited you to {{{team_name}}}"',
    preheaderHint: SECURITY_PREHEADER,
  }),
  receipt: recipe({
    type: 'receipt',
    readerState: 'Paid',
    job: 'Verify the payment',
    legalClass: 'transactional',
    legalAmbiguous: false,
    slots: [
      header(),
      heading('the payment'),
      lead('amount and date'),
      pairs('order rows', true),
      action(),
      support(),
      footer(false),
    ],
    primaryAction: {
      kind: 'button',
      labelExamples: ['View receipt'],
      urlVariable: 'receipt_url',
      fallbackUrl: false,
    },
    secondaryButtonAllowed: false,
    mustMention: [],
    forbidden: ['Upsell', 'Cross-sell'],
    variables: [
      { key: 'order_id', type: 'string' },
      { key: 'order_date', type: 'string' },
      { key: 'item_summary', type: 'string' },
      { key: 'tax_amount', type: 'string' },
      { key: 'total_amount', type: 'string' },
      { key: 'receipt_url', type: 'string' },
    ],
    subjectHint: '"Your Acme receipt {{{order_id}}}"',
    preheaderHint: FACT_PREHEADER,
  }),
  order_shipped: recipe({
    type: 'order_shipped',
    readerState: 'Waits for a parcel',
    job: 'Know where it is',
    legalClass: 'transactional',
    legalAmbiguous: false,
    slots: [
      header(),
      heading('the state'),
      lead('state and arrival'),
      action(),
      pairs('order, carrier, tracking number'),
      footer(false),
    ],
    primaryAction: {
      kind: 'button',
      labelExamples: ['Track order'],
      urlVariable: 'tracking_url',
      fallbackUrl: false,
    },
    secondaryButtonAllowed: false,
    mustMention: [],
    forbidden: ['Cross-sell'],
    variables: [
      { key: 'order_id', type: 'string' },
      { key: 'carrier', type: 'string' },
      { key: 'tracking_number', type: 'string' },
      { key: 'tracking_url', type: 'string' },
      { key: 'delivery_estimate', type: 'string' },
    ],
    subjectHint: '"Your order {{{order_id}}} is on its way"',
    preheaderHint: FACT_PREHEADER,
  }),
  payment_failed: recipe({
    type: 'payment_failed',
    readerState: 'Worried',
    job: 'Fix the payment',
    legalClass: 'transactional',
    legalAmbiguous: false,
    slots: [
      header(),
      heading('the problem'),
      lead('plain statement and amount'),
      action(),
      slot(
        'callout',
        'what happens next',
        'R43: a titled callout says what happens and when',
      ),
      support(),
      footer(false),
    ],
    primaryAction: {
      kind: 'button',
      labelExamples: ['Update payment'],
      urlVariable: 'update_payment_url',
      fallbackUrl: false,
    },
    secondaryButtonAllowed: false,
    mustMention: [],
    forbidden: [
      'Blame',
      'A deadline that is not the real retry date',
      'Promotion',
    ],
    variables: [
      { key: 'amount_due', type: 'string' },
      { key: 'card_last4', type: 'string' },
      { key: 'retry_date', type: 'string' },
      { key: 'update_payment_url', type: 'string' },
    ],
    subjectHint: '"Your payment did not go through"',
    preheaderHint: FACT_PREHEADER,
  }),
  trial_ending: recipe({
    type: 'trial_ending',
    readerState: 'Decides to pay or not',
    job: 'Keep access',
    legalClass: 'transactional',
    legalAmbiguous: true,
    slots: [
      header(),
      slot(
        'heading',
        'true end date',
        'R27: the real end date, from a variable',
      ),
      lead('what stays'),
      pairs('plan and price'),
      action(),
      slot('text', 'how to cancel', 'R10: a clear cancel route builds trust'),
      footer(false),
    ],
    primaryAction: {
      kind: 'button',
      labelExamples: ['Choose a plan'],
      urlVariable: 'upgrade_url',
      fallbackUrl: false,
    },
    secondaryButtonAllowed: false,
    mustMention: [],
    forbidden: ['A false deadline', 'A hidden cancel route'],
    variables: [
      { key: 'trial_end_date', type: 'string' },
      { key: 'plan_name', type: 'string' },
      { key: 'plan_price', type: 'string' },
      { key: 'upgrade_url', type: 'string' },
      { key: 'manage_url', type: 'string' },
    ],
    subjectHint: '"Your trial ends on {{{trial_end_date}}}"',
    preheaderHint: FACT_PREHEADER,
  }),
  renewal: recipe({
    type: 'renewal',
    readerState: 'Wants no surprise charge',
    job: 'Know the charge',
    legalClass: 'transactional',
    legalAmbiguous: false,
    slots: [
      header(),
      heading('the renewal'),
      lead('date and amount'),
      pairs('plan rows'),
      action(),
      slot('text', 'how to cancel', 'R10: a clear cancel route builds trust'),
      footer(false),
    ],
    primaryAction: {
      kind: 'button',
      labelExamples: ['Manage subscription'],
      urlVariable: 'manage_url',
      fallbackUrl: false,
    },
    secondaryButtonAllowed: false,
    mustMention: [],
    forbidden: ['Upsell'],
    variables: [
      { key: 'renewal_date', type: 'string' },
      { key: 'renewal_amount', type: 'string' },
      { key: 'plan_name', type: 'string' },
      { key: 'manage_url', type: 'string' },
    ],
    subjectHint: '"Your plan renews on {{{renewal_date}}}"',
    preheaderHint: FACT_PREHEADER,
  }),
  security_alert: recipe({
    type: 'security_alert',
    readerState: 'Must confirm or stop an event',
    job: 'Confirm or stop the event',
    legalClass: 'transactional',
    legalAmbiguous: false,
    slots: [
      header(),
      heading('the event'),
      slot(
        'text',
        'what happened',
        'R23: say what happened and that no action is needed if it was the reader',
      ),
      pairs('time, device, location'),
      action(),
      slot('text', 'domain', 'R25: name the domain so the reader can check it'),
      footer(false),
    ],
    primaryAction: {
      kind: 'button',
      labelExamples: ['Review activity'],
      urlVariable: 'review_url',
      fallbackUrl: false,
    },
    secondaryButtonAllowed: false,
    mustMention: ['ignore', 'domain'],
    forbidden: ['Promotion', 'Fear words'],
    variables: [
      { key: 'event_time', type: 'string' },
      { key: 'device_name', type: 'string' },
      { key: 'location', type: 'string' },
      { key: 'ip_address', type: 'string' },
      { key: 'review_url', type: 'string' },
    ],
    subjectHint: '"New sign-in to your Acme account"',
    preheaderHint: SECURITY_PREHEADER,
  }),
  product_update: recipe({
    type: 'product_update',
    readerState: 'Curious, scans',
    job: 'See what changed',
    legalClass: 'marketing',
    legalAmbiguous: false,
    slots: [
      header(),
      hero('the change'),
      lead('the benefit'),
      action(),
      slot(
        'image',
        'screenshot',
        'R40: an image adds to the copy and never replaces it',
        false,
      ),
      slot('heading', 'details', 'R05: a level-2 heading starts the details'),
      slot('list', 'changes', 'R05: two or three changes, each with a benefit'),
      footer(true),
    ],
    primaryAction: {
      kind: 'button',
      labelExamples: ['Read the update', 'Try it now'],
      urlVariable: 'update_url',
      fallbackUrl: false,
    },
    secondaryButtonAllowed: false,
    mustMention: [],
    forbidden: ['More than one offer'],
    variables: [{ key: 'update_url', type: 'string' }],
    subjectHint: 'Name the change, not "Product update"',
    preheaderHint: BENEFIT_PREHEADER,
  }),
  newsletter: recipe({
    type: 'newsletter',
    readerState: 'Regular reader, scans',
    job: 'Read the lead story',
    legalClass: 'marketing',
    legalAmbiguous: false,
    slots: [
      header(),
      hero('lead story'),
      lead('lead story summary'),
      action(),
      slot(
        'divider',
        'section break',
        'R05: a rule separates the lead story from the rest',
      ),
      slot('heading', 'second story', 'R05: a level-2 heading per story'),
      slot('text', 'second story', 'R47: one short paragraph per story'),
      slot('heading', 'third story', 'R05: a level-2 heading per story', false),
      slot('text', 'third story', 'R47: one short paragraph per story', false),
      slot('columns', 'cards', 'R35: two cards that stack on a phone', false),
      footer(true),
    ],
    primaryAction: {
      kind: 'button',
      labelExamples: ['Read the story'],
      urlVariable: 'lead_url',
      fallbackUrl: false,
    },
    secondaryButtonAllowed: false,
    mustMention: [],
    forbidden: ['More than 6 links in the body'],
    variables: [
      { key: 'issue_number', type: 'number' },
      { key: 'lead_url', type: 'string' },
    ],
    subjectHint: 'The lead story',
    preheaderHint: BENEFIT_PREHEADER,
  }),
  promotion: recipe({
    type: 'promotion',
    readerState: 'Low intent',
    job: 'Give a reason to buy',
    legalClass: 'marketing',
    legalAmbiguous: false,
    slots: [
      header(),
      hero('the offer'),
      slot('text', 'real end date', 'R27: the real end date, from a variable'),
      action(),
      slot(
        'image',
        'product',
        'R40: an image adds to the copy and never replaces it',
        false,
      ),
      slot('code', 'offer code', 'R12: the offer code is live text', false),
      slot('text', 'terms', 'R28: plain terms, no scarcity claim'),
      footer(true),
    ],
    primaryAction: {
      kind: 'button',
      labelExamples: ['Shop the offer'],
      urlVariable: 'shop_url',
      fallbackUrl: false,
    },
    secondaryButtonAllowed: false,
    mustMention: [],
    forbidden: ['A countdown', 'Scarcity claims'],
    variables: [
      { key: 'offer_code', type: 'string' },
      { key: 'offer_end_date', type: 'string' },
      { key: 'shop_url', type: 'string' },
    ],
    subjectHint: 'The offer and the real end date',
    preheaderHint: BENEFIT_PREHEADER,
  }),
  abandoned_cart: recipe({
    type: 'abandoned_cart',
    readerState: 'Was distracted',
    job: 'Return to the cart',
    legalClass: 'marketing',
    legalAmbiguous: false,
    slots: [
      header(),
      heading('the cart'),
      lead('what is waiting'),
      slot(
        'image',
        'item',
        'R40: an image adds to the copy and never replaces it',
        false,
      ),
      pairs('item and price'),
      action(),
      slot('text', 'help', 'R47: one short help line', false),
      footer(true),
    ],
    primaryAction: {
      kind: 'button',
      labelExamples: ['Return to cart'],
      urlVariable: 'cart_url',
      fallbackUrl: false,
    },
    secondaryButtonAllowed: false,
    mustMention: [],
    forbidden: ['A discount (unless the prompt asks)', 'Pressure claims'],
    variables: [
      { key: 'item_name', type: 'string' },
      { key: 'item_price', type: 'string' },
      { key: 'item_image_url', type: 'string' },
      { key: 'cart_url', type: 'string' },
    ],
    subjectHint: '"You left {{{item_name}}} in your cart"',
    preheaderHint: BENEFIT_PREHEADER,
  }),
  feedback: recipe({
    type: 'feedback',
    readerState: 'Just used the product',
    job: 'Answer one question with little effort',
    legalClass: 'transactional',
    legalAmbiguous: true,
    slots: [
      header(),
      slot('heading', 'one question', 'R01: one question is the one job'),
      slot('text', 'one line', 'R47: one short line, little effort'),
      action(),
      footer(false),
    ],
    primaryAction: {
      kind: 'button',
      labelExamples: ['Rate your experience'],
      urlVariable: 'survey_url',
      fallbackUrl: false,
    },
    secondaryButtonAllowed: false,
    mustMention: [],
    forbidden: ['More than one question'],
    variables: [{ key: 'survey_url', type: 'string' }],
    subjectHint: 'The question',
    preheaderHint: FACT_PREHEADER,
  }),
  winback: recipe({
    type: 'winback',
    readerState: 'Lapsed, possibly not interested',
    job: 'See one change',
    legalClass: 'marketing',
    legalAmbiguous: false,
    slots: [
      header(),
      hero('the one change'),
      lead('the one change'),
      action(),
      slot('list', 'details', 'R05: short items are easy to scan', false),
      slot('text', 'closing', 'R47: one short closing line'),
      footer(true),
    ],
    primaryAction: {
      kind: 'button',
      labelExamples: ['See what is new'],
      urlVariable: 'return_url',
      fallbackUrl: false,
    },
    secondaryButtonAllowed: false,
    mustMention: [],
    forbidden: ['Guilt', 'False urgency'],
    variables: [{ key: 'return_url', type: 'string' }],
    subjectHint: 'The one change',
    preheaderHint: BENEFIT_PREHEADER,
  }),
  event: recipe({
    type: 'event',
    readerState: 'Decides to attend',
    job: 'Know the date and reserve a seat',
    legalClass: 'transactional',
    legalAmbiguous: true,
    slots: [
      header(),
      hero('event name'),
      pairs('date, time and timezone, place'),
      action(),
      slot('text', 'agenda', 'R05: the agenda comes after the date', false),
      slot(
        'button',
        'add to calendar',
        'R11: one secondary action for the calendar',
        false,
        {
          variant: 'secondary',
        },
      ),
      footer(false),
    ],
    primaryAction: {
      kind: 'button',
      labelExamples: ['Reserve my seat'],
      urlVariable: 'rsvp_url',
      fallbackUrl: false,
    },
    secondaryButtonAllowed: true,
    mustMention: [],
    forbidden: ['Agenda above the date'],
    variables: [
      { key: 'event_name', type: 'string' },
      { key: 'event_date', type: 'string' },
      { key: 'event_time', type: 'string' },
      { key: 'event_timezone', type: 'string' },
      { key: 'event_location', type: 'string' },
      { key: 'rsvp_url', type: 'string' },
      { key: 'calendar_url', type: 'string' },
    ],
    subjectHint: 'Event name and date',
    preheaderHint: FACT_PREHEADER,
  }),
  account_data: recipe({
    type: 'account_data',
    readerState: 'Anxious',
    job: 'Get proof and keep control',
    legalClass: 'transactional',
    legalAmbiguous: false,
    slots: [
      header(),
      heading('what was done'),
      lead('what was done and when'),
      action(),
      slot(
        'callout',
        'expiry and undo',
        'R27: the real expiry of the export and how to undo',
      ),
      support(),
      footer(false),
    ],
    primaryAction: {
      kind: 'button',
      labelExamples: ['Download export'],
      urlVariable: 'export_url',
      fallbackUrl: false,
    },
    secondaryButtonAllowed: false,
    mustMention: ['expiry'],
    forbidden: ['Upsell', 'Retention pressure'],
    variables: [
      { key: 'request_date', type: 'string' },
      { key: 'export_url', type: 'string' },
      { key: 'expiry_days', type: 'number', fallback: 7 },
    ],
    subjectHint: '"Your data export is ready"',
    preheaderHint: FACT_PREHEADER,
  }),
};

export const actionSlotIndex = (value: Recipe): number =>
  value.slots.findIndex((entry) =>
    value.primaryAction.kind === 'code'
      ? entry.block === 'code'
      : entry.block === 'button' && entry.props?.variant !== 'secondary',
  );

const slotLabel = (entry: Slot): string => {
  const name = entry.props?.variant
    ? `${entry.block}(${entry.props.variant})`
    : entry.block;
  return entry.required ? `${name}: ${entry.role}` : `[${name}: ${entry.role}]`;
};

export const recipePrompt = (type: EmailType): string => {
  const value = RECIPES[type];
  const lines = [
    `Reader: ${value.readerState}. Job: ${value.job}.`,
    `Legal class: ${value.legalClass}.`,
    `Blocks in order (optional in brackets): ${value.slots.map(slotLabel).join('; ')}.`,
    value.primaryAction.kind === 'code'
      ? 'Action: the code block holds {{{otp_code}}}. No button.'
      : `Action: one primary button, label like "${value.primaryAction.labelExamples[0]}", href {{{${value.primaryAction.urlVariable}}}}.${value.primaryAction.fallbackUrl ? ' Write button.note: a short sentence above the raw link.' : ''}`,
    value.mustMention.length > 0
      ? `Must mention: ${value.mustMention.join(', ')}.`
      : '',
    `Must not contain: ${value.forbidden.join(', ')}.`,
    `Variables: ${value.variables.map((entry) => `{{{${entry.key}}}}`).join(', ')}.`,
    `Subject: ${value.subjectHint}. Preheader: ${value.preheaderHint}`,
  ];
  return lines.filter((line) => line !== '').join('\n');
};

export interface SlotMatch {
  slots: number[];
  missing: number[];
}

const slotMatches = (
  entry: Slot,
  block: { type: BlockType; variant?: string },
): boolean => {
  if (entry.block !== block.type) {
    return false;
  }
  const expected =
    entry.props?.variant ?? (entry.block === 'button' ? 'primary' : undefined);
  return expected === undefined || block.variant === expected;
};

export const matchSlots = (
  blocks: ReadonlyArray<{ type: BlockType; variant?: string }>,
  value: Recipe,
): SlotMatch => {
  const assigned: number[] = [];
  let pointer = 0;
  for (const block of blocks) {
    let found = -1;
    for (let index = pointer; index < value.slots.length; index += 1) {
      if (slotMatches(value.slots[index], block)) {
        found = index;
        break;
      }
      if (value.slots[index].required) {
        break;
      }
    }
    assigned.push(found);
    if (found !== -1) {
      pointer = found + 1;
    }
  }
  const missing = value.slots
    .map((entry, index) => ({ entry, index }))
    .filter(({ entry, index }) => entry.required && !assigned.includes(index))
    .map(({ index }) => index);
  return { slots: assigned, missing };
};
