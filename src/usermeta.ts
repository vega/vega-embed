import {isBoolean, isNumber, isObject, isString, LoggerInterface as Logger} from 'vega';
import * as themes from 'vega-themes';
import type {Actions, EmbedOptions, VisualizationSpec} from './embed.js';
import type {Mode} from './types.js';

type OptionSanitizer = (value: unknown, hostOpts: EmbedOptions, logger: Logger, key: string) => unknown;

interface OptionPolicy {
  precedence: 'chart' | 'host' | 'constrain';
  sanitize: OptionSanitizer;
}

type UsermetaPolicy = 'deny' | OptionPolicy;

/**
 * Extract permitted options from a spec's `usermeta.embedOptions` without
 * mutating the input spec or overriding host-configured options.
 */
export function embedOptionsFromUsermeta(
  parsedSpec: VisualizationSpec,
  hostOpts: EmbedOptions,
  logger: Logger,
): EmbedOptions {
  if (!isRecord(parsedSpec.usermeta)) {
    return {};
  }

  const raw = parsedSpec.usermeta.embedOptions;
  if (!isRecord(raw)) {
    return {};
  }

  const out: EmbedOptions = {};
  for (const [key, value] of Object.entries(raw)) {
    if (value === undefined) continue;

    if (!isEmbedOptionKey(key)) {
      logger.warn(`Ignoring ${key} in usermeta.embedOptions.`);
      continue;
    }

    applyPolicy(out, key, value, hostOpts, logger);
  }

  return out;
}

// Classify every EmbedOptions key for usermeta.embedOptions
// - chart(...)      chart-level option; a valid usermeta value replaces the host's
// - hostOption(...) host-level or page-global option; only applied when unset by the host
// - constrain(...)  usermeta may only narrow host restrictions, never widen them
// - 'deny'          host-only; never read from usermeta
const USERMETA_POLICY: {[K in keyof EmbedOptions]-?: UsermetaPolicy} = {
  downloadFileName: chart(guard(isString)),
  forceActionsMenu: chart(guard(isBoolean)),
  height: chart(guard(isNumber)),
  hover: chart(guard((v) => isBoolean(v) || isRecord(v))),
  mode: chart(guard(isMode)),
  padding: chart(guard(isNumberOrRecord)),
  renderer: chart(guard(isString)),
  scaleFactor: chart(guard(isNumberOrRecord)),
  theme: chart(guard(isTheme)),
  width: chart(guard(isNumber)),
  config: chart(guard(isRecord)),
  patch: chart(guard(Array.isArray)),
  tooltip: chart(pickTooltip),

  formatLocale: hostOption(guard(isRecord)),
  timeFormatLocale: hostOption(guard(isRecord)),
  logLevel: hostOption(guard(isNumber)),
  defaultStyle: hostOption(guard(isBoolean)),
  loader: hostOption(pickLoader),

  actions: constrain(restrictActions),
  ast: constrain(guardAst),

  bind: 'deny',
  editorUrl: 'deny',
  expr: 'deny',
  expressionFunctions: 'deny',
  i18n: 'deny',
  logger: 'deny',
  sourceFooter: 'deny',
  sourceHeader: 'deny',
  useAdoptedStyleSheets: 'deny',
  viewClass: 'deny',
};

function isEmbedOptionKey(key: string): key is keyof EmbedOptions {
  return Object.hasOwn(USERMETA_POLICY, key);
}

function applyPolicy<K extends keyof EmbedOptions>(
  out: EmbedOptions,
  key: K,
  value: unknown,
  hostOpts: EmbedOptions,
  logger: Logger,
) {
  const policy = USERMETA_POLICY[key];
  if (policy === 'deny') {
    logger.warn(`Ignoring ${key} in usermeta.embedOptions.`);
    return;
  }

  if (policy.precedence === 'host' && hostOpts[key] !== undefined) {
    logger.warn(`Ignoring ${key} in usermeta.embedOptions.`);
    return;
  }

  const sanitized = policy.sanitize(value, hostOpts, logger, key);
  if (sanitized !== undefined) {
    out[key] = sanitized as EmbedOptions[K];
  }
}

// --- Policy combinators & option sanitizers ---

function chart(sanitize: OptionSanitizer): OptionPolicy {
  return {precedence: 'chart', sanitize};
}

function hostOption(sanitize: OptionSanitizer): OptionPolicy {
  return {precedence: 'host', sanitize};
}

function constrain(sanitize: OptionSanitizer): OptionPolicy {
  return {precedence: 'constrain', sanitize};
}

function guard(check: (v: unknown) => boolean): OptionSanitizer {
  return (value, _hostOpts, logger, key) => {
    if (check(value)) return value;
    logger.warn(`Ignoring ${key} in usermeta.embedOptions.`);
    return undefined;
  };
}

function guardAst(value: unknown, hostOpts: EmbedOptions, logger: Logger, key: string): unknown {
  // Host-set `ast: true` must not be disabled by the spec.
  if (!isBoolean(value) || (hostOpts.ast === true && value === false)) {
    logger.warn(`Ignoring ${key} in usermeta.embedOptions.`);
    return undefined;
  }
  return value;
}

type FieldCheck = (v: unknown) => boolean;

