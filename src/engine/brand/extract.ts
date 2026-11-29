import { canonicalJson, sha256Hex } from '../hash';
import {
  type BrandDeps,
  type BrandInput,
  type BrandKit,
  type BrandResult,
  type BrandWarning,
  EngineError,
  type Leaf,
} from '../types';
import { BrandStore } from './brand-cache';
import {
  type CollectedStyle,
  collectStyle,
  type Manifest,
  parseManifest,
} from './collect';
import { contrast, deltaE, normalizeHex } from './color';
import {
  applyCoverage,
  applyLevel,
  capLeaf,
  hostName,
  levelOf,
  neutralKit,
  pickLegal,
  pickName,
  pickSocial,
  round3,
} from './confidence';
import {
  BRAND_FRESH_MS,
  BRAND_REBUILD_MS,
  BRAND_STEP_TIMEOUT_MS,
  CAP_FRAMEWORK_DEFAULT,
  CAP_UNTRUSTED_SOURCE,
  CHALLENGE_BODY_MARKERS,
  CLUSTER_DELTA_E,
  COVERAGE_MIN,
  EXTRACTOR_VERSION,
  FRAMEWORK_DEFAULT_COLORS,
  HIGH_RISK_LABELS,
  HIGH_RISK_SUFFIXES,
  LOGO_CONFIDENCE,
  MAX_CSS_FILES,
  MAX_CSS_TOTAL_BYTES,
  MAX_EVIDENCE_CLUSTERS,
  MAX_LOGO_FETCHES,
  MAX_ROBOTS_HOSTS,
  MIN_TEXT_CONTRAST,
  NEUTRAL_SHAPE,
  PAGE_RETRIES,
  PAGE_RETRY_DELAY_MS,
  PARKED_MARKERS,
  PARKED_PAGE_CHARS,
  THIN_PAGE_CHARS,
  TRUST,
} from './constants';
import { mediaType } from './decode';
import {
  BudgetExceededError,
  type CachePolicy,
  createSafeFetcher,
  fetchError,
  isHtmlType,
  type SafeFetcher,
} from './fetcher';
import { pickFonts } from './fonts';
import { httpCachePath } from './http-cache';
import {
  acceptLogo,
  emptyLogo,
  type LogoCandidate,
  logoCandidates,
  orderCandidates,
  preCheckLogo,
  wordmark,
} from './logo';
import { darkenUntil, derivePalette, enforceContrast, textOn } from './palette';
import {
  aiAgentsDisallow,
  isAllowed,
  loadRobots,
  type RobotsPolicy,
} from './robots';
import { extractSignals, type PageSignals } from './signals';
import {
  checkUrl,
  isSharedHost,
  normalizeUrl,
  originKey,
  publicSuffix,
  registrableDomain,
  registrableLabel,
} from './ssrf';
import type {
  BlockedReason,
  BrandEvidence,
  BrandKitFile,
  BrandOverrides,
  FetchResult,
} from './types';
import { buildVoice } from './voice';

export * from './constants';

class Warnings {
  private readonly items: BrandWarning[] = [];
  add(...warnings: BrandWarning[]) {
    for (const warning of warnings) {
      if (!this.items.includes(warning)) {
        this.items.push(warning);
      }
    }
  }
  has(warning: BrandWarning) {
    return this.items.includes(warning);
  }
  remove(warning: BrandWarning) {
    const index = this.items.indexOf(warning);
    if (index >= 0) {
      this.items.splice(index, 1);
    }
  }
  list() {
    return [...this.items];
  }
}

const robotsBlocked = (reason: string): EngineError =>
  new EngineError(
    'robots_disallowed',
    'The robots.txt file of the website does not allow this read.',
    { details: { reason } },
  );

const botWall = (reason: string): EngineError =>
  new EngineError(
    'bot_wall',
    'The website refused automated reading of this page.',
    { details: { reason } },
  );

const leaf = <T>(value: T, confidence: number, source: string): Leaf<T> => ({
  value,
  confidence: round3(Math.min(1, Math.max(0, confidence))),
  source,
});

export const isHighRiskHost = (host: string): boolean => {
  const label = registrableLabel(host);
  const suffix = publicSuffix(host).split('.').pop() ?? '';
  return (
    (HIGH_RISK_LABELS as readonly string[]).includes(label) ||
    label.includes('bank') ||
    (HIGH_RISK_SUFFIXES as readonly string[]).includes(suffix)
  );
};

const RETRYABLE_REASONS = new Set([
  'timeout',
  'network_error',
  'connection_refused',
]);

const reasonOf = (err: unknown): string =>
  err instanceof EngineError ? String(err.details?.reason ?? '') : '';

