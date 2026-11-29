import { collectUsedKeys } from '../../../src/engine/ast/variables';
import { RECIPES } from '../../../src/engine/design/recipes';
import type {
  Block,
  EmailAst,
  EmailType,
  Item,
  TemplateVariable,
} from '../../../src/engine/types';

const item = (fields: Partial<Item>): Item => ({
  title: '',
  text: '',
  href: '',
  src: '',
  alt: '',
  ...fields,
});

const header = (align: 'left' | 'center' = 'left'): Block => ({
  type: 'header',
  why: 'R29: the same logo and name on every email builds recognition',
  align,
});

const footer = (
  variant: 'transactional' | 'marketing',
  text: string,
): Block => ({
  type: 'footer',
  why:
    variant === 'marketing'
      ? 'R31: address and unsubscribe link, printed by code'
      : 'R33: a transactional footer with no promotion',
  variant,
  align: 'left',
  text,
  items: [item({ title: 'Help center', href: 'https://acme.com/help' })],
});

const heading = (text: string, variant: 'h1' | 'h2' | 'h3' = 'h1'): Block => ({
  type: 'heading',
  why: 'R01: the heading names the one job of the email',
  variant,
  align: 'left',
  text,
});

const text = (
  value: string,
  why = 'R04: the first sentence says what happened and what to do',
  variant: 'body' | 'lead' | 'muted' = 'body',
): Block => ({ type: 'text', why, variant, align: 'left', text: value });

const button = (
  label: string,
  href: string,
  note = '',
  variant: 'primary' | 'secondary' = 'primary',
): Block => ({
  type: 'button',
  why: note
    ? 'R07,R21: one primary action after the reason, with the raw link'
    : 'R07: one primary action after the value statement',
  variant,
  align: 'left',
  text: label,
  href,
  note,
});

const rows = (entries: Array<[string, string]>): Block => ({
  type: 'list',
  why: 'R05: label and value rows are easy to scan',
  variant: 'rows',
  items: entries.map(([title, value]) => item({ title, text: value })),
});

const hero = (
  title: string,
  body: string,
  align: 'left' | 'center' = 'left',
  src = '',
  alt = '',
): Block => ({
  type: 'hero',
  why: 'R04: the headline gives the reason to read on',
  align,
  title,
  text: body,
  src,
  alt,
});

const callout = (
  variant: 'info' | 'success' | 'warning' | 'danger',
  title: string,
  body: string,
  why = 'R43: a titled callout says what happens and when',
): Block => ({ type: 'callout', why, variant, title, text: body });

const declare = (ast: Omit<EmailAst, 'variables'>): EmailAst => {
  const recipe = RECIPES[ast.type];
  const full: EmailAst = { ...ast, variables: [] };
  const keys = collectUsedKeys(full);
  full.variables = keys.map((key): TemplateVariable => {
    const known = recipe.variables.find((entry) => entry.key === key);
    const variable: TemplateVariable = { key, type: known?.type ?? 'string' };
    if (known?.fallback !== undefined) {
      variable.fallbackValue = known.fallback;
    }
    return variable;
  });
  return full;
};

const base = (type: EmailType) => ({
  schemaVersion: 1 as const,
  type,
  rationale: `${type}: follow the recipe, one job, one action.`,
});

const TRANSACTIONAL_FOOTER =
  'You receive this email because of activity on your Acme account.';
const MARKETING_FOOTER =
  'You receive this email because you subscribed to Acme news.';

