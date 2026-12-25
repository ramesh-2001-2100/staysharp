'use strict';

const DEFAULT_MODELS = {
  gemini: 'gemini-2.5-flash',
  openai: 'gpt-4o-mini',
  anthropic: 'claude-3-5-haiku-latest'
};

function parsePositiveInt(value, fallback, min, max) {
  const num = Number.parseInt(value, 10);
  if (!Number.isFinite(num) || num < min || num > max) return fallback;
  return num;
}

function getHeaderCaseInsensitive(headers, targetName) {
  if (!headers || typeof headers !== 'object') return '';
  const target = targetName.toLowerCase();
  for (const key of Object.keys(headers)) {
    if (key.toLowerCase() === target) {
      const val = headers[key];
      return typeof val === 'string' ? val.trim() : '';
    }
  }
  return '';
}

function normalizeProvider(rawProvider) {
  const cleaned = String(rawProvider || '').trim().toLowerCase();
  return Object.prototype.hasOwnProperty.call(DEFAULT_MODELS, cleaned)
    ? cleaned
    : null;
}

function getConfig(env = process.env) {
  const provider = normalizeProvider(env.LLM_PROVIDER) || 'gemini';

  const keyByProvider = {
    gemini: env.GEMINI_API_KEY,
    openai: env.OPENAI_API_KEY,
    anthropic: env.ANTHROPIC_API_KEY
  };

  const apiKey = String(env.LLM_API_KEY || keyByProvider[provider] || '').trim();
  const model = String(env.LLM_MODEL || DEFAULT_MODELS[provider]).trim();

  return {
    provider,
    model,
    apiKey,
    hasApiKey: apiKey.length > 0,
    keySource: apiKey.length > 0 ? 'server-env' : 'none',
    llmTimeoutMs: parsePositiveInt(env.LLM_TIMEOUT_MS, 25000, 3000, 55000),
    docFetchTimeoutMs: parsePositiveInt(env.DOC_FETCH_TIMEOUT_MS, 4500, 1000, 15000),
    maxSourceChars: parsePositiveInt(env.MAX_SOURCE_CHARS, 5000, 500, 12000),
    maxCharsPerSource: parsePositiveInt(env.MAX_CHARS_PER_SOURCE, 1800, 300, 5000),
    maxSources: parsePositiveInt(env.MAX_SOURCES, 4, 1, 6),
    defaultModels: DEFAULT_MODELS
  };
}

/**
 * Resolve runtime configuration from optional user-supplied BYOK headers:
 *   - X-LLM-API-Key   (user's API key; never logged or persisted)
 *   - X-LLM-Provider  ("gemini" | "openai" | "anthropic")
 *   - X-LLM-Model     (optional model override)
 *
 * Precedence:
 *   1. User-supplied headers (if X-LLM-API-Key is non-empty)
 *   2. Server environment variables (only if configured by site owner)
 */
function getRuntimeConfig(env = process.env, headers = {}) {
  const base = getConfig(env);
  const rawUserApiKey = getHeaderCaseInsensitive(headers, 'x-llm-api-key');

  if (!rawUserApiKey) {
    return base;
  }

  const userApiKey = rawUserApiKey
    .replace(/^['"]|['"]$/g, '')
    .trim()
    .replace(/^Bearer\s+/i, '')
    .trim();

  // Reject obviously invalid/oversized key values
  if (userApiKey.length < 8 || userApiKey.length > 300) {
    return {
      ...base,
      apiKey: '',
      hasApiKey: false,
      keySource: 'invalid-user-header'
    };
  }

  const rawUserProvider = getHeaderCaseInsensitive(headers, 'x-llm-provider');
  const provider = normalizeProvider(rawUserProvider) || base.provider;

  const rawUserModel = getHeaderCaseInsensitive(headers, 'x-llm-model');
  const safeModel = rawUserModel && /^[a-zA-Z0-9._:/-]{2,80}$/.test(rawUserModel)
    ? rawUserModel
    : DEFAULT_MODELS[provider];

  return {
    ...base,
    provider,
    model: safeModel,
    apiKey: userApiKey,
    hasApiKey: true,
    keySource: 'user-header'
  };
}

module.exports = {
  DEFAULT_MODELS,
  getConfig,
  getRuntimeConfig,
  normalizeProvider
};
