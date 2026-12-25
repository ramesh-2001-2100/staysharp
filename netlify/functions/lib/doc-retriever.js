'use strict';

const { ALLOWED_HOSTS, selectTrustedSources } = require('./trusted-sources');

const HTML_ENTITY_MAP = {
  '&amp;': '&',
  '&lt;': '<',
  '&gt;': '>',
  '&quot;': '"',
  '&#39;': "'",
  '&apos;': "'",
  '&nbsp;': ' ',
  '&mdash;': '—',
  '&ndash;': '–'
};

function isAllowedUrl(urlString) {
  try {
    const parsed = new URL(urlString);
    return parsed.protocol === 'https:' && ALLOWED_HOSTS.has(parsed.hostname.toLowerCase());
  } catch {
    return false;
  }
}

function decodeEntities(text) {
  return text.replace(/&(amp|lt|gt|quot|#39|apos|nbsp|mdash|ndash);/g, (m) => HTML_ENTITY_MAP[m] || m);
}

/**
 * Extract clean educational text from an HTML page, removing navigation,
 * scripts, styles, headers, footers, forms, ads, and boilerplate.
 */
function extractTextFromHtml(html, maxChars = 1800) {
  if (!html || typeof html !== 'string') return '';

  // Prefer <main> or <article> when available to cut out sidebars/menus
  let focused = html;
  const mainMatch = html.match(/<main\b[^>]*>([\s\S]*?)<\/main>/i);
  const articleMatch = html.match(/<article\b[^>]*>([\s\S]*?)<\/article>/i);
  if (mainMatch && mainMatch[1].length > 200) {
    focused = mainMatch[1];
  } else if (articleMatch && articleMatch[1].length > 200) {
    focused = articleMatch[1];
  }

  let cleaned = focused
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(script|style|noscript|svg|nav|header|footer|aside|form|iframe|button)\b[^>]*>[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<(br|p|div|li|h[1-6]|tr|section)\b[^>]*>/gi, '\n')
    .replace(/<[^>]+>/g, ' ');

  cleaned = decodeEntities(cleaned)
    .replace(/[ \t]+/g, ' ')
    .replace(/\n\s*\n+/g, '\n')
    .trim();

  // Drop very short navigation-like lines
  const lines = cleaned
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.length >= 25);

  const joined = lines.join(' ').replace(/\s+/g, ' ').trim();
  const text = joined.length >= 120 ? joined : cleaned.replace(/\s+/g, ' ').trim();

  if (text.length <= maxChars) return text;
  const sliced = text.slice(0, maxChars);
  const lastSpace = sliced.lastIndexOf(' ');
  return (lastSpace > maxChars * 0.7 ? sliced.slice(0, lastSpace) : sliced).trim() + '…';
}

function extractTitleFromHtml(html, fallbackTitle) {
  const match = html && html.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i);
  if (!match) return fallbackTitle;
  const raw = decodeEntities(match[1].replace(/<[^>]+>/g, '')).replace(/\s+/g, ' ').trim();
  return raw ? raw.slice(0, 120) : fallbackTitle;
}

async function fetchSourceDocument(candidate, { timeoutMs = 4500, maxChars = 1800, fetchImpl = fetch } = {}) {
  if (!isAllowedUrl(candidate.url)) {
    return null;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const res = await fetchImpl(candidate.url, {
      method: 'GET',
      redirect: 'follow',
      signal: controller.signal,
      headers: {
        'User-Agent': 'StaySharpTutor/1.1 (+https://staysharp.netlify.app; educational doc retrieval)',
        Accept: candidate.isWikiApi ? 'application/json' : 'text/html, text/plain;q=0.9'
      }
    });

    if (!res.ok) return null;

    if (res.url && !isAllowedUrl(res.url)) {
      // Refuse redirects outside our allowlist
      return null;
    }

    if (candidate.isWikiApi) {
      const data = await res.json();
      if (!data || data.type === 'disambiguation' || !data.extract) return null;
      const excerpt = String(data.extract).trim().slice(0, maxChars);
      if (excerpt.length < 40) return null;
      return {
        title: data.title ? `Wikipedia — ${data.title}` : candidate.title,
        url: data.content_urls?.desktop?.page || candidate.displayUrl || candidate.url,
        category: candidate.category,
        excerpt
      };
    }

    const contentType = (res.headers && res.headers.get('content-type')) || '';
    if (contentType && !contentType.includes('text/html') && !contentType.includes('text/plain')) {
      return null;
    }

    const html = await res.text();
    const excerpt = extractTextFromHtml(html, maxChars);
    if (excerpt.length < 80) return null;

    return {
      title: extractTitleFromHtml(html, candidate.title),
      url: candidate.url,
      category: candidate.category,
      excerpt
    };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Retrieve trusted documentation excerpts for a topic with strict host
 * allowlisting, per-source & total character caps, and transparent status notes.
 */
async function retrieveTrustedDocs(topic, options = {}) {
  const {
    maxSources = 4,
    maxCharsPerSource = 1800,
    maxTotalChars = 5000,
    timeoutMs = 4500,
    fetchImpl = fetch
  } = options;

  const candidates = selectTrustedSources(topic, maxSources);
  if (candidates.length === 0) {
    return {
      sources: [],
      contextText: '',
      retrievalNote: 'No matching trusted documentation pages were found in the registry. Lesson content relies on general model knowledge.'
    };
  }

  const settled = await Promise.allSettled(
    candidates.map((c) => fetchSourceDocument(c, { timeoutMs, maxChars: maxCharsPerSource, fetchImpl }))
  );

  const sources = [];
  const contextParts = [];
  let totalChars = 0;

  for (const result of settled) {
    if (result.status !== 'fulfilled' || !result.value) continue;
    const doc = result.value;
    if (totalChars >= maxTotalChars) break;

    const remaining = maxTotalChars - totalChars;
    const excerpt = doc.excerpt.length > remaining
      ? doc.excerpt.slice(0, remaining).trim() + '…'
      : doc.excerpt;

    if (excerpt.length < 40) continue;

    totalChars += excerpt.length;
    sources.push({
      title: doc.title,
      url: doc.url,
      category: doc.category
    });
    contextParts.push(`[Source: ${doc.title} | ${doc.category} | ${doc.url}]\n${excerpt}`);
  }

  if (sources.length === 0) {
    return {
      sources: [],
      contextText: '',
      retrievalNote: 'Trusted documentation pages could not be reached right now. Content was generated from model knowledge without live document excerpts.'
    };
  }

  return {
    sources,
    contextText: contextParts.join('\n\n'),
    retrievalNote: `Grounded using ${sources.length} retrieved trusted source${sources.length === 1 ? '' : 's'}.`
  };
}

module.exports = {
  isAllowedUrl,
  extractTextFromHtml,
  fetchSourceDocument,
  retrieveTrustedDocs
};