const toBlocked = (err: EngineError): BlockedReason | null => {
  if (
    err.code === 'robots_disallowed' ||
    err.code === 'bot_wall' ||
    err.code === 'url_fetch_error'
  ) {
    return { code: err.code, reason: reasonOf(err) || err.code };
  }
  return null;
};

type RunState = {
  fetcher: SafeFetcher;
  warnings: Warnings;
  robots: Map<string, RobotsPolicy>;
  noPageText: boolean;
  budgetReached: boolean;
  bodies: string[];
  pageUrls: string[];
};

const robotsFor = async (
  state: RunState,
  url: URL,
  mode: 'page' | 'asset',
): Promise<RobotsPolicy | null> => {
  const host = url.hostname.toLowerCase();
  const known = state.robots.get(host);
  if (known) {
    return known;
  }
  if (state.robots.size >= MAX_ROBOTS_HOSTS) {
    if (mode === 'page') {
      throw robotsBlocked('robots_host_limit');
    }
    return null;
  }
  const outcome = await loadRobots(state.fetcher, url);
  if (!outcome.ok) {
    if (outcome.error instanceof BudgetExceededError) {
      throw outcome.error;
    }
    if (mode === 'page') {
      throw outcome.error;
    }
    return null;
  }
  state.robots.set(host, outcome.policy);
  if (outcome.policy.crawlDelayMs !== undefined) {
    state.fetcher.setHostGap(host, outcome.policy.crawlDelayMs);
  }
  return outcome.policy;
};

const ALTERNATE_HOST_CAUSES = new Set(['dns_failure', 'connection_refused']);

const pageGuard = (state: RunState) => async (hop: URL) => {
  const policy = await robotsFor(state, hop, 'page');
  if (
    policy?.kind === 'unreachable' &&
    ALTERNATE_HOST_CAUSES.has(policy.cause ?? '')
  ) {
    throw new EngineError(
      'url_fetch_error',
      'The robots.txt file could not be reached.',
      { details: { reason: policy.cause ?? '', robots: true } },
    );
  }
  if (!policy || policy.kind === 'unreachable') {
    throw robotsBlocked(policy?.reason ?? 'robots_unreachable');
  }
  if (!isAllowed(policy, hop)) {
    throw robotsBlocked('rule');
  }
  if (policy.aiInputNo) {
    state.noPageText = true;
    state.warnings.add('ai_input_no');
  }
  if (aiAgentsDisallow(policy, hop)) {
    state.noPageText = true;
    state.warnings.add('ai_agents_disallowed');
  }
};

const assetGuard = (state: RunState) => async (hop: URL) => {
  const policy = await robotsFor(state, hop, 'asset');
  if (!policy) {
    throw robotsBlocked('asset_host_skipped');
  }
  if (!isAllowed(policy, hop)) {
    state.warnings.add('asset_robots_disallowed');
    throw robotsBlocked('asset');
  }
};

const fetchAsset = async (
  state: RunState,
  raw: string,
  kind: 'css' | 'manifest' | 'image',
): Promise<FetchResult | null> => {
  if (state.budgetReached) {
    return null;
  }
  let url: URL;
  try {
    url = checkUrl(new URL(raw));
  } catch {
    return null;
  }
  if (state.fetcher.hostBlock(url.hostname)) {
    return null;
  }
  try {
    const result = await state.fetcher.fetch(url, kind, {
      guard: assetGuard(state),
    });
    if (result.status !== 200 || result.oversize) {
      return null;
    }
    return result;
  } catch (err) {
    if (err instanceof BudgetExceededError) {
      state.budgetReached = true;
      state.warnings.add('request_budget_reached');
      return null;
    }
    if (err instanceof EngineError) {
      return null;
    }
    throw err;
  }
};

const hasChallenge = (page: FetchResult): boolean =>
  (page.headers['cf-mitigated'] ?? '').toLowerCase() === 'challenge' ||
  CHALLENGE_BODY_MARKERS.some((marker) =>
    page.text.slice(0, 200_000).includes(marker),
  );

const classifyPage = (page: FetchResult): EngineError | null => {
  const status = page.status;
  if (status === 402) {
    return botWall('payment_required');
  }
  if (status === 429) {
    return botWall('rate_limited');
  }
  if (
    (status === 403 || status === 503 || status === 200) &&
    hasChallenge(page)
  ) {
    return botWall('challenge');
  }
  if (status === 401 || status === 403) {
    return fetchError('login_wall');
  }
  if (status !== 200) {
    return fetchError(`http_${status}`);
  }
  if (!isHtmlType(page.contentType)) {
    return fetchError('not_html');
  }
  return null;
};

const toggleWww = (url: URL): URL | null => {
  const next = new URL(url.href);
  if (next.hostname.startsWith('www.')) {
    next.hostname = next.hostname.slice(4);
  } else {
    next.hostname = `www.${next.hostname}`;
  }
  try {
    return checkUrl(next);
  } catch {
    return null;
  }
};

