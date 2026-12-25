import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(import.meta.dirname, '..');

const { getConfig, getRuntimeConfig } = require('../netlify/functions/lib/config');
const { LlmError, mapHttpError, redactPotentialKeys } = require('../netlify/functions/lib/llm-adapter');
const { selectTrustedSources } = require('../netlify/functions/lib/trusted-sources');
const {
  isAllowedUrl,
  extractTextFromHtml,
  retrieveTrustedDocs
} = require('../netlify/functions/lib/doc-retriever');
const {
  parseJsonFromLlm,
  validateAndNormalizeCourse
} = require('../netlify/functions/lib/course-validator');
const { handleGenerateCourse } = require('../netlify/functions/generate-course');
const { handleFollowUp, buildTutorSystemPrompt } = require('../netlify/functions/follow-up');

function makeValidCourseJson(lessonCount = 3) {
  return JSON.stringify({
    title: 'Docker Containers',
    subtitle: 'Learn how containers package apps consistently.',
    lessons: Array.from({ length: lessonCount }, (_, i) => ({
      title: `Docker Lesson ${i + 1}`,
      minutes: 3,
      explain: {
        beginner: 'Docker wraps your app and its dependencies into one portable box.',
        intermediate: 'Containers share the host OS kernel using namespaces and cgroups.',
        advanced: 'OverlayFS provides copy-on-write layers over immutable image digests.'
      },
      analogy: 'Like a standardized shipping container that fits trucks, trains, and ships.',
      diagram: {
        type: 'flow',
        title: 'Container flow',
        steps: [
          { label: 'Code', desc: 'Your source files.' },
          { label: 'Dockerfile', desc: 'Build instructions.' },
          { label: 'Image', desc: 'Immutable snapshot.' },
          { label: 'Container', desc: 'Running instance.' }
        ]
      },
      codeTitle: 'Run nginx',
      codeLang: 'bash',
      code: 'docker run -d -p 8080:80 nginx',
      breakdown: ['Starts Nginx detached', 'Maps port 8080 to 80'],
      takeaways: ['Same behavior everywhere', 'Fast startup'],
      quiz: {
        q: 'What does a container share with the host?',
        options: ['The host OS kernel', 'Nothing at all', 'Only browser tabs'],
        correct: 0,
        feedback: 'Correct! Sharing the kernel keeps containers lightweight.'
      }
    }))
  });
}

test('config defaults to gemini-2.5-flash and flags missing API key', () => {
  const cfg = getConfig({});
  assert.equal(cfg.provider, 'gemini');
  assert.equal(cfg.model, 'gemini-2.5-flash');
  assert.equal(cfg.hasApiKey, false);

  const openaiCfg = getConfig({ LLM_PROVIDER: 'openai', OPENAI_API_KEY: 'sk-test' });
  assert.equal(openaiCfg.provider, 'openai');
  assert.equal(openaiCfg.model, 'gpt-4o-mini');
  assert.equal(openaiCfg.hasApiKey, true);
});

test('getRuntimeConfig prefers user BYOK headers over server env and rejects invalid keys', () => {
  const byok = getRuntimeConfig(
    { LLM_PROVIDER: 'gemini', LLM_API_KEY: 'server-key-123456' },
    {
      'X-LLM-API-Key': 'user-key-987654321',
      'X-LLM-Provider': 'openai',
      'X-LLM-Model': 'gpt-4o-mini'
    }
  );
  assert.equal(byok.hasApiKey, true);
  assert.equal(byok.keySource, 'user-header');
  assert.equal(byok.provider, 'openai');
  assert.equal(byok.apiKey, 'user-key-987654321');
  assert.equal(byok.model, 'gpt-4o-mini');

  const shortKey = getRuntimeConfig({}, { 'x-llm-api-key': 'abc' });
  assert.equal(shortKey.hasApiKey, false);
  assert.equal(shortKey.keySource, 'invalid-user-header');

  const noHeader = getRuntimeConfig({}, {});
  assert.equal(noHeader.hasApiKey, false);
  assert.equal(noHeader.keySource, 'none');

  const bearerStripped = getRuntimeConfig({}, { 'x-llm-api-key': '  "Bearer sk-test123456789"  ', 'x-llm-provider': 'openai' });
  assert.equal(bearerStripped.hasApiKey, true);
  assert.equal(bearerStripped.apiKey, 'sk-test123456789');

  const userAuthErr = mapHttpError(401, 'OpenAI', { keySource: 'user-header', detail: 'Incorrect API key provided: sk-secret12345678' });
  assert.match(userAuthErr.userMessage, /AI Settings/);
  assert.doesNotMatch(userAuthErr.userMessage, /server environment variables/i);
  assert.doesNotMatch(userAuthErr.userMessage, /sk-secret12345678/);
  assert.equal(redactPotentialKeys('Key AIzaSyDummyKey123456789 bad'), 'Key AIza*** bad');

  const modelErr = mapHttpError(404, 'OpenAI', { keySource: 'user-header', detail: 'model not found' });
  assert.equal(modelErr.code, 'LLM_MODEL_NOT_FOUND');
});