export const FIXTURE_ASTS: Record<EmailType, EmailAst> = {
  verification: declare({
    ...base('verification'),
    subject: 'Verify your email for Acme',
    preheader: 'Confirm your address to finish setting up your account.',
    blocks: [
      header(),
      heading('Verify your email'),
      text(
        'You created an Acme account with this address. Confirm it to finish the setup.',
        'R23: say who asked, so the reader can judge the request',
      ),
      button(
        'Verify email',
        '{{{verify_url}}}',
        'If the button does not work, copy this link into your browser:',
      ),
      text(
        'This link expires in {{{expiry_hours}}} hours. If you did not sign up, ignore this email.',
        'R22,R23: state the expiry and what to do if it was not you',
      ),
      footer('transactional', TRANSACTIONAL_FOOTER),
    ],
  }),
  otp: declare({
    ...base('otp'),
    subject: 'Your Acme sign-in code',
    preheader:
      'Use this code to finish signing in. It expires in a few minutes.',
    blocks: [
      header(),
      heading('Your sign-in code'),
      text(
        'Someone is signing in to your Acme account. Enter this code to continue.',
      ),
      {
        type: 'code',
        why: 'R07: the code is the action, on the first screen',
        align: 'left',
        title: 'Sign-in code',
        text: '{{{otp_code}}}',
        note: 'Do not share this code with anyone.',
      },
      text(
        'The code expires in {{{expiry_minutes}}} minutes. If you did not try to sign in, ignore this email.',
        'R22,R23: state the expiry and what to do if it was not you',
      ),
      footer('transactional', TRANSACTIONAL_FOOTER),
    ],
  }),
  password_reset: declare({
    ...base('password_reset'),
    subject: 'Reset your Acme password',
    preheader:
      'Use the link in this email to choose a new password. It expires soon.',
    blocks: [
      header(),
      heading('Reset your password'),
      text(
        'Hi {{{first_name}}}, we received a request to reset the password for {{{account_email}}}.',
        'R23: say who asked, so the reader can judge the request',
      ),
      button(
        'Reset password',
        '{{{reset_url}}}',
        'If the button does not work, copy this link into your browser:',
      ),
      text(
        'This link expires in {{{expiry_minutes}}} minutes. You can use it one time.',
        'R22: a stated expiry removes doubt and limits risk',
      ),
      callout(
        'info',
        'Did you not ask for this?',
        'Ignore this email. Your password stays the same. Acme never asks for your password by email. If you are not sure, go to acme.com directly.',
        'R23,R25: tell the reader what to do if the request is not theirs',
      ),
      footer(
        'transactional',
        'You receive this email because a password reset was requested for your Acme account.',
      ),
    ],
  }),
  welcome: declare({
    ...base('welcome'),
    subject: 'Welcome to Acme: your first step',
    preheader:
      'Your account is ready. Here is the one thing to do first today.',
    blocks: [
      header('center'),
      hero(
        'Welcome to Acme, {{{user_name}}}',
        'Your account is ready.',
        'center',
        'https://acme.com/img/welcome.png',
        'The Acme dashboard on a laptop',
      ),
      text(
        'Create your first project to see how Acme works with your own data.',
      ),
      button('Get started', '{{{get_started_url}}}'),
      {
        type: 'list',
        why: 'R05: three short steps are easy to scan',
        variant: 'number',
        items: [
          item({ text: 'Create a project.' }),
          item({ text: 'Invite a teammate.' }),
          item({ text: 'Connect your **first** data source.' }),
        ],
      },
      text(
        'Questions? Reply to this email or visit the [help center](https://acme.com/help).',
        'R10: one support route, no extra choices',
      ),
      footer(
        'transactional',
        'You receive this email because you created an Acme account.',
      ),
    ],
  }),
  invitation: declare({
    ...base('invitation'),
    subject: '{{{inviter_name}}} invited you to {{{team_name}}}',
    preheader:
      'Accept the invitation to join the team on Acme. It expires in a week.',
    blocks: [
      header(),
      {
        type: 'heading',
        why: 'R23: say who invites the reader and to what',
        variant: 'h1',
        align: 'left',
        text: '{{{inviter_name}}} invited you to {{{team_name}}}',
      },
      text('Join the team on Acme to see its projects and work together.'),
      button(
        'Accept invitation',
        '{{{invite_url}}}',
        'If the button does not work, copy this link into your browser:',
      ),
      text(
        'The invitation expires in {{{expiry_days}}} days. If you did not expect it, ignore this email.',
        'R22,R23: state the expiry and what to do if it was not expected',
      ),
      footer(
        'transactional',
        'You receive this email because a member of an Acme team invited you.',
      ),
    ],
  }),
  receipt: declare({
    ...base('receipt'),
    subject: 'Your Acme receipt {{{order_id}}}',
    preheader:
      'We received your payment of {{{total_amount}}}. Keep this for your records.',
    blocks: [
      header(),
      heading('Thanks for your payment'),
      text('We received {{{total_amount}}} on {{{order_date}}}.'),
      rows([
        ['Order', '{{{order_id}}}'],
        ['Items', '{{{item_summary}}}'],
        ['Tax', '{{{tax_amount}}}'],
        ['Total', '{{{total_amount}}}'],
      ]),
      button('View receipt', '{{{receipt_url}}}'),
      text(
        'Questions about this payment? Visit the [help center](https://acme.com/help).',
        'R10: one support route, no extra choices',
      ),
      footer(
        'transactional',
        'You receive this email because you paid for an Acme order.',
      ),
    ],
  }),
  order_shipped: declare({
    ...base('order_shipped'),
    subject: 'Your order {{{order_id}}} is on its way',
    preheader:
      'It should arrive by {{{delivery_estimate}}}. Track it at any time.',
    blocks: [
      header(),
      heading('Your order is on its way'),
      text(
        'Your order left our warehouse. It should arrive by {{{delivery_estimate}}}.',
      ),
      button('Track order', '{{{tracking_url}}}'),
      rows([
        ['Order', '{{{order_id}}}'],
        ['Carrier', '{{{carrier}}}'],
        ['Tracking number', '{{{tracking_number}}}'],
      ]),
      footer(
        'transactional',
        'You receive this email because you placed an order with Acme.',
      ),
    ],
  }),
  payment_failed: declare({
    ...base('payment_failed'),
    subject: 'Your payment did not go through',
    preheader:
      'We could not charge {{{amount_due}}} to your card. Update it to keep access.',
    blocks: [
      header(),
      heading('Your payment did not go through'),
      text(
        'We could not charge {{{amount_due}}} to the card ending in {{{card_last4}}}.',
      ),
      button('Update payment', '{{{update_payment_url}}}'),
      callout(
        'warning',
        'What happens next',
        'We will try again on {{{retry_date}}}. Your account stays active until then.',
      ),
      text(
        'Need help? Visit the [help center](https://acme.com/help).',
        'R10: one support route, no extra choices',
      ),
      footer(
        'transactional',
        'You receive this email because you have a paid Acme plan.',
      ),
    ],
  }),
  trial_ending: declare({
    ...base('trial_ending'),
    subject: 'Your trial ends on {{{trial_end_date}}}',
    preheader:
      'Choose a plan to keep your projects and settings after the trial.',
    blocks: [
      header(),
      {
        type: 'heading',
        why: 'R27: the real end date, from a variable',
        variant: 'h1',
        align: 'left',
        text: 'Your trial ends on {{{trial_end_date}}}',
      },
      text(
        'Your projects and settings stay safe. Choose a plan to keep working with them.',
      ),
      rows([
        ['Plan', '{{{plan_name}}}'],
        ['Price', '{{{plan_price}}}'],
      ]),
      button('Choose a plan', '{{{upgrade_url}}}'),
      text(
        'Do not want to continue? You can [manage your account](https://acme.com/account) at any time.',
        'R10: a clear cancel route builds trust',
      ),
      footer(
        'transactional',
        'You receive this email because you started an Acme trial.',
      ),
    ],
  }),
  renewal: declare({
    ...base('renewal'),
    subject: 'Your plan renews on {{{renewal_date}}}',
    preheader:
      'We will charge {{{renewal_amount}}} to your saved card on that day.',
    blocks: [
      header(),
      heading('Your plan renews soon'),
      text(
        'On {{{renewal_date}}} we will charge {{{renewal_amount}}} for your plan.',
      ),
      rows([
        ['Plan', '{{{plan_name}}}'],
        ['Amount', '{{{renewal_amount}}}'],
        ['Date', '{{{renewal_date}}}'],
      ]),
      button('Manage subscription', '{{{manage_url}}}'),
      text(
        'You can cancel before the renewal date in your account settings.',
        'R10: a clear cancel route builds trust',
      ),
      footer(
        'transactional',
        'You receive this email because you have a paid Acme plan.',
      ),
    ],
  }),
  security_alert: declare({
    ...base('security_alert'),
    subject: 'New sign-in to your Acme account',
    preheader:
      'We noticed a sign-in from a new device. If this was you, do nothing.',
    blocks: [
      header(),
      heading('New sign-in to your account'),
      text(
        'Someone signed in to your Acme account from a new device. If this was you, do nothing.',
        'R23: say what happened and that no action is needed if it was the reader',
      ),
      rows([
        ['Time', '{{{event_time}}}'],
        ['Device', '{{{device_name}}}'],
        ['Location', '{{{location}}}'],
        ['IP address', '{{{ip_address}}}'],
      ]),
      button('Review activity', '{{{review_url}}}'),
      text(
        'If this was not you, review your activity on acme.com and change your password there.',
        'R25: name the domain so the reader can check it',
      ),
      footer(
        'transactional',
        'You receive this email because of a sign-in to your Acme account.',
      ),
    ],
  }),
  product_update: declare({
    ...base('product_update'),
    subject: 'Acme now exports reports to PDF',
    preheader:
      'Share a finished report with anyone in two clicks, no account needed.',
    blocks: [
      header(),
      hero(
        'Export any report to PDF',
        'Share results with people who do not use Acme.',
      ),
      text(
        'Open a report and choose Export. Acme builds a clean PDF in seconds.',
      ),
      button('Read the update', '{{{update_url}}}'),
      {
        type: 'image',
        why: 'R40: an image adds to the copy and never replaces it',
        align: 'left',
        src: 'https://acme.com/img/pdf-export.png',
        alt: 'A report exported as a PDF',
        href: '',
        note: 'The new Export menu.',
      },
      heading('What else is new', 'h2'),
      {
        type: 'list',
        why: 'R05: two or three changes, each with a benefit',
        variant: 'bullet',
        items: [
          item({ text: 'Faster charts: large reports load twice as fast.' }),
          item({ text: 'Dark mode: easier on the eyes at night.' }),
        ],
      },
      footer('marketing', MARKETING_FOOTER),
    ],
  }),
  newsletter: declare({
    ...base('newsletter'),
    subject: 'Issue {{{issue_number}}}: how teams plan with Acme',
    preheader:
      'A short story about planning, two product tips, and one community link.',
    blocks: [
      header(),
      hero(
        'How teams plan with Acme',
        'Three teams share the habits that keep their weeks calm.',
      ),
      text(
        'This issue looks at weekly planning and what changed for each team.',
      ),
      button('Read the story', '{{{lead_url}}}'),
      {
        type: 'divider',
        why: 'R05: a rule separates the lead story from the rest',
      },
      heading('Tip: saved views', 'h2'),
      text(
        'Save a filter once and open it from the sidebar every day.',
        'R47: one short paragraph per story',
      ),
      {
        type: 'columns',
        why: 'R35: two cards that stack on a phone',
        items: [
          item({
            title: 'Read the guide',
            text: 'Plan a sprint in ten minutes.',
            href: 'https://acme.com/guides/sprint',
            src: 'https://acme.com/img/guide.png',
            alt: 'A sprint board',
          }),
          item({
            title: 'Join the forum',
            text: 'Ask other teams how they plan.',
            href: 'https://acme.com/forum',
          }),
        ],
      },
      footer('marketing', MARKETING_FOOTER),
    ],
  }),
  promotion: declare({
    ...base('promotion'),
    subject: '20% off Acme Pro until {{{offer_end_date}}}',
    preheader:
      'Upgrade to Pro for less and get unlimited projects for your whole team.',
    blocks: [
      header(),
      hero(
        '20% off Acme Pro',
        'Unlimited projects for your whole team.',
        'center',
      ),
      text(
        'The offer ends on {{{offer_end_date}}}.',
        'R27: the real end date, from a variable',
      ),
      button('Shop the offer', '{{{shop_url}}}'),
      {
        type: 'code',
        why: 'R12: the offer code is live text',
        align: 'left',
        title: 'Your offer code',
        text: '{{{offer_code}}}',
        note: 'Enter the code at checkout.',
      },
      text(
        'The offer applies to new annual Pro plans. One code per account.',
        'R28: plain terms, no scarcity claim',
        'muted',
      ),
      footer('marketing', MARKETING_FOOTER),
    ],
  }),
  abandoned_cart: declare({
    ...base('abandoned_cart'),
    subject: 'You left {{{item_name}}} in your cart',
    preheader:
      'Your cart is saved. Pick up where you left off when you are ready.',
    blocks: [
      header(),
      heading('Your cart is waiting'),
      text('You left {{{item_name}}} in your cart. We saved it for you.'),
      {
        type: 'image',
        why: 'R40: an image adds to the copy and never replaces it',
        align: 'left',
        src: '{{{item_image_url}}}',
        alt: 'The item in your cart',
        href: '',
        note: '',
      },
      rows([
        ['Item', '{{{item_name}}}'],
        ['Price', '{{{item_price}}}'],
      ]),
      button('Return to cart', '{{{cart_url}}}'),
      text(
        'Questions about an item? Visit the [help center](https://acme.com/help).',
        'R47: one short help line',
      ),
      footer('marketing', MARKETING_FOOTER),
    ],
  }),
  feedback: declare({
    ...base('feedback'),
    subject: 'How was your first week with Acme?',
    preheader:
      'One question, one minute. Your answer shapes what we build next.',
    blocks: [
      header(),
      {
        type: 'heading',
        why: 'R01: one question is the one job',
        variant: 'h1',
        align: 'left',
        text: 'How was your first week?',
      },
      text(
        'Tell us in one click. It takes less than a minute.',
        'R47: one short line, little effort',
      ),
      button('Rate your experience', '{{{survey_url}}}'),
      footer(
        'transactional',
        'You receive this email because you use Acme. We ask for feedback at most once a month.',
      ),
    ],
  }),
  winback: declare({
    ...base('winback'),
    subject: 'Acme now syncs with your calendar',
    preheader:
      'One change since your last visit: your plans now show up next to meetings.',
    blocks: [
      header(),
      hero(
        'Your plans, next to your meetings',
        'Acme now syncs with Google and Outlook calendars.',
      ),
      text(
        'Connect a calendar once and see your tasks and meetings in one view.',
      ),
      button('See what is new', '{{{return_url}}}'),
      {
        type: 'list',
        why: 'R05: short items are easy to scan',
        variant: 'bullet',
        items: [
          item({ text: 'Two-way sync.' }),
          item({ text: 'Works with shared calendars.' }),
        ],
      },
      text(
        'Your projects are where you left them.',
        'R47: one short closing line',
      ),
      footer('marketing', MARKETING_FOOTER),
    ],
  }),
  event: declare({
    ...base('event'),
    subject: '{{{event_name}}} on {{{event_date}}}',
    preheader:
      'Join us at {{{event_location}}}. Reserve a seat while places are open.',
    blocks: [
      header(),
      hero(
        '{{{event_name}}}',
        'A half-day of talks for teams who plan with Acme.',
      ),
      rows([
        ['Date', '{{{event_date}}}'],
        ['Time', '{{{event_time}}} {{{event_timezone}}}'],
        ['Place', '{{{event_location}}}'],
      ]),
      button('Reserve my seat', '{{{rsvp_url}}}'),
      text(
        'The agenda has three talks and a question session.',
        'R05: the agenda comes after the date',
      ),
      {
        type: 'button',
        why: 'R11: one secondary action for the calendar',
        variant: 'secondary',
        align: 'left',
        text: 'Add to calendar',
        href: '{{{calendar_url}}}',
        note: '',
      },
      footer(
        'transactional',
        'You receive this email because you follow Acme events.',
      ),
    ],
  }),
  account_data: declare({
    ...base('account_data'),
    subject: 'Your data export is ready',
    preheader:
      'Download the export you requested on {{{request_date}}} from your account.',
    blocks: [
      header(),
      heading('Your data export is ready'),
      text(
        'You asked for a copy of your Acme data on {{{request_date}}}. It is ready now.',
      ),
      button('Download export', '{{{export_url}}}'),
      callout(
        'info',
        'Good to know',
        'The download link expires in {{{expiry_days}}} days. Your account stays as it is.',
        'R27: the real expiry of the export and how to undo',
      ),
      text(
        'Questions about your data? Visit the [help center](https://acme.com/help).',
        'R10: one support route, no extra choices',
      ),
      footer(
        'transactional',
        'You receive this email because you requested a data export from Acme.',
      ),
    ],
  }),
};