const fetchPage = async (
  state: RunState,
  url: URL,
  sleep: (ms: number) => Promise<void>,
): Promise<FetchResult> => {
  const guard = pageGuard(state);
  let attempt = 0;
  let current = url;
  let triedAlternate = false;
  while (true) {
    let page: FetchResult | null = null;
    let failure: unknown = null;
    try {
      state.pageUrls.push(current.href);
      page = await state.fetcher.fetch(current, 'page', {
        guard,
        storeBody: () => !state.noPageText,
      });
    } catch (err) {
      failure = err;
    }
    if (failure) {
      const reason = reasonOf(failure);
      if (
        !triedAlternate &&
        attempt === 0 &&
        (reason === 'dns_failure' || reason === 'connection_refused')
      ) {
        const alternate = toggleWww(current);
        triedAlternate = true;
        if (alternate) {
          current = alternate;
          continue;
        }
      }
      if (RETRYABLE_REASONS.has(reason) && attempt < PAGE_RETRIES) {
        attempt += 1;
        await sleep(PAGE_RETRY_DELAY_MS);
        continue;
      }
      if (failure instanceof EngineError && failure.details?.robots === true) {
        throw robotsBlocked('robots_unreachable');
      }
      throw failure;
    }
    const result = page as FetchResult;
    if (
      result.status >= 500 &&
      !hasChallenge(result) &&
      attempt < PAGE_RETRIES
    ) {
      attempt += 1;
      await sleep(PAGE_RETRY_DELAY_MS);
      continue;
    }
    return result;
  }
};

const mergeSignals = (page: PageSignals, root: PageSignals): PageSignals => {
  const merged = { ...page } as Record<string, unknown>;
  const fallback = root as unknown as Record<string, unknown>;
  for (const key of Object.keys(merged)) {
    const value = merged[key];
    const empty =
      value === null ||
      value === '' ||
      (Array.isArray(value) && value.length === 0);
    if (empty) {
      merged[key] = fallback[key];
    }
  }
  return merged as unknown as PageSignals;
};

const coverageOf = (
  signals: PageSignals,
  manifest: Manifest | null,
  style: CollectedStyle,
  logoPassed: boolean,
): number =>
  [
    manifest !== null,
    signals.themeColors.length > 0,
    signals.jsonLd.some((org) => org.type !== 'WebSite'),
    logoPassed,
    style.hasBrandVar,
    style.hasButtonRule,
  ].filter(Boolean).length;

type Assets = {
  css: string[];
  manifest: { data: Manifest; url: string } | null;
  manifestTried: boolean;
  cssTried: boolean;
};

const fetchStyles = async (
  state: RunState,
  signals: PageSignals,
  assets: Assets,
) => {
  if (!assets.cssTried && signals.stylesheets.length > 0) {
    assets.cssTried = true;
    const chosen: string[] = [];
    for (const href of signals.stylesheets) {
      if (chosen.length >= MAX_CSS_FILES) {
        break;
      }
      let url: URL;
      try {
        url = checkUrl(new URL(href));
      } catch {
        continue;
      }
      let policy: RobotsPolicy | null = null;
      try {
        policy = await robotsFor(state, url, 'asset');
      } catch (err) {
        if (err instanceof BudgetExceededError) {
          state.budgetReached = true;
          state.warnings.add('request_budget_reached');
          break;
        }
        throw err;
      }
      if (!policy) {
        continue;
      }
      if (!isAllowed(policy, url)) {
        state.warnings.add('asset_robots_disallowed');
        continue;
      }
      chosen.push(url.href);
    }
    const results = await Promise.all(
      chosen.map((href) => fetchAsset(state, href, 'css')),
    );
    let total = assets.css.reduce((sum, text) => sum + text.length, 0);
    for (const result of results) {
      if (!result || mediaType(result.contentType) !== 'text/css') {
        continue;
      }
      if (result.truncated) {
        state.warnings.add('content_truncated');
      }
      state.bodies.push(result.bodySha256);
      let text = result.text;
      if (total + text.length > MAX_CSS_TOTAL_BYTES) {
        text = text.slice(0, Math.max(0, MAX_CSS_TOTAL_BYTES - total));
        state.warnings.add('content_truncated');
      }
      total += text.length;
      if (text) {
        assets.css.push(text);
      }
    }
  }
  if (!assets.manifestTried && signals.manifestHref) {
    assets.manifestTried = true;
    const result = await fetchAsset(state, signals.manifestHref, 'manifest');
    const type = result ? mediaType(result.contentType) : '';
    if (
      result &&
      (type === 'application/manifest+json' || type === 'application/json')
    ) {
      const data = parseManifest(result.text);
      if (data) {
        state.bodies.push(result.bodySha256);
        assets.manifest = { data, url: result.finalUrl.href };
      }
    }
  }
};

