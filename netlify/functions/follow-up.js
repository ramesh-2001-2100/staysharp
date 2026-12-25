'use strict';

const { getRuntimeConfig } = require('./lib/config');
const { LlmError, generateCompletion } = require('./lib/llm-adapter');
const { retrieveTrustedDocs } = require('./lib/doc-retriever');
const { ALLOWED_LEVELS } = require('./lib/course-validator');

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

function buildTutorSystemPrompt() {
  return [
    'You are StaySharp, a warm, concise AI tech tutor answering a learner’s follow-up question about their current lesson.',
    'Rules:',
    '- Answer in simple, clear words suitable for reading on a phone screen (usually 2–5 short sentences or a tiny bullet list).',
    '- Stay strictly focused on the current lesson and topic; avoid drifting into unrelated topics.',
    '- When asked for another analogy, give a fresh everyday analogy different from the lesson’s existing analogy.',
    '- If the learner asks about the quiz question or seems stuck on it, give a helpful hint FIRST instead of immediately revealing the exact answer.',
    '- Ground technical claims in the retrieved documentation excerpts when provided. Never fabricate source URLs or citations.',
    '- Return plain text (no JSON, no raw HTML).'
  ].join('\n');
}

function buildTutorUserPrompt({ courseTitle, level, lesson, question, history, docContext }) {
  const safeTitle = String(lesson.title || '').slice(0, 120);
  const safeExplanation = String(
    (lesson.explain && (lesson.explain[level] || lesson.explain.beginner)) || ''
  ).slice(0, 1000);
  const safeAnalogy = String(lesson.analogy || '').slice(0, 350);
  const safeSteps = Array.isArray(lesson.diagram && lesson.diagram.steps)
    ? lesson.diagram.steps.slice(0, 4).map((s, i) => `${i + 1}. ${s.label}: ${s.desc}`).join('\n')
    : '';
  const safeTakeaways = Array.isArray(lesson.takeaways)
    ? lesson.takeaways.slice(0, 4).join('; ')
    : '';
  const safeQuizQ = lesson.quiz && lesson.quiz.q ? String(lesson.quiz.q).slice(0, 240) : '';
  const safeCode = lesson.code ? String(lesson.code).slice(0, 600) : '';

  const recentHistory = Array.isArray(history)
    ? history
        .slice(-3)
        .filter((h) => h && typeof h.q === 'string' && typeof h.a === 'string')
        .map((h) => `Learner: ${h.q.slice(0, 200)}\nTutor: ${h.a.slice(0, 350)}`)
        .join('\n')
    : '';

  const parts = [
    `Course: ${courseTitle}`,
    `Level: ${level}`,
    `Current lesson: ${safeTitle}`,
    `Lesson explanation: ${safeExplanation}`,
    safeAnalogy ? `Current analogy (do not repeat verbatim if asked for a new one): ${safeAnalogy}` : '',
    safeSteps ? `Diagram steps:\n${safeSteps}` : '',
    safeCode ? `Example code:\n${safeCode}` : '',
    safeTakeaways ? `Key takeaways: ${safeTakeaways}` : '',
    safeQuizQ ? `Lesson quiz question (give hints first, do not spoil the answer immediately): ${safeQuizQ}` : '',
    docContext ? `Retrieved documentation excerpts:\n${docContext}` : 'No extra live documentation excerpts were retrieved for this follow-up.',
    recentHistory ? `Recent conversation:\n${recentHistory}` : '',
    `Learner's new question: "${question}"`
  ];

  return parts.filter(Boolean).join('\n\n');
}

function parseRequestBody(rawBody) {
  if (!rawBody) return null;
  try {
    return JSON.parse(rawBody);
  } catch {
    return null;
  }
}

async function handleFollowUp(event, deps = {}) {
  const method = (event.httpMethod || 'GET').toUpperCase();
  if (method === 'OPTIONS') return respond(204, '');
  if (method !== 'POST') {
    return respond(405, { ok: false, code: 'METHOD_NOT_ALLOWED', error: 'Use POST for this endpoint.' });
  }

  const body = parseRequestBody(event.body);
  if (!body) {
    return respond(400, { ok: false, code: 'BAD_REQUEST', error: 'Request body must be valid JSON.' });
  }

  const question = typeof body.question === 'string' ? body.question.trim() : '';
  if (!question || question.length < 2) {
    return respond(400, { ok: false, code: 'BAD_REQUEST', error: 'Please type a question first.' });
  }
  if (question.length > 500) {
    return respond(400, { ok: false, code: 'BAD_REQUEST', error: 'Please keep your question under 500 characters.' });
  }

  const lesson = body.lesson && typeof body.lesson === 'object' ? body.lesson : null;
  if (!lesson || !lesson.title) {
    return respond(400, { ok: false, code: 'BAD_REQUEST', error: 'Current lesson context is missing.' });
  }

  const courseTitle = typeof body.courseTitle === 'string' && body.courseTitle.trim()
    ? body.courseTitle.trim().slice(0, 120)
    : 'Tech Lesson';
  const rawLevel = typeof body.level === 'string' ? body.level.trim().toLowerCase() : 'beginner';
  const level = ALLOWED_LEVELS.has(rawLevel) ? rawLevel : 'beginner';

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
      error: 'No API key provided. Add your own key in AI Settings, or use a quick offline hint.'
    });
  }

  const completeFn = deps.generateCompletion || generateCompletion;
  const retrieveFn = deps.retrieveTrustedDocs || retrieveTrustedDocs;

  try {
    // Only fetch docs when client asks for deeper reference or course had no sources yet
    let docContext = '';
    let sourcesUsed = [];
    const courseSources = Array.isArray(body.sources) ? body.sources : [];

    if (courseSources.length === 0 && question.length >= 12) {
      const retrieval = await retrieveFn(`${courseTitle} ${lesson.title}`, {
        maxSources: 2,
        maxCharsPerSource: 900,
        maxTotalChars: 1600,
        timeoutMs: Math.min(config.docFetchTimeoutMs, 3500)
      });
      docContext = retrieval.contextText;
      sourcesUsed = retrieval.sources;
    } else {
      sourcesUsed = courseSources
        .filter((s) => s && typeof s.title === 'string' && typeof s.url === 'string' && s.url.startsWith('https://'))
        .slice(0, 4)
        .map((s) => ({
          title: s.title.slice(0, 140),
          url: s.url,
          category: typeof s.category === 'string' ? s.category.slice(0, 40) : 'Trusted Source'
        }));
    }

    const answer = await completeFn({
      config,
      systemPrompt: buildTutorSystemPrompt(),
      userPrompt: buildTutorUserPrompt({
        courseTitle,
        level,
        lesson,
        question,
        history: body.history,
        docContext
      }),
      expectJson: false,
      maxTokens: 600,
      temperature: 0.5
    });

    return respond(200, {
      ok: true,
      answer,
      sourcesUsed,
      meta: {
        provider: config.provider,
        model: config.model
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
      error: 'Could not get a tutor reply right now. Please try again.'
    });
  }
}

exports.handler = (event) => handleFollowUp(event);
exports.handleFollowUp = handleFollowUp;
exports.buildTutorSystemPrompt = buildTutorSystemPrompt;
exports.buildTutorUserPrompt = buildTutorUserPrompt;
