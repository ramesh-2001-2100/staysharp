# StaySharp v1.1 — Personalized AI Tech Tutor

StaySharp (LearnPath) is a mobile-first tech learning app that turns any tech topic into a structured mini-course written in simple words, with everyday analogies, interactive SVG diagrams, hands-on code examples, quick quizzes, and a context-aware follow-up tutor.

## What's New in v1.1 (Stage 1)
- **Real AI course generation** via a lightweight Netlify Function (`/.netlify/functions/generate-course`).
- **Trusted documentation retrieval** (no vector database or embeddings): pulls compact excerpts from a curated allowlist of Official Docs, freeCodeCamp, MDN Web Docs, and Wikipedia REST summaries.
- **Modular LLM provider adapter**: defaults to **Google Gemini (`gemini-2.5-flash`)** for low cost and native JSON mode, easily switchable to OpenAI (`gpt-4o-mini`) or Anthropic (`claude-3-5-haiku-latest`).
- **Strict JSON validation**: malformed or incomplete LLM responses are caught safely and never crash the UI.
- **Context-aware follow-up tutor** (`/.netlify/functions/follow-up`): answers questions about the current lesson, gives fresh analogies, and provides hints before spoiling quiz answers.
- **Source transparency**: displays a **Learning Sources** section with clickable original URLs and categories (and an honest notice when no live docs were retrieved).
- **Resilient mobile UX**: clear generation progress, understandable error messages, one-tap **Retry with AI**, and a clearly labeled **Use Offline Course** fallback using the built-in templates.

## Project Structure
```text
staysharp/
├── index.html                        # Self-contained mobile-first frontend (pure inline CSS + JS)
├── netlify.toml                      # Netlify build, Functions, Node 22 & security headers
├── package.json                      # Zero runtime dependencies; Node test & syntax scripts
├── .env.example                      # Server-side environment variable template
├── netlify/functions/
│   ├── generate-course.js            # POST /.netlify/functions/generate-course
│   ├── follow-up.js                  # POST /.netlify/functions/follow-up
│   └── lib/
│       ├── config.js                 # Server-side env var loader
│       ├── llm-adapter.js            # Gemini / OpenAI / Anthropic provider adapter
│       ├── trusted-sources.js        # Curated doc registry + host allowlist
│       ├── doc-retriever.js          # Safe HTML/JSON fetcher & boilerplate stripper
│       └── course-validator.js       # Strict JSON parsing & course schema validator
└── tests/
    └── backend.test.mjs              # Unit & integration tests (node:test)
```

## Bring Your Own Key (BYOK) & Offline Default

By default, StaySharp runs in **free Offline Mode** with **zero cost to the site owner**:
- If a learner does **not** enter an API key, StaySharp generates structured offline lessons and quick follow-up hints locally without calling any LLM API.
- Learners can tap **AI Settings** (top right) at runtime to enter their own **Provider** (`gemini`, `openai`, or `anthropic`), **API Key**, and optional **Model** override.
- Learners choose whether to keep their key for **This session** (`sessionStorage`, default) or **Remember device** (`localStorage`), and can tap **Clear Key** anytime to wipe it from both stores immediately.
- User keys are sent over HTTPS in `X-LLM-API-Key` / `X-LLM-Provider` / `X-LLM-Model` headers to the Netlify Function strictly for that request and are **never stored or logged on the server**.

## Optional Server Environment Variables

Setting `LLM_API_KEY` on Netlify is **optional**. Leave it **empty** if you want every learner to use either free Offline Mode or their own key (so you incur zero API charges).

| Variable | Required | Default | Description |
| --- | --- | --- | --- |
| `LLM_API_KEY` | No (optional fallback) | — | Optional server-side fallback API key (or `GEMINI_API_KEY` / `OPENAI_API_KEY` / `ANTHROPIC_API_KEY`). User-supplied `X-LLM-API-Key` headers always take precedence. |
| `LLM_PROVIDER` | No | `gemini` | One of `gemini`, `openai`, or `anthropic`. |
| `LLM_MODEL` | No | `gemini-2.5-flash` | Overrides the default model for the selected provider. |
| `LLM_TIMEOUT_MS` | No | `25000` | Timeout in ms for LLM API calls. |
| `DOC_FETCH_TIMEOUT_MS` | No | `4500` | Timeout in ms for each trusted documentation fetch. |
| `MAX_SOURCE_CHARS` | No | `5000` | Maximum total retrieved documentation characters sent to the LLM. |
| `MAX_SOURCES` | No | `4` | Maximum number of trusted documentation pages fetched per course. |

## Configure & Deploy on Netlify

> Note: **Netlify Drop** only deploys static files and does **not** deploy `netlify/functions/`. To run the AI backend, connect this folder as a Git repository or deploy via Netlify CLI.

1. Push this repository to GitHub (making sure `.env` is ignored).
2. In **Netlify Dashboard**:
   - Open your StaySharp site → **Site configuration → Build & deploy → Link repository** (or create a new site from Git).
   - Confirm build settings match `netlify.toml` (`publish = "."`, `functions = "netlify/functions"`).
3. Add your API key:
   - Go to **Site configuration → Environment variables → Add a variable**.
   - Key: `LLM_API_KEY` (value: your Google AI Studio Gemini key, or OpenAI/Anthropic key if you also set `LLM_PROVIDER`).
   - Scope: Functions (or All scopes).
4. Trigger a deploy (**Deploys → Trigger deploy → Deploy site**).

## Local Testing

```bash
# Run syntax checks and automated unit/integration tests (no API key needed)
npm run check
npm test
```

To test end-to-end with Netlify Functions locally:

```bash
cp .env.example .env
# Add your LLM_API_KEY inside .env
npx netlify-cli dev
```

Open `http://localhost:8888`.

## Known Limitations (Stage 1)
- **No persistence/accounts yet**: courses live in browser memory (export/import is planned for v2, Google Drive sync for v3).
- **Curated registry**: topics not yet in `trusted-sources.js` fall back to Wikipedia REST summaries when reachable; if unreachable, StaySharp explicitly tells the learner instead of inventing citations.
- **No rate limiting per user**: add Netlify Edge/rate-limit rules or authentication before opening to heavy public traffic.
