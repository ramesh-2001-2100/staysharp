'use strict';

/**
 * Small, configurable registry of trusted documentation sources.
 * Priority order:
 *   1. Official Documentation
 *   2. Established Educational Resource (e.g., freeCodeCamp)
 *   3. MDN Web Docs (web technologies)
 *   4. Supporting Background (Wikipedia REST API)
 *
 * Only hosts listed in ALLOWED_HOSTS may be fetched by doc-retriever.js.
 */

const SOURCE_PRIORITY = {
  'Official Docs': 1,
  'Educational Resource': 2,
  'MDN Web Docs': 3,
  'Supporting Background': 4,
  'Developer Discussion': 5
};

const TRUSTED_REGISTRY = [
  {
    id: 'docker',
    keywords: ['docker', 'container', 'dockerfile', 'docker compose', 'image'],
    sources: [
      {
        title: 'Docker Docs — What is a container?',
        url: 'https://docs.docker.com/get-started/docker-concepts/the-basics/what-is-a-container/',
        category: 'Official Docs'
      },
      {
        title: 'Docker Docs — Dockerfile reference',
        url: 'https://docs.docker.com/reference/dockerfile/',
        category: 'Official Docs'
      },
      {
        title: 'freeCodeCamp — Docker Guide',
        url: 'https://www.freecodecamp.org/news/the-docker-handbook/',
        category: 'Educational Resource'
      }
    ],
    wikiTitle: 'Docker_(software)'
  },
  {
    id: 'kubernetes',
    keywords: ['kubernetes', 'k8s', 'pod', 'deployment', 'kubectl', 'cluster'],
    sources: [
      {
        title: 'Kubernetes Docs — Overview',
        url: 'https://kubernetes.io/docs/concepts/overview/',
        category: 'Official Docs'
      },
      {
        title: 'Kubernetes Docs — Pods',
        url: 'https://kubernetes.io/docs/concepts/workloads/pods/',
        category: 'Official Docs'
      },
      {
        title: 'Kubernetes Docs — Deployments',
        url: 'https://kubernetes.io/docs/concepts/workloads/controllers/deployment/',
        category: 'Official Docs'
      }
    ],
    wikiTitle: 'Kubernetes'
  },
  {
    id: 'rest-api',
    keywords: ['rest', 'rest api', 'api', 'http', 'endpoint', 'crud', 'json', 'fetch'],
    sources: [
      {
        title: 'MDN — An overview of HTTP',
        url: 'https://developer.mozilla.org/en-US/docs/Web/HTTP/Overview',
        category: 'MDN Web Docs'
      },
      {
        title: 'MDN — HTTP request methods',
        url: 'https://developer.mozilla.org/en-US/docs/Web/HTTP/Methods',
        category: 'MDN Web Docs'
      },
      {
        title: 'MDN — HTTP response status codes',
        url: 'https://developer.mozilla.org/en-US/docs/Web/HTTP/Status',
        category: 'MDN Web Docs'
      }
    ],
    wikiTitle: 'REST'
  },
  {
    id: 'git',
    keywords: ['git', 'branch', 'branching', 'merge', 'rebase', 'commit', 'github', 'pull request'],
    sources: [
      {
        title: 'Git Book — Branches in a Nutshell',
        url: 'https://git-scm.com/book/en/v2/Git-Branching-Branches-in-a-Nutshell',
        category: 'Official Docs'
      },
      {
        title: 'Git Book — Basic Branching and Merging',
        url: 'https://git-scm.com/book/en/v2/Git-Branching-Basic-Branching-and-Merging',
        category: 'Official Docs'
      }
    ],
    wikiTitle: 'Git'
  },
  {
    id: 'react',
    keywords: ['react', 'hook', 'hooks', 'usestate', 'useeffect', 'jsx', 'component'],
    sources: [
      {
        title: 'React Docs — Built-in React Hooks',
        url: 'https://react.dev/reference/react/hooks',
        category: 'Official Docs'
      },
      {
        title: 'React Docs — useState',
        url: 'https://react.dev/reference/react/useState',
        category: 'Official Docs'
      },
      {
        title: 'React Docs — Synchronizing with Effects',
        url: 'https://react.dev/learn/synchronizing-with-effects',
        category: 'Official Docs'
      }
    ],
    wikiTitle: 'React_(software)'
  },
  {
    id: 'sql-indexing',
    keywords: ['sql', 'index', 'indexing', 'postgres', 'postgresql', 'mysql', 'database', 'b-tree', 'btree', 'explain'],
    sources: [
      {
        title: 'PostgreSQL Docs — Indexes Introduction',
        url: 'https://www.postgresql.org/docs/current/indexes-intro.html',
        category: 'Official Docs'
      },
      {
        title: 'PostgreSQL Docs — Index Types',
        url: 'https://www.postgresql.org/docs/current/indexes-types.html',
        category: 'Official Docs'
      }
    ],
    wikiTitle: 'Database_index'
  },
  {
    id: 'load-balancing',
    keywords: ['load balancing', 'load balancer', 'nginx', 'reverse proxy', 'traffic', 'system design', 'scaling'],
    sources: [
      {
        title: 'NGINX Docs — HTTP Load Balancing',
        url: 'https://nginx.org/en/docs/http/load_balancing.html',
        category: 'Official Docs'
      },
      {
        title: 'MDN — Proxy servers and tunneling',
        url: 'https://developer.mozilla.org/en-US/docs/Web/HTTP/Proxy_servers_and_tunneling',
        category: 'MDN Web Docs'
      }
    ],
    wikiTitle: 'Load_balancing_(computing)'
  },
  {
    id: 'async-await',
    keywords: ['async', 'await', 'promise', 'promises', 'event loop', 'javascript', 'js'],
    sources: [
      {
        title: 'MDN — async function',
        url: 'https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Statements/async_function',
        category: 'MDN Web Docs'
      },
      {
        title: 'MDN — Using Promises',
        url: 'https://developer.mozilla.org/en-US/docs/Web/JavaScript/Guide/Using_promises',
        category: 'MDN Web Docs'
      },
      {
        title: 'MDN — The event loop',
        url: 'https://developer.mozilla.org/en-US/docs/Web/JavaScript/Event_loop',
        category: 'MDN Web Docs'
      }
    ],
    wikiTitle: 'Async/await'
  },
  {
    id: 'python',
    keywords: ['python', 'decorator', 'decorators', 'async python', 'pytest', 'pip', 'fastapi'],
    sources: [
      {
        title: 'Python Docs — Tutorial Introduction',
        url: 'https://docs.python.org/3/tutorial/introduction.html',
        category: 'Official Docs'
      },
      {
        title: 'Python Docs — Defining Functions',
        url: 'https://docs.python.org/3/tutorial/controlflow.html',
        category: 'Official Docs'
      }
    ],
    wikiTitle: 'Python_(programming_language)'
  },
  {
    id: 'typescript',
    keywords: ['typescript', 'ts', 'types', 'generics', 'interface'],
    sources: [
      {
        title: 'TypeScript Handbook — The Basics',
        url: 'https://www.typescriptlang.org/docs/handbook/2/basic-types.html',
        category: 'Official Docs'
      },
      {
        title: 'TypeScript Handbook — Narrowing',
        url: 'https://www.typescriptlang.org/docs/handbook/2/narrowing.html',
        category: 'Official Docs'
      }
    ],
    wikiTitle: 'TypeScript'
  },
  {
    id: 'nodejs',
    keywords: ['node', 'nodejs', 'node.js', 'express', 'npm'],
    sources: [
      {
        title: 'Node.js Docs — Introduction',
        url: 'https://nodejs.org/en/learn/getting-started/introduction-to-nodejs',
        category: 'Official Docs'
      }
    ],
    wikiTitle: 'Node.js'
  },
  {
    id: 'css-html',
    keywords: ['css', 'flexbox', 'grid', 'html', 'responsive', 'accessibility'],
    sources: [
      {
        title: 'MDN — CSS layout',
        url: 'https://developer.mozilla.org/en-US/docs/Learn/CSS/CSS_layout',
        category: 'MDN Web Docs'
      },
      {
        title: 'MDN — Flexbox',
        url: 'https://developer.mozilla.org/en-US/docs/Learn/CSS/CSS_layout/Flexbox',
        category: 'MDN Web Docs'
      }
    ],
    wikiTitle: 'CSS'
  }
];

