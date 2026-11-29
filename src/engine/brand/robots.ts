import { EngineError } from '../types';
import {
  HOST_GAP_MS,
  MAX_CRAWL_DELAY_MS,
  MAX_ROBOTS_BYTES,
  MAX_ROBOTS_PATH_CHARS,
  MAX_ROBOTS_REDIRECTS,
  ROBOTS_429_DISALLOW,
  ROBOTS_AI_AGENT_TOKENS,
  ROBOTS_PRODUCT_TOKEN,
} from './constants';
import { mediaType } from './decode';
import { BudgetExceededError, type SafeFetcher } from './fetcher';
import type { FetchResult } from './types';

export type RobotsRule = {
  allow: boolean;
  pattern: string;
  normalized: string;
};

export type RobotsGroup = {
  agents: string[];
  rules: RobotsRule[];
  crawlDelay?: number;
  contentSignals: Record<string, string>;
};

export type ParsedRobots = {
  groups: RobotsGroup[];
  globalSignals: Record<string, string>;
};

export type RobotsPolicy = {
  kind: 'rules' | 'none' | 'unreachable';
  reason?: string;
  cause?: string;
  ours: RobotsGroup | null;
  aiAgents: RobotsGroup[];
  aiInputNo: boolean;
  crawlDelayMs?: number;
};

const parseSignals = (value: string, into: Record<string, string>): void => {
  for (const part of value.split(',')) {
    const eq = part.indexOf('=');
    if (eq <= 0) {
      continue;
    }
    const key = part.slice(0, eq).trim().toLowerCase();
    const val = part
      .slice(eq + 1)
      .trim()
      .toLowerCase();
    if (key && val) {
      into[key] = val;
    }
  }
};

export const parseRobots = (input: string): ParsedRobots => {
  const text = input.slice(0, MAX_ROBOTS_BYTES).replace(/^﻿/, '');
  const groups: RobotsGroup[] = [];
  const globalSignals: Record<string, string> = {};
  let current: RobotsGroup | null = null;
  let collectingAgents = false;
  for (const rawLine of text.split(/\r\n|\r|\n/)) {
    const hash = rawLine.indexOf('#');
    const line = (hash >= 0 ? rawLine.slice(0, hash) : rawLine).trim();
    if (line === '') {
      continue;
    }
    const colon = line.indexOf(':');
    if (colon <= 0) {
      continue;
    }
    const key = line.slice(0, colon).trim().toLowerCase();
    const value = line.slice(colon + 1).trim();
    if (key === 'user-agent') {
      if (!current || !collectingAgents) {
        current = { agents: [], rules: [], contentSignals: {} };
        groups.push(current);
        collectingAgents = true;
      }
      current.agents.push(value);
      continue;
    }
    if (key === 'allow' || key === 'disallow') {
      collectingAgents = false;
      if (!current || value === '') {
        continue;
      }
      current.rules.push({
        allow: key === 'allow',
        pattern: value,
        normalized: normalizeForMatch(value),
      });
      continue;
    }
    if (key === 'crawl-delay') {
      collectingAgents = false;
      const seconds = Number(value);
      if (current && Number.isFinite(seconds) && seconds >= 0) {
        current.crawlDelay = seconds;
      }
      continue;
    }
    if (key === 'content-signal') {
      collectingAgents = false;
      parseSignals(value, current ? current.contentSignals : globalSignals);
    }
  }
  return { groups, globalSignals };
};

const agentMatches = (value: string, token: string): boolean => {
  const name = value.trim().toLowerCase();
  const wanted = token.toLowerCase();
  return name === wanted || name.startsWith(`${wanted}/`);
};

export const groupFor = (
  robots: ParsedRobots,
  token: string,
  useStar: boolean,
): RobotsGroup | null => {
  const matching = robots.groups.filter((group) =>
    group.agents.some((agent) => agentMatches(agent, token)),
  );
  const chosen =
    matching.length > 0
      ? matching
      : useStar
        ? robots.groups.filter((group) =>
            group.agents.some((agent) => agent.trim() === '*'),
          )
        : [];
  if (chosen.length === 0) {
    return null;
  }
  const merged: RobotsGroup = {
    agents: chosen.flatMap((group) => group.agents),
    rules: chosen.flatMap((group) => group.rules),
    contentSignals: Object.assign(
      {},
      ...chosen.map((group) => group.contentSignals),
    ),
  };
  const delays = chosen
    .map((group) => group.crawlDelay)
    .filter((delay): delay is number => delay !== undefined);
  if (delays.length > 0) {
    merged.crawlDelay = Math.max(...delays);
  }
  return merged;
};

const UNRESERVED = /[A-Za-z0-9\-._~]/;

export const normalizeForMatch = (input: string): string => {
  let out = '';
  const bytes = new TextEncoder().encode(input);
  for (let i = 0; i < bytes.length; i++) {
    const byte = bytes[i];
    if (
      byte === 0x25 &&
      i + 2 < bytes.length &&
      /^[0-9A-Fa-f]{2}$/.test(String.fromCharCode(bytes[i + 1], bytes[i + 2]))
    ) {
      const hex = String.fromCharCode(bytes[i + 1], bytes[i + 2]).toUpperCase();
      const decoded = String.fromCharCode(Number.parseInt(hex, 16));
      out += UNRESERVED.test(decoded) ? decoded : `%${hex}`;
      i += 2;
      continue;
    }
    if (byte < 0x21 || byte > 0x7e) {
      out += `%${byte.toString(16).toUpperCase().padStart(2, '0')}`;
      continue;
    }
    out += String.fromCharCode(byte);
  }
  return out;
};

