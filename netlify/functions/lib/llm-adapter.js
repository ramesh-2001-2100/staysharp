'use strict';

class LlmError extends Error {
  constructor(code, userMessage, statusCode = 500, details = '') {
    super(userMessage);
    this.name = 'LlmError';
    this.code = code;
    this.userMessage = userMessage;
    this.statusCode = statusCode;
    this.details = details;
  }
}

async function fetchWithTimeout(url, options, timeoutMs) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } catch (err) {
    if (err && (err.name === 'AbortError' || err.code === 'ABORT_ERR')) {
      throw new LlmError(
        'LLM_TIMEOUT',
        'The AI tutor took too long to respond. Please try again.',
        504
      );
    }
    throw new LlmError(
      'LLM_NETWORK_ERROR',
      'Could not reach the AI provider. Please check your connection and try again.',
      502,
      err ? err.message : ''
    );
  } finally {
    clearTimeout(timer);
  }
}

function redactPotentialKeys(text) {
  return String(text || '')
    .replace(/sk-[a-zA-Z0-9_-]{8,}/g, 'sk-***')
    .replace(/AIza[a-zA-Z0-9_-]{8,}/g, 'AIza***')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 180);
}

async function extractProviderDetail(res) {
  try {
    const data = await res.json();
    const raw = data?.error?.message || data?.message || '';
    return raw ? redactPotentialKeys(raw) : '';
  } catch {
    return '';
  }
}

function mapHttpError(status, provider, { keySource = 'server-env', detail = '' } = {}) {
  const isUserKey = keySource === 'user-header';
  const safeDetail = detail ? redactPotentialKeys(detail) : '';
  const suffix = safeDetail ? ` (${safeDetail})` : '';

  if (status === 401 || status === 403) {
    return new LlmError(
      'LLM_AUTH_ERROR',
      isUserKey
        ? `Your ${provider} API key was rejected (HTTP ${status})${suffix}. Double-check the key and provider in AI Settings.`
        : `The ${provider} API key appears invalid or lacks permission${suffix}. Please verify server environment variables.`,
      502
    );
  }
  if (status === 404) {
    return new LlmError(
      'LLM_MODEL_NOT_FOUND',
      isUserKey
        ? `The ${provider} model was not found${suffix}. Leave the Model field blank in AI Settings to use the default.`
        : `The configured ${provider} model was not found${suffix}.`,
      502
    );
  }
  if (status === 400) {
    return new LlmError(
      'LLM_BAD_REQUEST',
      `The ${provider} request was rejected${suffix}. Check your provider and model in AI Settings.`,
      502
    );
  }
  if (status === 429) {
    return new LlmError(
      'LLM_RATE_LIMIT',
      `The ${provider} API is rate-limited or out of quota${suffix}. Please wait a moment and try again.`,
      429
    );
  }
  if (status >= 500) {
    return new LlmError(
      'LLM_PROVIDER_ERROR',
      'The AI provider is temporarily unavailable. Please try again shortly.',
      502
    );
  }
  return new LlmError(
    'LLM_HTTP_ERROR',
    `The AI provider returned an unexpected error (HTTP ${status})${suffix}.`,
    502
  );
}

/**
 * Provider adapter: Google Gemini (default, low-cost, native JSON mode)
 */
