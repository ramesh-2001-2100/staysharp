'use strict';

const ALLOWED_LEVELS = new Set(['beginner', 'intermediate', 'advanced']);
const ALLOWED_DIAGRAM_TYPES = new Set([
  'flow',
  'shipping',
  'layers',
  'branch',
  'tree',
  'loop',
  'balancer'
]);

function stripCodeFences(rawText) {
  let text = String(rawText || '').trim();
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced) {
    text = fenced[1].trim();
  }
  return text;
}

/**
 * Safely parse JSON from an LLM output (handles markdown fences or brief preamble).
 */
function parseJsonFromLlm(rawText) {
  const cleaned = stripCodeFences(rawText);
  try {
    return JSON.parse(cleaned);
  } catch {
    const start = cleaned.indexOf('{');
    const end = cleaned.lastIndexOf('}');
    if (start !== -1 && end > start) {
      return JSON.parse(cleaned.slice(start, end + 1));
    }
    throw new Error('Response did not contain valid JSON.');
  }
}

function asNonEmptyString(val, maxLen = 1200) {
  if (typeof val !== 'string') return '';
  const trimmed = val.trim();
  if (!trimmed) return '';
  return trimmed.length > maxLen ? trimmed.slice(0, maxLen).trim() : trimmed;
}

function asStringArray(val, minItems, maxItems, maxItemLen = 300) {
  if (!Array.isArray(val)) return [];
  const items = val
    .map((item) => asNonEmptyString(item, maxItemLen))
    .filter(Boolean)
    .slice(0, maxItems);
  return items.length >= minItems ? items : [];
}

function slugify(str) {
  return String(str || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 60) || 'custom-course';
}

function normalizeDiagram(rawDiagram, lessonTitle) {
  const errors = [];
  if (!rawDiagram || typeof rawDiagram !== 'object') {
    return {
      value: {
        type: 'flow',
        title: `How ${lessonTitle} works`,
        steps: [
          { label: 'Input', desc: 'Start with the core problem or request.' },
          { label: 'Core Concept', desc: `Apply ${lessonTitle}.` },
          { label: 'Action', desc: 'Process the step clearly.' },
          { label: 'Result', desc: 'Observe the final outcome.' }
        ]
      },
      warnings: ['Diagram missing; used safe fallback flow.']
    };
  }

  const rawType = asNonEmptyString(rawDiagram.type, 30).toLowerCase();
  const type = ALLOWED_DIAGRAM_TYPES.has(rawType) ? rawType : 'flow';
  const title = asNonEmptyString(rawDiagram.title, 120) || `How ${lessonTitle} works`;

  const steps = Array.isArray(rawDiagram.steps)
    ? rawDiagram.steps
        .map((s) => ({
          label: asNonEmptyString(s && s.label, 48),
          desc: asNonEmptyString(s && s.desc, 220)
        }))
        .filter((s) => s.label && s.desc)
        .slice(0, 4)
    : [];

  if (steps.length < 3) {
    errors.push('Diagram must include at least 3 valid steps.');
    return { value: null, errors };
  }

  // Pad to 4 steps only if layout expects 4 (keeps SVG nodes balanced)
  if (steps.length === 3 && (type === 'branch' || type === 'tree' || type === 'loop')) {
    steps.push({
      label: 'Outcome',
      desc: 'Result of completing the previous step.'
    });
  }

  return { value: { type, title, steps }, warnings: [] };
}

function normalizeQuiz(rawQuiz, lessonIdx) {
  if (!rawQuiz || typeof rawQuiz !== 'object') {
    return { error: `Lesson ${lessonIdx + 1}: quiz object is missing.` };
  }

  const q = asNonEmptyString(rawQuiz.q, 280);
  const options = asStringArray(rawQuiz.options, 3, 4, 220);
  const feedback = asNonEmptyString(rawQuiz.feedback, 400);
  const correct = Number.isInteger(rawQuiz.correct) ? rawQuiz.correct : Number.parseInt(rawQuiz.correct, 10);

  if (!q) return { error: `Lesson ${lessonIdx + 1}: quiz question is missing.` };
  if (options.length < 3) return { error: `Lesson ${lessonIdx + 1}: quiz needs at least 3 options.` };
  if (!Number.isInteger(correct) || correct < 0 || correct >= options.length) {
    return { error: `Lesson ${lessonIdx + 1}: quiz correct index is out of range.` };
  }

  return {
    value: {
      q,
      options,
      correct,
      feedback: feedback || 'Great job — you grasped the core idea.'
    }
  };
}

/**
 * Validate and normalize an LLM-generated course JSON payload into the exact
 * schema expected by the StaySharp frontend renderer.
 * Never trusts LLM-supplied source URLs; always attaches only retrievedSources.
 */