const chooseLogo = async (
  state: RunState,
  signals: PageSignals,
  manifest: Assets['manifest'],
  pageUrl: URL,
): Promise<{
  logo: Omit<BrandKit['logo'], 'textFallback'>;
  passed: boolean;
}> => {
  const { usable, svgOnly } = orderCandidates(
    logoCandidates(signals, manifest),
  );
  let fetches = 0;
  const attempt = async (candidate: LogoCandidate) => {
    if (fetches >= MAX_LOGO_FETCHES) {
      return null;
    }
    fetches += 1;
    const result = await fetchAsset(state, candidate.url, 'image');
    if (!result) {
      return null;
    }
    const accepted = acceptLogo(
      { ...candidate, url: result.finalUrl.href },
      result.bytes,
    );
    if (!accepted) {
      return null;
    }
    const logoHost = result.finalUrl.hostname;
    if (registrableDomain(logoHost) !== registrableDomain(pageUrl.hostname)) {
      accepted.warnings.push('logo_other_host');
    }
    return accepted;
  };
  for (const candidate of usable) {
    const accepted = await attempt(candidate);
    if (accepted) {
      state.warnings.add(...accepted.warnings);
      return { logo: accepted.logo, passed: true };
    }
  }
  if (usable.length === 0 && !svgOnly) {
    const wellKnown: LogoCandidate = {
      url: new URL('/apple-touch-icon.png', pageUrl.origin).href,
      confidence: LOGO_CONFIDENCE.wellKnown,
      source: 'derived:apple-touch-icon',
      hint: '',
    };
    const accepted = await attempt(wellKnown);
    if (accepted) {
      state.warnings.add(...accepted.warnings);
      return { logo: accepted.logo, passed: true };
    }
  }
  state.warnings.add(svgOnly ? 'logo_svg_only' : 'no_logo');
  return { logo: emptyLogo(), passed: false };
};

const pickShape = (
  style: CollectedStyle,
  primaryHex: string,
): BrandKit['shape'] => {
  const rules = style.buttonRules;
  const matching = rules.find(
    (rule) =>
      rule.background !== null &&
      deltaE(rule.background, primaryHex) < CLUSTER_DELTA_E,
  );
  const ordered = matching
    ? [matching, ...rules.filter((rule) => rule !== matching)]
    : rules;
  const first = <K extends 'radius' | 'weight' | 'uppercase'>(key: K) =>
    ordered.find((rule) => rule[key] !== null);
  const radius = first('radius');
  const weight = first('weight');
  const uppercase = first('uppercase');
  return {
    buttonRadiusPx:
      radius?.radius != null
        ? leaf(radius.radius, TRUST.buttonRule, radius.source)
        : style.radiusVar
          ? leaf(
              style.radiusVar.value,
              style.radiusVar.confidence,
              style.radiusVar.source,
            )
          : leaf<number>(
              NEUTRAL_SHAPE.buttonRadiusPx,
              TRUST.defaultValue,
              'default',
            ),
    buttonFontWeight:
      weight?.weight != null
        ? leaf(weight.weight, TRUST.buttonRule, weight.source)
        : leaf<400 | 500 | 600 | 700>(
            NEUTRAL_SHAPE.buttonFontWeight,
            TRUST.defaultValue,
            'default',
          ),
    buttonUppercase:
      uppercase?.uppercase != null
        ? leaf(uppercase.uppercase, TRUST.buttonRule, uppercase.source)
        : leaf<boolean>(
            NEUTRAL_SHAPE.buttonUppercase,
            TRUST.defaultValue,
            'default',
          ),
  };
};

const BCP47 = /^[A-Za-z]{2,3}(-[A-Za-z0-9]{1,8}){0,4}$/;
const RTL_LANGS = new Set(['ar', 'he', 'fa', 'ur']);

const pickSite = (
  url: URL,
  signals: PageSignals,
  style: CollectedStyle,
  name: Leaf<string>,
): BrandKit['site'] => {
  const rawLang = (signals.lang ?? '').trim();
  const lang = BCP47.test(rawLang)
    ? leaf(rawLang, TRUST.htmlLang, 'html:lang')
    : leaf('en', TRUST.defaultValue, 'default');
  const primaryLang = lang.value.split('-')[0].toLowerCase();
  const dir: Leaf<'ltr' | 'rtl'> =
    signals.dir === 'rtl' || signals.dir === 'ltr'
      ? leaf(signals.dir, 1, 'html:dir')
      : RTL_LANGS.has(primaryLang)
        ? leaf<'ltr' | 'rtl'>('rtl', TRUST.derived, 'derived:lang')
        : leaf<'ltr' | 'rtl'>('ltr', TRUST.defaultValue, 'default');
  const colorScheme: Leaf<'light' | 'dark'> = style.dark
    ? leaf<'light' | 'dark'>('dark', 0.8, style.darkSource)
    : style.bodyBackground
      ? leaf<'light' | 'dark'>('light', 0.8, style.bodyBackground.source)
      : leaf<'light' | 'dark'>('light', TRUST.defaultValue, 'default');
  return {
    url: leaf(url.href, 1, 'input'),
    name,
    lang,
    dir,
    colorScheme,
  };
};

