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

function getConfig(env = process.env) {
  const rawProvider = String(env.LLM_PROVIDER || 'gemini').trim().toLowerCase();
  const provider = Object.prototype.hasOwnProperty.call(DEFAULT_MODELS, rawProvider)
    ? rawProvider
    : 'gemini';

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
    llmTimeoutMs: parsePositiveInt(env.LLM_TIMEOUT_MS, 25000, 3000, 55000),
    docFetchTimeoutMs: parsePositiveInt(env.DOC_FETCH_TIMEOUT_MS, 4500, 1000, 15000),
    maxSourceChars: parsePositiveInt(env.MAX_SOURCE_CHARS, 5000, 500, 12000),
    maxCharsPerSource: parsePositiveInt(env.MAX_CHARS_PER_SOURCE, 1800, 300, 5000),
    maxSources: parsePositiveInt(env.MAX_SOURCES, 4, 1, 6),
    defaultModels: DEFAULT_MODELS
  };
}

module.exports = {
  DEFAULT_MODELS,
  getConfig
};