const LOADER_FIELDS: Record<string, FieldCheck> = {
  target: isString,
  rel: isString,
};

const TOOLTIP_FIELDS: Record<string, FieldCheck> = {
  theme: isString,
  offsetX: isNumber,
  offsetY: isNumber,
  maxDepth: isNumber,
  disableDefaultStyle: isBoolean,
  anchor: isString,
  position: (v) => isString(v) || (Array.isArray(v) && v.every(isString)),
};

function pickAllowed(
  value: unknown,
  fields: Record<string, FieldCheck>,
  path: string,
  logger: Logger,
): Record<string, unknown> | undefined {
  if (!isRecord(value)) {
    logger.warn(`Ignoring ${path} in usermeta.embedOptions.`);
    return undefined;
  }

  const out: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(value)) {
    if (val === undefined) continue;

    // Object.hasOwn rejects prototype keys such as `constructor`.
    if (Object.hasOwn(fields, key) && fields[key](val)) {
      out[key] = val;
    } else {
      logger.warn(`Ignoring ${path}.${key} in usermeta.embedOptions.`);
    }
  }

  return Object.keys(out).length > 0 ? out : undefined;
}

function pickLoader(value: unknown, _hostOpts: EmbedOptions, logger: Logger, key: string): unknown {
  return pickAllowed(value, LOADER_FIELDS, key, logger);
}

function pickTooltip(value: unknown, _hostOpts: EmbedOptions, logger: Logger, key: string): unknown {
  if (isBoolean(value)) return value;
  return pickAllowed(value, TOOLTIP_FIELDS, key, logger);
}

function restrictActions(value: unknown, hostOpts: EmbedOptions, logger: Logger, key: string): unknown {
  if (!isBoolean(value) && !isActionsObject(value)) {
    logger.warn(`Ignoring ${key} in usermeta.embedOptions.`);
    return undefined;
  }

  const host = hostOpts.actions;
  if (isWideningHost(host, value)) {
    if (value !== false) logger.warn(`Ignoring ${key} in usermeta.embedOptions.`);
    return undefined;
  }

  if (isActionsObject(host) && isActionsObject(value)) {
    const out: Actions = {...value};
    dropHostDisabledKeys(host, out, ['source', 'compiled', 'fullscreen', 'editor'], key, logger);
    if ('export' in out) {
      const restricted = restrictExportFlags(host.export, out.export, logger);
      if (restricted === undefined) {
        delete out.export;
      } else {
        out.export = restricted;
      }
    }
    return out;
  }

  return value;
}

function restrictExportFlags(host: Actions['export'], candidate: Actions['export'], logger: Logger): Actions['export'] {
  if (candidate === undefined) return undefined;
  if (isWideningHost(host, candidate)) {
    if (candidate !== false) logger.warn('Ignoring actions.export in usermeta.embedOptions.');
    return undefined;
  }
  if (isExportFlags(host) && isExportFlags(candidate)) {
    const out: ExportFlags = {...candidate};
    dropHostDisabledKeys(host, out, ['svg', 'png'], 'actions.export', logger);
    return out;
  }
  return candidate;
}

function hasDisabledFlag(v: unknown): boolean {
  return v === false || (isRecord(v) && Object.values(v).some(hasDisabledFlag));
}

function isWideningHost(host: unknown, candidate: unknown): boolean {
  return host === false || (candidate === true && hasDisabledFlag(host));
}

function dropHostDisabledKeys<K extends string>(
  host: Partial<Record<K, boolean>>,
  out: Partial<Record<K, boolean>>,
  keys: readonly K[],
  prefix: string,
  logger: Logger,
) {
  for (const key of keys) {
    if (host[key] === false && out[key] !== undefined) {
      if (out[key] !== false) logger.warn(`Ignoring ${prefix}.${key} in usermeta.embedOptions.`);
      delete out[key];
    }
  }
}

// --- Type guards ---

type ExportFlags = Exclude<Actions['export'], boolean | undefined>;

const BOOLEAN_ACTIONS: Record<Exclude<keyof Actions, 'export'>, true> = {
  source: true,
  compiled: true,
  fullscreen: true,
  editor: true,
};

function isRecord(v: unknown): v is Record<string, unknown> {
  return isObject(v) && !Array.isArray(v);
}

function isNumberOrRecord(v: unknown): boolean {
  return isNumber(v) || isRecord(v);
}

function isMode(v: unknown): v is Mode {
  return v === 'vega' || v === 'vega-lite';
}

function isTheme(v: unknown): v is NonNullable<EmbedOptions['theme']> {
  return isString(v) && v !== 'version' && Object.hasOwn(themes, v);
}

function isExportFlags(v: unknown): v is ExportFlags {
  return (
    isRecord(v) &&
    Object.entries(v).every(([k, val]) => (k === 'svg' || k === 'png') && (val === undefined || isBoolean(val)))
  );
}

function isActionsObject(v: unknown): v is Actions {
  if (!isRecord(v)) return false;
  return Object.entries(v).every(([k, val]) => {
    if (val === undefined) return true;
    if (k === 'export') return isBoolean(val) || isExportFlags(val);
    if (Object.hasOwn(BOOLEAN_ACTIONS, k)) return isBoolean(val);
    return false;
  });
}