type RunResult = {
  kit: BrandKit;
  blocked: BlockedReason | null;
  capped: boolean;
  evidence: BrandEvidence;
  inputsHash: string;
  finalUrl: string;
};

const blockedResult = (
  url: URL,
  state: RunState,
  blocked: BlockedReason,
): RunResult => {
  const kit = neutralKit(url.href, hostName(url.hostname));
  kit.warnings = leaf(state.warnings.list(), 1, 'extractor');
  return {
    kit,
    blocked,
    capped: false,
    evidence: {
      colorClusters: [],
      skippedColors: 0,
      coverage: 0,
      requests: state.fetcher.requests,
    },
    inputsHash: '',
    finalUrl: url.href,
  };
};

const forgetPageText = async (
  state: RunState,
  store: BrandDeps['store'],
): Promise<void> => {
  if (!state.noPageText) {
    return;
  }
  for (const href of new Set(state.pageUrls)) {
    try {
      await store.remove(httpCachePath(href));
    } catch {}
  }
};

const runExtraction = async (
  url: URL,
  state: RunState,
  deps: { sleep: (ms: number) => Promise<void>; store: BrandDeps['store'] },
): Promise<RunResult> => {
  let page: FetchResult;
  try {
    page = await fetchPage(state, url, deps.sleep);
  } catch (err) {
    if (err instanceof BudgetExceededError) {
      state.warnings.add('request_budget_reached');
      return blockedResult(url, state, {
        code: 'url_fetch_error',
        reason: 'request_budget_reached',
      });
    }
    if (err instanceof EngineError && err.code !== 'url_blocked') {
      const blocked = toBlocked(err);
      if (blocked) {
        return blockedResult(url, state, blocked);
      }
    }
    throw err;
  }
  const pageError = classifyPage(page);
  if (pageError) {
    if (pageError.code === 'bot_wall') {
      state.fetcher.blockHost(page.finalUrl.hostname, pageError);
    }
    return blockedResult(url, state, toBlocked(pageError) as BlockedReason);
  }
  const finalUrl = page.finalUrl;
  state.bodies.push(page.bodySha256);
  if (page.truncated) {
    state.warnings.add('content_truncated');
  }
  let signals = extractSignals(page.text, finalUrl);
  if (signals.tagsTruncated) {
    state.warnings.add('content_truncated');
  }
  const robotsMeta = `${signals.metaRobots} ${page.headers['x-robots-tag'] ?? ''}`;
  if (/\bnoai\b|\bnoimageai\b/i.test(robotsMeta.slice(0, 2_000))) {
    state.noPageText = true;
    state.warnings.add('ai_input_no');
  }
  await forgetPageText(state, deps.store);

  let capped = false;
  if (
    registrableDomain(finalUrl.hostname) !== registrableDomain(url.hostname)
  ) {
    state.warnings.add('redirected_cross_domain');
    if (
      registrableLabel(finalUrl.hostname) !== registrableLabel(url.hostname)
    ) {
      capped = true;
    }
  }
  const jsOnly =
    signals.emptyAppRoot || signals.visibleTextLength < THIN_PAGE_CHARS;
  const visibleLower = signals.visibleText.toLowerCase();
  const parked =
    signals.visibleTextLength < PARKED_PAGE_CHARS &&
    PARKED_MARKERS.some((marker) => visibleLower.includes(marker));
  if (parked) {
    state.warnings.add('thin_page');
    capped = true;
  } else if (jsOnly) {
    state.warnings.add('js_only_page');
  }

  const assets: Assets = {
    css: [],
    manifest: null,
    manifestTried: false,
    cssTried: false,
  };
  await fetchStyles(state, signals, assets);
  let style = collectStyle({
    signals,
    css: assets.css,
    manifest: assets.manifest?.data ?? null,
  });

  const preliminary = coverageOf(
    signals,
    assets.manifest?.data ?? null,
    style,
    false,
  );
  if (
    finalUrl.pathname !== '/' &&
    !isSharedHost(url.hostname) &&
    preliminary < COVERAGE_MIN &&
    !state.budgetReached
  ) {
    const root = new URL('/', finalUrl.origin);
    try {
      state.pageUrls.push(root.href);
      const rootPage = await state.fetcher.fetch(root, 'page', {
        guard: pageGuard(state),
        storeBody: () => !state.noPageText,
      });
      if (!classifyPage(rootPage)) {
        state.warnings.add('deep_url_root_used');
        state.bodies.push(rootPage.bodySha256);
        signals = mergeSignals(signals, extractSignals(rootPage.text, root));
        if (assets.css.length === 0) {
          assets.cssTried = false;
        }
        await fetchStyles(state, signals, assets);
        style = collectStyle({
          signals,
          css: assets.css,
          manifest: assets.manifest?.data ?? null,
        });
      }
    } catch (err) {
      if (err instanceof BudgetExceededError) {
        state.budgetReached = true;
        state.warnings.add('request_budget_reached');
      } else if (!(err instanceof EngineError)) {
        throw err;
      }
    }
  }

  if (jsOnly && !style.cssEvidence) {
    capped = true;
  }

  const manifest = assets.manifest?.data ?? null;
  const palette = derivePalette({
    candidates: style.candidates,
    bodyBackground: style.bodyBackground,
    manifestBackground: style.manifestBackground,
    bodyText: style.bodyText,
    link: style.link,
    fixedPrimary: null,
  });
  state.warnings.add(...palette.warnings);
  if (style.gradientUsed && palette.primaryFamilies.includes('button')) {
    const fromGradient = palette.clusters[0]?.members.some(
      (member) => member.role === 'buttonGradient',
    );
    if (fromGradient) {
      state.warnings.add('gradient_flattened');
    }
  }
  if (style.dark) {
    state.warnings.add('dark_site_light_email');
  }

  const logo = await chooseLogo(state, signals, assets.manifest, finalUrl);
  if (logo.passed && style.dark) {
    state.warnings.add('logo_maybe_light');
  }

  const coverage = coverageOf(signals, manifest, style, logo.passed);
  const colors = palette.colors;
  applyCoverage(colors, coverage, COVERAGE_MIN);
  if (
    palette.primaryFromCluster &&
    FRAMEWORK_DEFAULT_COLORS.some(
      (hex) => deltaE(hex, palette.originalPrimary) < CLUSTER_DELTA_E,
    ) &&
    !palette.primaryFamilies.includes('button')
  ) {
    colors.primary = capLeaf(colors.primary, CAP_FRAMEWORK_DEFAULT);
    state.warnings.add('framework_default_color');
  }

  const named = pickName(signals, manifest, url.hostname);
  state.warnings.add(...named.warnings);
  let name = named.name;
  if (capped) {
    colors.primary = capLeaf(colors.primary, CAP_UNTRUSTED_SOURCE);
    name = capLeaf(name, CAP_UNTRUSTED_SOURCE);
  }

  const fonts = pickFonts(style.fonts, null);
  state.warnings.add(...fonts.warnings);
  const site = pickSite(url, signals, style, name);
  const voice = buildVoice(signals, site.lang.value, state.noPageText, jsOnly);
  state.warnings.add(...voice.warnings);
  const legal = pickLegal(signals, state.noPageText);
  if (legal.suspicious) {
    state.warnings.add('suspicious_text_dropped');
  }

  const kit: BrandKit = {
    site,
    colors,
    typography: fonts.typography,
    shape: pickShape(style, palette.originalPrimary),
    logo: {
      ...logo.logo,
      textFallback: leaf(
        wordmark(name.value),
        name.confidence,
        'derived:site.name',
      ),
    },
    voice: voice.voice,
    legal: legal.legal,
    social: { links: pickSocial(signals) },
    warnings: leaf<BrandWarning[]>([], 1, 'extractor'),
  };
  applyLevel(kit);
  kit.warnings = leaf(state.warnings.list(), 1, 'extractor');
  await forgetPageText(state, deps.store);

  return {
    kit,
    blocked: null,
    capped,
    evidence: {
      colorClusters: palette.clusters
        .slice(0, MAX_EVIDENCE_CLUSTERS)
        .map((cluster) => ({
          hex: cluster.hex,
          weight: round3(cluster.weight),
          families: [...cluster.families],
        })),
      skippedColors: style.skippedColors,
      coverage,
      requests: state.fetcher.requests,
    },
    inputsHash: sha256Hex(state.bodies.join('\n')),
    finalUrl: finalUrl.href,
  };
};