test('selectTrustedSources prioritizes official docs and MDN', () => {
  const dockerSources = selectTrustedSources('Teach me Docker containers', 3);
  assert.ok(dockerSources.length >= 2);
  assert.equal(dockerSources[0].category, 'Official Docs');

  const restSources = selectTrustedSources('REST APIs', 3);
  assert.ok(restSources.some((s) => s.category === 'MDN Web Docs'));

  const unknownSources = selectTrustedSources('Quantum Gardening', 3);
  assert.equal(unknownSources.length, 1);
  assert.equal(unknownSources[0].category, 'Supporting Background');
});

test('isAllowedUrl blocks non-HTTPS and unlisted hosts', () => {
  assert.equal(isAllowedUrl('https://docs.docker.com/reference/dockerfile/'), true);
  assert.equal(isAllowedUrl('https://developer.mozilla.org/en-US/docs/Web/HTTP'), true);
  assert.equal(isAllowedUrl('http://docs.docker.com/reference/dockerfile/'), false);
  assert.equal(isAllowedUrl('https://evil.example.com/docker'), false);
  assert.equal(isAllowedUrl('http://169.254.169.254/latest/meta-data/'), false);
});

test('extractTextFromHtml strips scripts, styles, nav, and boilerplate', () => {
  const html = `
    <html>
      <head><title>Docker Overview</title><style>.x{color:red}</style></head>
      <body>
        <nav>Home Pricing Login Docs Menu Item</nav>
        <main>
          <article>
            <h1>What is a container?</h1>
            <p>A container is a standard unit of software that packages up code and all its dependencies so the application runs quickly and reliably from one computing environment to another.</p>
            <script>alert("should be stripped")</script>
          </article>
        </main>
        <footer>Copyright Example Corp All Rights Reserved</footer>
      </body>
    </html>
  `;
  const text = extractTextFromHtml(html, 500);
  assert.match(text, /standard unit of software/);
  assert.doesNotMatch(text, /Pricing Login/);
  assert.doesNotMatch(text, /should be stripped/);
  assert.doesNotMatch(text, /Copyright/);
});

test('retrieveTrustedDocs reports transparently when sources cannot be reached', async () => {
  const result = await retrieveTrustedDocs('Docker containers', {
    fetchImpl: async () => {
      throw new Error('network down');
    }
  });
  assert.deepEqual(result.sources, []);
  assert.equal(result.contextText, '');
  assert.match(result.retrievalNote, /could not be reached/i);
});

test('parseJsonFromLlm handles markdown-fenced JSON', () => {
  const parsed = parseJsonFromLlm('```json\n{"hello":"world"}\n```');
  assert.deepEqual(parsed, { hello: 'world' });
});

test('validateAndNormalizeCourse rejects malformed data and strips invented URLs', () => {
  const bad = validateAndNormalizeCourse({ title: 'X', lessons: [] }, { topic: 'X', level: 'beginner', depth: 3 });
  assert.equal(bad.ok, false);

  const raw = JSON.parse(makeValidCourseJson(3));
  raw.sources = [{ title: 'Fake Source', url: 'https://fake.example.com/nope', category: 'Official Docs' }];
  const verified = [{ title: 'Docker Docs', url: 'https://docs.docker.com/get-started/', category: 'Official Docs' }];

  const good = validateAndNormalizeCourse(raw, {
    topic: 'Docker',
    level: 'beginner',
    depth: 3,
    retrievedSources: verified,
    retrievalNote: 'Grounded using 1 retrieved trusted source.'
  });
  assert.equal(good.ok, true);
  assert.equal(good.course.lessons.length, 3);
  assert.deepEqual(good.course.sources, verified);
});

test('generate-course returns 503 when API key is missing', async () => {
  const res = await handleGenerateCourse(
    { httpMethod: 'POST', body: JSON.stringify({ topic: 'Docker', level: 'beginner', depth: 3 }) },
    { config: getConfig({}) }
  );
  assert.equal(res.statusCode, 503);
  const body = JSON.parse(res.body);
  assert.equal(body.ok, false);
  assert.equal(body.code, 'MISSING_API_KEY');
});

test('generate-course returns 400 on invalid input', async () => {
  const res = await handleGenerateCourse(
    { httpMethod: 'POST', body: JSON.stringify({ topic: '' }) },
    { config: getConfig({ LLM_API_KEY: 'test-key' }) }
  );
  assert.equal(res.statusCode, 400);
});

