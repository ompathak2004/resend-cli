import { cleanPromptText } from './prompts/wrap';

export const MANY_EMAILS_WARNING_AT = 3;
export const REDACTED = '[REDACTED]';
export const REDACTED_EMAIL = '[email]';

const SECRET_PATTERNS: RegExp[] = [
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$(?![\s\S]))/g,
  /\bre_[A-Za-z0-9_]{16,}\b/g,
  /\bcsk-[A-Za-z0-9]{16,}\b/g,
  /\bsk-[A-Za-z0-9_-]{20,}\b/g,
  /\bAKIA[0-9A-Z]{16}\b/g,
  /\bgh[pousr]_[A-Za-z0-9]{30,}\b/g,
  /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g,
];
const CARD_CANDIDATE = /\b\d(?:[ -]?\d){12,18}\b/g;
const EMAIL_ADDRESS = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;

export const passesLuhn = (digits: string): boolean => {
  let sum = 0;
  let double = false;
  for (let index = digits.length - 1; index >= 0; index -= 1) {
    let value = Number(digits[index]);
    if (double) {
      value *= 2;
      if (value > 9) {
        value -= 9;
      }
    }
    sum += value;
    double = !double;
  }
  return sum % 10 === 0;
};

export const redactSecrets = (
  prompt: string,
): { text: string; warnings: string[] } => {
  let text = prompt;
  let redacted = 0;
  for (const pattern of SECRET_PATTERNS) {
    text = text.replace(pattern, () => {
      redacted += 1;
      return REDACTED;
    });
  }
  text = text.replace(CARD_CANDIDATE, (match) => {
    const digits = match.replace(/\D/g, '');
    if (digits.length >= 13 && digits.length <= 19 && passesLuhn(digits)) {
      redacted += 1;
      return REDACTED;
    }
    return match;
  });
  const warnings: string[] = [];
  if (redacted > 0) {
    warnings.push('prompt_secret_redacted');
  }
  if ((text.match(EMAIL_ADDRESS) ?? []).length > MANY_EMAILS_WARNING_AT) {
    warnings.push('prompt_recipient_data');
  }
  return { text, warnings };
};

export const redactForStorage = (text: string, max: number): string =>
  cleanPromptText(
    redactSecrets(text).text.replace(EMAIL_ADDRESS, REDACTED_EMAIL),
    max,
  );