async function callGemini({ config, systemPrompt, userPrompt, expectJson, maxTokens, temperature, fetchImpl }) {
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(config.model)}:generateContent?key=${encodeURIComponent(config.apiKey)}`;
  const body = {
    system_instruction: {
      parts: [{ text: systemPrompt }]
    },
    contents: [
      {
        role: 'user',
        parts: [{ text: userPrompt }]
      }
    ],
    generationConfig: {
      temperature,
      maxOutputTokens: maxTokens
    }
  };

  if (expectJson) {
    body.generationConfig.responseMimeType = 'application/json';
  }

  const res = await fetchImpl(
    endpoint,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    },
    config.llmTimeoutMs
  );

  if (!res.ok) {
    const detail = await extractProviderDetail(res);
    throw mapHttpError(res.status, 'Gemini', { keySource: config.keySource, detail });
  }

  const data = await res.json();
  const text = data?.candidates?.[0]?.content?.parts
    ?.map((p) => (typeof p?.text === 'string' ? p.text : ''))
    .join('')
    .trim();

  if (!text) {
    throw new LlmError(
      'LLM_EMPTY_RESPONSE',
      'The AI tutor returned an empty response. Please try again.',
      502
    );
  }
  return text;
}

/**
 * Provider adapter: OpenAI (gpt-4o-mini or any chat-completions model)
 */
async function callOpenAI({ config, systemPrompt, userPrompt, expectJson, maxTokens, temperature, fetchImpl }) {
  const body = {
    model: config.model,
    temperature,
    max_tokens: maxTokens,
    messages: [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: userPrompt }
    ]
  };

  if (expectJson) {
    body.response_format = { type: 'json_object' };
  }

  const res = await fetchImpl(
    'https://api.openai.com/v1/chat/completions',
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${config.apiKey}`
      },
      body: JSON.stringify(body)
    },
    config.llmTimeoutMs
  );

  if (!res.ok) {
    const detail = await extractProviderDetail(res);
    throw mapHttpError(res.status, 'OpenAI', { keySource: config.keySource, detail });
  }

  const data = await res.json();
  const text = data?.choices?.[0]?.message?.content?.trim();
  if (!text) {
    throw new LlmError(
      'LLM_EMPTY_RESPONSE',
      'The AI tutor returned an empty response. Please try again.',
      502
    );
  }
  return text;
}

/**
 * Provider adapter: Anthropic (Claude Haiku or any Messages API model)
 */
async function callAnthropic({ config, systemPrompt, userPrompt, maxTokens, temperature, fetchImpl }) {
  const body = {
    model: config.model,
    max_tokens: maxTokens,
    temperature,
    system: systemPrompt,
    messages: [
      { role: 'user', content: userPrompt }
    ]
  };

  const res = await fetchImpl(
    'https://api.anthropic.com/v1/messages',
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': config.apiKey,
        'anthropic-version': '2023-06-01'
      },
      body: JSON.stringify(body)
    },
    config.llmTimeoutMs
  );

  if (!res.ok) {
    const detail = await extractProviderDetail(res);
    throw mapHttpError(res.status, 'Anthropic', { keySource: config.keySource, detail });
  }

  const data = await res.json();
  const text = data?.content
    ?.filter((block) => block && block.type === 'text')
    .map((block) => block.text)
    .join('')
    .trim();

  if (!text) {
    throw new LlmError(
      'LLM_EMPTY_RESPONSE',
      'The AI tutor returned an empty response. Please try again.',
      502
    );
  }
  return text;
}

const PROVIDERS = {
  gemini: callGemini,
  openai: callOpenAI,
  anthropic: callAnthropic
};

/**
 * Generate text via the configured LLM provider.
 * Provider can be switched via LLM_PROVIDER env var or runtime BYOK headers.
 */
async function generateCompletion({
  config,
  systemPrompt,
  userPrompt,
  expectJson = false,
  maxTokens = 3200,
  temperature = 0.4,
  fetchImpl = fetchWithTimeout
}) {
  if (!config || !config.hasApiKey) {
    throw new LlmError(
      'MISSING_API_KEY',
      'No API key provided. Add your own key in AI Settings, or use Offline Mode.',
      503
    );
  }

  const runner = PROVIDERS[config.provider];
  if (!runner) {
    throw new LlmError(
      'UNSUPPORTED_PROVIDER',
      `Unsupported LLM provider "${config.provider}". Use gemini, openai, or anthropic.`,
      500
    );
  }

  return runner({
    config,
    systemPrompt,
    userPrompt,
    expectJson,
    maxTokens,
    temperature,
    fetchImpl
  });
}

module.exports = {
  LlmError,
  generateCompletion,
  mapHttpError,
  redactPotentialKeys,
  PROVIDERS
};