function validateAndNormalizeCourse(rawData, { topic, level, depth, retrievedSources = [], retrievalNote = '' }) {
  const errors = [];

  if (!rawData || typeof rawData !== 'object' || Array.isArray(rawData)) {
    return { ok: false, errors: ['Course payload must be a JSON object.'] };
  }

  const title = asNonEmptyString(rawData.title, 100);
  const subtitle = asNonEmptyString(rawData.subtitle, 200);
  if (!title) errors.push('Course title is missing.');
  if (!subtitle) errors.push('Course subtitle is missing.');

  const safeLevel = ALLOWED_LEVELS.has(level) ? level : 'beginner';

  if (!Array.isArray(rawData.lessons) || rawData.lessons.length === 0) {
    return { ok: false, errors: ['Course must include a non-empty lessons array.'] };
  }

  const normalizedLessons = [];
  for (let i = 0; i < rawData.lessons.length && i < depth; i++) {
    const raw = rawData.lessons[i];
    if (!raw || typeof raw !== 'object') {
      errors.push(`Lesson ${i + 1}: must be an object.`);
      continue;
    }

    const lessonTitle = asNonEmptyString(raw.title, 110);
    if (!lessonTitle) {
      errors.push(`Lesson ${i + 1}: title is missing.`);
      continue;
    }

    const rawExplain = raw.explain && typeof raw.explain === 'object' ? raw.explain : {};
    const primaryText = asNonEmptyString(
      rawExplain[safeLevel] || raw.explanation || rawExplain.beginner || rawExplain.intermediate || rawExplain.advanced,
      1400
    );
    if (!primaryText) {
      errors.push(`Lesson ${i + 1}: explanation is missing.`);
      continue;
    }

    const explain = {
      beginner: asNonEmptyString(rawExplain.beginner, 1400) || primaryText,
      intermediate: asNonEmptyString(rawExplain.intermediate, 1400) || primaryText,
      advanced: asNonEmptyString(rawExplain.advanced, 1400) || primaryText
    };

    const analogy = asNonEmptyString(raw.analogy, 500);
    if (!analogy) {
      errors.push(`Lesson ${i + 1}: analogy is missing.`);
      continue;
    }

    const diagramResult = normalizeDiagram(raw.diagram, lessonTitle);
    if (!diagramResult.value) {
      errors.push(...diagramResult.errors.map((e) => `Lesson ${i + 1}: ${e}`));
      continue;
    }

    const code = typeof raw.code === 'string' && raw.code.trim()
      ? raw.code.trim().slice(0, 2200)
      : '// No code example needed for this conceptual step';
    const codeTitle = asNonEmptyString(raw.codeTitle, 110) || `Example: ${lessonTitle}`;
    const codeLang = asNonEmptyString(raw.codeLang, 30) || 'text';

    const breakdown = asStringArray(raw.breakdown, 1, 6, 320);
    if (breakdown.length === 0) {
      errors.push(`Lesson ${i + 1}: breakdown must have at least 1 explanation.`);
      continue;
    }

    const takeaways = asStringArray(raw.takeaways, 1, 5, 280);
    if (takeaways.length === 0) {
      errors.push(`Lesson ${i + 1}: takeaways must have at least 1 item.`);
      continue;
    }

    const quizResult = normalizeQuiz(raw.quiz, i);
    if (!quizResult.value) {
      errors.push(quizResult.error);
      continue;
    }

    const rawMinutes = Number.parseInt(raw.minutes, 10);
    const minutes = Number.isFinite(rawMinutes) ? Math.min(Math.max(rawMinutes, 2), 15) : 3;

    normalizedLessons.push({
      title: lessonTitle,
      minutes,
      explain,
      analogy,
      diagram: diagramResult.value,
      codeTitle,
      codeLang,
      code,
      breakdown,
      takeaways,
      quiz: quizResult.value
    });
  }

  if (normalizedLessons.length < Math.min(depth, 2)) {
    return {
      ok: false,
      errors: errors.length ? errors : ['Not enough valid lessons were generated.']
    };
  }

  // Strictly attach only server-verified retrieved sources (never LLM-invented URLs)
  const safeSources = Array.isArray(retrievedSources)
    ? retrievedSources
        .filter((s) => s && typeof s.title === 'string' && typeof s.url === 'string' && s.url.startsWith('https://'))
        .map((s) => ({
          title: s.title.slice(0, 140),
          url: s.url,
          category: asNonEmptyString(s.category, 40) || 'Trusted Source'
        }))
    : [];

  const totalMinutes = normalizedLessons.reduce((sum, l) => sum + l.minutes, 0);

  return {
    ok: true,
    course: {
      id: slugify(title || topic),
      title,
      subtitle,
      level: safeLevel,
      totalMinutes,
      isCustom: true,
      generatedBy: 'ai',
      sources: safeSources,
      retrievalNote: asNonEmptyString(retrievalNote, 260),
      lessons: normalizedLessons
    },
    errors
  };
}

module.exports = {
  ALLOWED_LEVELS,
  ALLOWED_DIAGRAM_TYPES,
  parseJsonFromLlm,
  validateAndNormalizeCourse
};