export const matchPattern = (pattern: string, path: string): boolean => {
  let rule = pattern;
  let anchored = false;
  if (rule.endsWith('$')) {
    anchored = true;
    rule = rule.slice(0, -1);
  }
  const parts = rule.split('*');
  const first = parts[0];
  if (!path.startsWith(first)) {
    return false;
  }
  if (parts.length === 1) {
    return anchored ? path.length === first.length : true;
  }
  let position = first.length;
  for (let i = 1; i < parts.length - 1; i++) {
    const part = parts[i];
    if (part === '') {
      continue;
    }
    const at = path.indexOf(part, position);
    if (at < 0) {
      return false;
    }
    position = at + part.length;
  }
  const last = parts[parts.length - 1];
  if (!anchored) {
    return last === '' || path.indexOf(last, position) >= 0;
  }
  return path.length - last.length >= position && path.endsWith(last);
};

export const pathOf = (url: URL): string => `${url.pathname}${url.search}`;

export const evaluateRules = (
  rules: RobotsRule[],
  target: string,
): { allowed: boolean; rule: RobotsRule | null } => {
  const path = normalizeForMatch(
    target.slice(0, MAX_ROBOTS_PATH_CHARS * 3 + 3),
  );
  if (path === '/robots.txt') {
    return { allowed: true, rule: null };
  }
  if (rules.length > 0 && path.length > MAX_ROBOTS_PATH_CHARS) {
    return { allowed: false, rule: null };
  }
  let best: RobotsRule | null = null;
  let bestLength = -1;
  for (const rule of rules) {
    const pattern = rule.normalized;
    if (!matchPattern(pattern, path)) {
      continue;
    }
    const length = pattern.length;
    if (
      length > bestLength ||
      (length === bestLength && rule.allow && best && !best.allow)
    ) {
      best = rule;
      bestLength = length;
    }
  }
  return { allowed: best ? best.allow : true, rule: best };
};

export const isAllowed = (policy: RobotsPolicy, url: URL): boolean => {
  if (policy.kind === 'unreachable') {
    return false;
  }
  if (policy.kind === 'none' || !policy.ours) {
    return true;
  }
  return evaluateRules(policy.ours.rules, pathOf(url)).allowed;
};

export const aiAgentsDisallow = (policy: RobotsPolicy, url: URL): boolean =>
  policy.aiAgents.some(
    (group) => !evaluateRules(group.rules, pathOf(url)).allowed,
  );

const NO_RULES: RobotsPolicy = {
  kind: 'none',
  ours: null,
  aiAgents: [],
  aiInputNo: false,
};

export const policyFromText = (text: string): RobotsPolicy => {
  const parsed = parseRobots(text);
  const ours = groupFor(parsed, ROBOTS_PRODUCT_TOKEN, true);
  const star = groupFor(parsed, '*', false);
  const own = groupFor(parsed, ROBOTS_PRODUCT_TOKEN, false);
  const signals = [
    parsed.globalSignals,
    star?.contentSignals,
    own?.contentSignals,
  ];
  const aiInputNo = signals.some((group) => group?.['ai-input'] === 'no');
  const aiAgents = ROBOTS_AI_AGENT_TOKENS.map((token) =>
    groupFor(parsed, token, false),
  ).filter((group): group is RobotsGroup => group !== null);
  const policy: RobotsPolicy = {
    kind: 'rules',
    ours,
    aiAgents,
    aiInputNo,
  };
  if (ours?.crawlDelay !== undefined) {
    policy.crawlDelayMs = Math.max(
      HOST_GAP_MS,
      Math.min(MAX_CRAWL_DELAY_MS, Math.round(ours.crawlDelay * 1_000)),
    );
  }
  return policy;
};

const looksLikeHtml = (result: FetchResult): boolean => {
  const type = mediaType(result.contentType);
  if (type === 'text/html' || type === 'application/xhtml+xml') {
    return true;
  }
  return /^\s*</.test(result.text.slice(0, 200));
};

export const policyFromResponse = (result: FetchResult): RobotsPolicy => {
  const status = result.status;
  if (status >= 200 && status < 300) {
    if (result.text.trim() === '' || looksLikeHtml(result)) {
      return { ...NO_RULES };
    }
    return policyFromText(result.text);
  }
  if (status === 429 && ROBOTS_429_DISALLOW) {
    return { ...NO_RULES, kind: 'unreachable', reason: 'robots_unreachable' };
  }
  if (status >= 400 && status < 500) {
    return { ...NO_RULES };
  }
  return { ...NO_RULES, kind: 'unreachable', reason: 'robots_unreachable' };
};

export const robotsUrl = (url: URL): URL =>
  new URL('/robots.txt', `https://${url.hostname}`);

export type RobotsOutcome =
  | { ok: true; policy: RobotsPolicy }
  | { ok: false; error: EngineError | BudgetExceededError };

export const loadRobots = async (
  fetcher: SafeFetcher,
  host: URL,
): Promise<RobotsOutcome> => {
  try {
    const result = await fetcher.fetch(robotsUrl(host), 'robots', {
      staleOnError: true,
      maxRedirects: MAX_ROBOTS_REDIRECTS,
    });
    return { ok: true, policy: policyFromResponse(result) };
  } catch (err) {
    if (err instanceof BudgetExceededError) {
      return { ok: false, error: err };
    }
    if (err instanceof EngineError) {
      const reason = String(err.details?.reason ?? '');
      if (
        err.code === 'url_fetch_error' &&
        (reason === 'too_many_redirects' || reason === 'redirect_loop')
      ) {
        return { ok: true, policy: { ...NO_RULES } };
      }
      if (err.code === 'url_fetch_error') {
        return {
          ok: true,
          policy: {
            ...NO_RULES,
            kind: 'unreachable',
            reason: 'robots_unreachable',
            cause: reason,
          },
        };
      }
      return { ok: false, error: err };
    }
    throw err;
  }
};