test('generate-course succeeds with mocked retrieval and LLM', async () => {
  const mockSources = [
    { title: 'Docker Docs — Overview', url: 'https://docs.docker.com/get-started/', category: 'Official Docs' }
  ];
  const res = await handleGenerateCourse(
    { httpMethod: 'POST', body: JSON.stringify({ topic: 'Docker containers', level: 'beginner', depth: 3 }) },
    {
      config: getConfig({ LLM_API_KEY: 'test-key', LLM_PROVIDER: 'gemini' }),
      retrieveTrustedDocs: async () => ({
        sources: mockSources,
        contextText: 'Docker packages code and dependencies into containers.',
        retrievalNote: 'Grounded using 1 retrieved trusted source.'
      }),
      generateCompletion: async () => makeValidCourseJson(3)
    }
  );
  assert.equal(res.statusCode, 200);
  const body = JSON.parse(res.body);
  assert.equal(body.ok, true);
  assert.equal(body.course.generatedBy, 'ai');
  assert.equal(body.course.lessons.length, 3);
  assert.deepEqual(body.course.sources, mockSources);
});

test('generate-course handles malformed LLM JSON gracefully', async () => {
  const res = await handleGenerateCourse(
    { httpMethod: 'POST', body: JSON.stringify({ topic: 'Docker', level: 'beginner', depth: 3 }) },
    {
      config: getConfig({ LLM_API_KEY: 'test-key' }),
      retrieveTrustedDocs: async () => ({ sources: [], contextText: '', retrievalNote: 'None' }),
      generateCompletion: async () => 'Sorry, here is plain text instead of JSON!'
    }
  );
  assert.equal(res.statusCode, 502);
  const body = JSON.parse(res.body);
  assert.equal(body.code, 'INVALID_JSON');
});

test('generate-course handles LLM timeout error gracefully', async () => {
  const res = await handleGenerateCourse(
    { httpMethod: 'POST', body: JSON.stringify({ topic: 'Docker', level: 'beginner', depth: 3 }) },
    {
      config: getConfig({ LLM_API_KEY: 'test-key' }),
      retrieveTrustedDocs: async () => ({ sources: [], contextText: '', retrievalNote: 'None' }),
      generateCompletion: async () => {
        throw new LlmError('LLM_TIMEOUT', 'Timed out', 504);
      }
    }
  );
  assert.equal(res.statusCode, 504);
  const body = JSON.parse(res.body);
  assert.equal(body.code, 'LLM_TIMEOUT');
});

test('follow-up returns 503 when API key is missing and 200 when configured', async () => {
  const missingRes = await handleFollowUp(
    {
      httpMethod: 'POST',
      body: JSON.stringify({
        question: 'Give me another analogy',
        courseTitle: 'Docker',
        lesson: { title: 'Why Containers Exist', explain: { beginner: 'Boxes' } }
      })
    },
    { config: getConfig({}) }
  );
  assert.equal(missingRes.statusCode, 503);

  const okRes = await handleFollowUp(
    {
      httpMethod: 'POST',
      body: JSON.stringify({
        question: 'Give me a hint for the quiz',
        courseTitle: 'Docker',
        level: 'beginner',
        lesson: {
          title: 'Why Containers Exist',
          explain: { beginner: 'Docker packages apps in boxes.' },
          quiz: { q: 'What does a container share with the host?' }
        },
        sources: [{ title: 'Docker Docs', url: 'https://docs.docker.com/', category: 'Official Docs' }]
      })
    },
    {
      config: getConfig({ LLM_API_KEY: 'test-key' }),
      generateCompletion: async () => 'Hint: think about what part of the operating system a container does NOT duplicate!'
    }
  );
  assert.equal(okRes.statusCode, 200);
  const body = JSON.parse(okRes.body);
  assert.equal(body.ok, true);
  assert.match(body.answer, /Hint:/);
  assert.match(buildTutorSystemPrompt(), /hint/i);
});

test('index.html has zero exposed secrets, zero external CDNs, and valid JS syntax', () => {
  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf-8');
  assert.doesNotMatch(html, /AIza[0-9A-Za-z_-]{20,}/);
  assert.doesNotMatch(html, /sk-[0-9A-Za-z_-]{20,}/);
  assert.doesNotMatch(html, /sk-ant-[0-9A-Za-z_-]{10,}/);
  assert.doesNotMatch(html, /<script[^>]+src=/i);
  assert.doesNotMatch(html, /<link[^>]+rel=["']stylesheet["']/i);
  assert.match(html, /\/\.netlify\/functions\/generate-course/);
  assert.match(html, /\/\.netlify\/functions\/follow-up/);
  assert.match(html, /Learning Sources/);
  assert.match(html, /ai-settings-modal/);
  assert.match(html, /X-LLM-API-Key/);
  assert.match(html, /X-LLM-Provider/);
  assert.match(html, /Clear Key/);

  const match = html.match(/<script>([\s\S]*?)<\/script>/);
  assert.ok(match, 'Expected inline <script> in index.html');
  const tmpFile = path.join('/tmp', 'staysharp_frontend_check.js');
  fs.writeFileSync(tmpFile, match[1], 'utf-8');
  try {
    execFileSync('node', ['--check', tmpFile]);
  } finally {
    fs.unlinkSync(tmpFile);
  }
});