const ALLOWED_HOSTS = new Set([
  'docs.docker.com',
  'kubernetes.io',
  'developer.mozilla.org',
  'git-scm.com',
  'react.dev',
  'www.postgresql.org',
  'nginx.org',
  'docs.python.org',
  'www.typescriptlang.org',
  'nodejs.org',
  'www.freecodecamp.org',
  'en.wikipedia.org'
]);

function normalizeQuery(topic) {
  return String(topic || '')
    .toLowerCase()
    .replace(/^(teach me|explain|how does|how do|learn|what is|what are|intro to|introduction to|guide to)\s+/i, '')
    .replace(/[?!.]+$/g, '')
    .trim();
}

function buildWikiSummaryCandidate(title) {
  const encoded = encodeURIComponent(title.replace(/\s+/g, '_'));
  return {
    title: `Wikipedia — ${title.replace(/_/g, ' ')}`,
    url: `https://en.wikipedia.org/api/rest_v1/page/summary/${encoded}`,
    displayUrl: `https://en.wikipedia.org/wiki/${encoded}`,
    category: 'Supporting Background',
    isWikiApi: true
  };
}

/**
 * Select up to `maxSources` trusted documentation URLs matching a topic.
 * Always prioritizes Official Docs > Educational Resource > MDN > Wikipedia.
 */