const cloneKit = (kit: BrandKit): BrandKit =>
  JSON.parse(JSON.stringify(kit)) as BrandKit;

const repaint = (
  colors: BrandKit['colors'],
  hex: string,
  source: 'flag' | 'memory',
): void => {
  colors.primary = leaf(hex, 1, source);
  colors.primaryText = leaf(textOn(hex), TRUST.derived, 'derived:contrast');
  const background = colors.background.value;
  if (contrast(hex, background) >= MIN_TEXT_CONTRAST) {
    colors.link = leaf(hex, TRUST.derived, 'derived:primary');
  } else {
    const darker = darkenUntil(hex, background);
    colors.link = darker
      ? leaf(darker, TRUST.derived, 'derived:contrast')
      : leaf(colors.text.value, TRUST.derived, 'derived:text');
  }
  enforceContrast(colors);
};

const applyOverrides = async (
  base: BrandKit,
  flags: BrandOverrides,
  memory: BrandOverrides,
  fetcher: SafeFetcher,
  warnings: Warnings,
): Promise<{ kit: BrandKit; applied: ('flag' | 'memory')[] }> => {
  const kit = cloneKit(base);
  const applied: ('flag' | 'memory')[] = [];
  const pick = (key: keyof BrandOverrides) =>
    flags[key] !== undefined
      ? { value: flags[key] as string, source: 'flag' as const }
      : memory[key] !== undefined
        ? { value: memory[key] as string, source: 'memory' as const }
        : null;

  const color = pick('brandColor');
  if (color) {
    const hex = normalizeHex(color.value);
    if (hex) {
      repaint(kit.colors, hex, color.source);
      applied.push(color.source);
    }
  }
  const font = pick('font');
  if (font) {
    const result = pickFonts(
      {
        googleFamilies: [],
        fontFaces: [],
        body: null,
        heading: null,
        vars: [],
      },
      { value: font.value, source: font.source },
    );
    if (result.typography.bodyFamily.value !== null) {
      kit.typography = result.typography;
      applied.push(font.source);
      warnings.remove('font_not_in_allowlist');
    }
  }
  const logoUrl = pick('logoUrl');
  if (logoUrl) {
    const logo = await flagLogo(logoUrl.value, logoUrl.source, fetcher);
    if (logo) {
      kit.logo = { ...logo, textFallback: kit.logo.textFallback };
      applied.push(logoUrl.source);
      warnings.remove('no_logo');
      warnings.remove('logo_svg_only');
    }
  }
  return { kit, applied };
};

