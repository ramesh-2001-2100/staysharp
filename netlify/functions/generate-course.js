'use strict';

const { getRuntimeConfig } = require('./lib/config');
const { LlmError, generateCompletion } = require('./lib/llm-adapter');
const { retrieveTrustedDocs } = require('./lib/doc-retriever');
const {
  ALLOWED_LEVELS,
  parseJsonFromLlm,
  validateAndNormalizeCourse
} = require('./lib/course-validator');

const JSON_HEADERS = {
  'Content-Type': 'application/json; charset=utf-8',
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'Content-Type, X-LLM-API-Key, X-LLM-Provider, X-LLM-Model',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Cache-Control': 'no-store'
};

function respond(statusCode, payload) {
  return {
    statusCode,
    headers: JSON_HEADERS,
    body: JSON.stringify(payload)
  };
}

function buildSystemPrompt() {
  return [
    'You are StaySharp, a friendly and accurate AI tech tutor inspired by roadmap.sh, KodeKloud, and Educative.io.',
    'Generate a structured mini-course written in simple, clear words with everyday analogies, interactive diagram steps, practical examples, and knowledge checks.',
    'Rules:',
    '- Return ONLY valid JSON matching the requested schema. No markdown fences, no commentary outside JSON.',
    '- Ground explanations in the retrieved documentation excerpts when provided.',
    '- Do NOT invent source URLs, citations, or fake statistics.',
    '- If no reference excerpts are provided, stay accurate and concise using established technical knowledge.',
    '- Adapt depth and tone to the requested learning level (beginner, intermediate, advanced).',
    '- Choose diagram.type from: flow, shipping, layers, branch, tree, loop, balancer.',
    '- Provide 4 concise diagram steps per lesson (label <= 20 chars, desc <= 140 chars).',
    '- Keep code examples short, realistic, and runnable/readable on a phone screen (<= 16 lines).',
    '- Provide exactly 3 quiz options with correct as a 0-based integer index (0, 1, or 2).'
  ].join('\n');
}

function buildUserPrompt({ topic, level, depth, contextText, retrievalNote }) {
  const docsSection = contextText
    ? `TRUSTED DOCUMENTATION EXCERPTS:\n${contextText}\n\nNote: ${retrievalNote}`
    : `TRUSTED DOCUMENTATION EXCERPTS:\nNone retrieved. (${retrievalNote}) Do NOT claim a specific doc URL supports your answer.`;

  return `Create a ${depth}-lesson tech course on: "${topic}"
Target learner level: ${level}

${docsSection}

Return a single JSON object with this exact shape:
{
  "title": "Short course title",
  "subtitle": "One-sentence summary of what the learner will understand",
  "lessons": [
    {
      "title": "Lesson title",
      "minutes": 3,
      "explain": {
        "beginner": "Plain-English explanation with zero jargon",
        "intermediate": "Practical patterns and trade-offs explanation",
        "advanced": "Internals, edge cases, and scaling explanation"
      },
      "analogy": "Relatable everyday analogy",
      "diagram": {
        "type": "flow",
        "title": "Short diagram caption",
        "steps": [
          { "label": "Step 1", "desc": "Short explanation" },
          { "label": "Step 2", "desc": "Short explanation" },
          { "label": "Step 3", "desc": "Short explanation" },
          { "label": "Step 4", "desc": "Short explanation" }
        ]
      },
      "codeTitle": "Short title for the example",
      "codeLang": "bash|javascript|python|sql|yaml|dockerfile|nginx|json|text",
      "code": "Short practical example",
      "breakdown": ["Line/part 1 explanation", "Line/part 2 explanation", "Line/part 3 explanation"],
      "takeaways": ["Key point 1", "Key point 2", "Key point 3"],
      "quiz": {
        "q": "Short concept-check question",
        "options": ["Option A", "Option B", "Option C"],
        "correct": 0,
        "feedback": "Friendly explanation of why the right option is correct"
      }
    }
  ]
}

Generate exactly ${depth} lessons.`;
}

function parseRequestBody(rawBody) {
  if (!rawBody) return null;
  try {
    return JSON.parse(rawBody);
  } catch {
    return null;
  }
}