function selectTrustedSources(topic, maxSources = 4) {
  const cleaned = normalizeQuery(topic);
  if (!cleaned) return [];

  const candidates = [];
  const seenUrls = new Set();

  for (const entry of TRUSTED_REGISTRY) {
    let score = 0;
    for (const kw of entry.keywords) {
      if (cleaned === kw) {
        score += 5;
      } else if (cleaned.includes(kw)) {
        score += 2;
      } else if (kw.includes(cleaned) && cleaned.length >= 3) {
        score += 1;
      }
    }

    if (score > 0) {
      for (const src of entry.sources) {
        if (!seenUrls.has(src.url)) {
          seenUrls.add(src.url);
          candidates.push({ ...src, score });
        }
      }
      if (entry.wikiTitle) {
        const wiki = buildWikiSummaryCandidate(entry.wikiTitle);
        if (!seenUrls.has(wiki.url)) {
          seenUrls.add(wiki.url);
          candidates.push({ ...wiki, score: score - 0.5 });
        }
      }
    }
  }

  // Fallback for unlisted topics: try Wikipedia summary API for the cleaned topic phrase
  if (candidates.length === 0) {
    const wikiPhrase = cleaned
      .split(/\s+/)
      .slice(0, 4)
      .map((w) => (w ? w[0].toUpperCase() + w.slice(1) : w))
      .join('_');
    if (wikiPhrase.length >= 2) {
      candidates.push({ ...buildWikiSummaryCandidate(wikiPhrase), score: 0.5 });
    }
  }

  candidates.sort((a, b) => {
    const pa = SOURCE_PRIORITY[a.category] || 99;
    const pb = SOURCE_PRIORITY[b.category] || 99;
    if (b.score !== a.score) return b.score - a.score;
    return pa - pb;
  });

  return candidates.slice(0, maxSources).map(({ score, ...rest }) => rest);
}

module.exports = {
  TRUSTED_REGISTRY,
  ALLOWED_HOSTS,
  SOURCE_PRIORITY,
  normalizeQuery,
  selectTrustedSources
};