const notAnImage = (): EngineError =>
  fetchError('not_an_image', 'The logo URL does not point to a usable image.');

const flagLogo = async (
  raw: string,
  source: 'flag' | 'memory',
  fetcher: SafeFetcher,
): Promise<Omit<BrandKit['logo'], 'textFallback'> | null> => {
  try {
    const url = normalizeUrl(raw);
    if (preCheckLogo(url.href) !== 'ok') {
      throw notAnImage();
    }
    const result = await fetcher.fetch(url, 'image');
    if (result.status !== 200 || result.oversize) {
      throw notAnImage();
    }
    const accepted = acceptLogo(
      {
        url: result.finalUrl.href,
        confidence: LOGO_CONFIDENCE.flag,
        source,
        hint: '',
      },
      result.bytes,
    );
    if (!accepted) {
      throw notAnImage();
    }
    return {
      ...accepted.logo,
      url: leaf<string | null>(result.finalUrl.href, 1, source),
    };
  } catch (err) {
    if (
      source === 'memory' &&
      (err instanceof EngineError || err instanceof BudgetExceededError)
    ) {
      return null;
    }
    if (err instanceof BudgetExceededError) {
      throw fetchError('request_budget_reached');
    }
    throw err;
  }
};

const cachePolicy = (input: BrandInput): CachePolicy => {
  if (input.refreshBrand) {
    return { read: false, conditional: false, write: true };
  }
  if (input.noCache) {
    return { read: false, conditional: false, write: true };
  }
  return { read: true, conditional: true, write: true };
};

export const brandKitHash = (kit: BrandKit): string =>
  sha256Hex(canonicalJson(kit));

export const saveBrandOverrides = async (
  key: string,
  overrides: BrandOverrides,
  deps: Pick<BrandDeps, 'store' | 'now'>,
): Promise<void> => {
  const store = new BrandStore(deps.store);
  await store.update(key, (existing) => {
    const merged: BrandOverrides = { ...(existing?.overrides ?? {}) };
    for (const field of ['brandColor', 'logoUrl', 'font'] as const) {
      if (overrides[field] !== undefined) {
        merged[field] = overrides[field];
      }
    }
    const now = deps.now();
    return existing
      ? { ...existing, overrides: merged }
      : {
          schemaVersion: 1,
          extractorVersion: EXTRACTOR_VERSION,
          originKey: key,
          requestedUrl: '',
          finalUrl: '',
          createdAt: now,
          checkedAt: now,
          inputsHash: '',
          kit: null,
          overrides: merged,
          evidence: {
            colorClusters: [],
            skippedColors: 0,
            coverage: 0,
            requests: 0,
          },
        };
  });
};