async function handleGenerateCourse(event, deps = {}) {
  const method = (event.httpMethod || 'GET').toUpperCase();
  if (method === 'OPTIONS') return respond(204, '');
  if (method !== 'POST') {
    return respond(405, { ok: false, code: 'METHOD_NOT_ALLOWED', error: 'Use POST for this endpoint.' });
  }

  const body = parseRequestBody(event.body);
  if (!body) {
    return respond(400, { ok: false, code: 'BAD_REQUEST', error: 'Request body must be valid JSON.' });
  }

  const topic = typeof body.topic === 'string' ? body.topic.trim() : '';
  if (!topic || topic.length < 2) {
    return respond(400, { ok: false, code: 'BAD_REQUEST', error: 'Please enter a valid tech topic (at least 2 characters).' });
  }
  if (topic.length > 160) {
    return respond(400, { ok: false, code: 'BAD_REQUEST', error: 'Topic is too long. Please keep it under 160 characters.' });
  }

  const rawLevel = typeof body.level === 'string' ? body.level.trim().toLowerCase() : 'beginner';
  const level = ALLOWED_LEVELS.has(rawLevel) ? rawLevel : 'beginner';

  const rawDepth = Number.parseInt(body.depth, 10);
  const depth = rawDepth === 3 ? 3 : 5;

  const config = deps.config || getRuntimeConfig(process.env, event.headers);
  if (config.keySource === 'invalid-user-header') {
    return respond(400, {
      ok: false,
      code: 'INVALID_API_KEY',
      error: 'The API key format looks invalid. Please check your key in AI Settings.'
    });
  }
  if (!config.hasApiKey) {
    return respond(503, {
      ok: false,
      code: 'MISSING_API_KEY',
      error: 'No API key provided. Add your own key in AI Settings, or use Offline Mode.'
    });
  }

  const retrieveFn = deps.retrieveTrustedDocs || retrieveTrustedDocs;
  const completeFn = deps.generateCompletion || generateCompletion;

  try {
    const retrieval = await retrieveFn(topic, {
      maxSources: config.maxSources,
      maxCharsPerSource: config.maxCharsPerSource,
      maxTotalChars: config.maxSourceChars,
      timeoutMs: config.docFetchTimeoutMs
    });

    const systemPrompt = buildSystemPrompt();
    const userPrompt = buildUserPrompt({
      topic,
      level,
      depth,
      contextText: retrieval.contextText,
      retrievalNote: retrieval.retrievalNote
    });

    const rawText = await completeFn({
      config,
      systemPrompt,
      userPrompt,
      expectJson: true,
      maxTokens: depth === 3 ? 2800 : 4200,
      temperature: 0.4
    });

    let parsed;
    try {
      parsed = parseJsonFromLlm(rawText);
    } catch {
      return respond(502, {
        ok: false,
        code: 'INVALID_JSON',
        error: 'The AI tutor returned a response that could not be read cleanly. Please tap Retry.'
      });
    }

    const validation = validateAndNormalizeCourse(parsed, {
      topic,
      level,
      depth,
      retrievedSources: retrieval.sources,
      retrievalNote: retrieval.retrievalNote
    });

    if (!validation.ok) {
      return respond(502, {
        ok: false,
        code: 'SCHEMA_VALIDATION_FAILED',
        error: 'The AI tutor returned an incomplete course structure. Please tap Retry.'
      });
    }

    return respond(200, {
      ok: true,
      course: validation.course,
      meta: {
        provider: config.provider,
        model: config.model,
        sourceCount: validation.course.sources.length
      }
    });
  } catch (err) {
    if (err instanceof LlmError) {
      return respond(err.statusCode, {
        ok: false,
        code: err.code,
        error: err.userMessage
      });
    }
    return respond(500, {
      ok: false,
      code: 'INTERNAL_ERROR',
      error: 'Something went wrong while generating your course. Please try again.'
    });
  }
}

exports.handler = (event) => handleGenerateCourse(event);
exports.handleGenerateCourse = handleGenerateCourse;
exports.buildSystemPrompt = buildSystemPrompt;
exports.buildUserPrompt = buildUserPrompt;