const finish = async (
  deps: BrandDeps,
  base: BrandKit,
  input: BrandInput,
  memory: BrandOverrides,
  fetcher: SafeFetcher,
  extra: {
    blocked: BlockedReason | null;
    fromCache: boolean;
    highRisk: boolean;
  },
): Promise<BrandResult> => {
  const warnings = new Warnings();
  warnings.add(...base.warnings.value);
  if (extra.highRisk) {
    warnings.add('high_risk_brand');
  }
  const { kit } = await applyOverrides(
    base,
    input.overrides,
    memory,
    fetcher,
    warnings,
  );
  kit.warnings = leaf(warnings.list(), 1, 'extractor');
  if (deps.signal.aborted) {
    throw deps.signal.reason;
  }
  const level = levelOf(kit.colors.primary.confidence);
  deps.emit({
    type: 'brand:done',
    cache: extra.fromCache ? 'hit' : 'miss',
    warnings: [...kit.warnings.value],
  });
  return {
    kit,
    level,
    blocked: extra.blocked,
    fromCache: extra.fromCache,
    requests: fetcher.requests,
  };
};

export const extractBrandKit = async (
  input: BrandInput,
  deps: BrandDeps,
): Promise<BrandResult> => {
  if (deps.signal.aborted) {
    throw deps.signal.reason;
  }
  const stepSignal = AbortSignal.any([
    deps.signal,
    AbortSignal.timeout(BRAND_STEP_TIMEOUT_MS),
  ]);
  const policy = cachePolicy(input);
  const fetcher = createSafeFetcher({
    transport: deps.transport,
    resolveDns: deps.resolveDns,
    now: deps.now,
    sleep: deps.sleep,
    signal: stepSignal,
    store: deps.store,
    cache: policy,
  });

  if (!input.url || input.url.trim() === '') {
    deps.emit({ type: 'brand:start', url: '' });
    return finish(deps, neutralKit('', ''), input, {}, fetcher, {
      blocked: null,
      fromCache: false,
      highRisk: false,
    });
  }

  const url = normalizeUrl(input.url);
  const key = originKey(url);
  const highRisk = isHighRiskHost(url.hostname);
  deps.emit({ type: 'brand:start', url: url.href });

  const brandStore = new BrandStore(deps.store);
  const file = await brandStore.read(key);
  const memory = file?.overrides ?? {};
  const usable =
    file?.kit && file.extractorVersion === EXTRACTOR_VERSION ? file : null;
  const readCache = !input.noCache && !input.refreshBrand;
  const now = deps.now();
  if (readCache && usable?.kit && now - usable.checkedAt < BRAND_FRESH_MS) {
    return finish(deps, usable.kit, input, memory, fetcher, {
      blocked: null,
      fromCache: true,
      highRisk,
    });
  }

  const state: RunState = {
    fetcher,
    warnings: new Warnings(),
    robots: new Map(),
    noPageText: false,
    budgetReached: false,
    bodies: [],
    pageUrls: [],
  };
  let run: RunResult;
  try {
    run = await runExtraction(url, state, {
      sleep: deps.sleep,
      store: deps.store,
    });
  } catch (err) {
    if (deps.signal.aborted) {
      throw deps.signal.reason;
    }
    if (stepSignal.aborted) {
      run = blockedResult(url, state, {
        code: 'url_fetch_error',
        reason: 'timeout',
      });
    } else if (err instanceof EngineError) {
      throw err;
    } else {
      run = blockedResult(url, state, {
        code: 'url_fetch_error',
        reason: 'internal_error',
      });
    }
  }
  if (deps.signal.aborted) {
    throw deps.signal.reason;
  }

  let base = run.kit;
  let fromCache = false;
  if (
    readCache &&
    usable?.kit &&
    !run.blocked &&
    now - usable.checkedAt < BRAND_REBUILD_MS &&
    usable.inputsHash === run.inputsHash
  ) {
    base = usable.kit;
    fromCache = true;
  }
  if (!run.blocked && !run.capped) {
    const createdAt = file?.createdAt ?? now;
    const record: BrandKitFile = {
      schemaVersion: 1,
      extractorVersion: EXTRACTOR_VERSION,
      originKey: key,
      requestedUrl: url.href,
      finalUrl: run.finalUrl,
      createdAt,
      checkedAt: deps.now(),
      inputsHash: run.inputsHash,
      kit: base,
      overrides: memory,
      evidence: run.evidence,
    };
    try {
      await brandStore.update(key, (existing) => ({
        ...record,
        overrides: existing?.overrides ?? record.overrides,
      }));
    } catch {}
  }
  return finish(deps, base, input, memory, fetcher, {
    blocked: run.blocked,
    fromCache,
    highRisk,
  });
};
