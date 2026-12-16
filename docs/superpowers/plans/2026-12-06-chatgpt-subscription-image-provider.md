# ChatGPT 订阅生图提供方 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add `chatgpt-sub` (ChatGPT 订阅) as the 6th image generation provider in `dsh-xiaoyue-write-flow` using OAuth PKCE subscription login without an OpenAI API Key, across DSH and CLI.

**Architecture:** Isolate OAuth credentials in `<dataDir>/chatgpt-sub-auth.json` (mode `0600`, atomic write, file lock) via a dedicated zero-dependency module `src/chatgpt-sub.js`, integrate image generation into `src/cover.js` (`generateCoverImage`), unify provider auth readiness via `hasImageProviderAuth` + `readPublicSettings` across backend and CLI entry points, and render a subscription login/status/test panel inside `client/settings-dialog.jsx`.

**Tech Stack:** Node.js >=20 ESM (`node:crypto`, `node:http`, `node:fs/promises`, `node:test`), React 18 JSX (`esbuild` bundle for DSH `dist/client.js`), zero new runtime npm dependencies.

**Spec:** `docs/superpowers/specs/2026-12-06-chatgpt-subscription-image-provider-design.md`

## Global Constraints

- Node.js >=20, zero new third-party runtime dependencies in `package.json`.
- OAuth credentials live exclusively in `<dataDir>/chatgpt-sub-auth.json` (permission `0600`); login, logout, and token refresh MUST NOT modify `settings.json` or any API Key / default provider.
- Do NOT read or share OAuth files from other apps or Codex CLI (prevents refresh-token rotation conflicts).
- Never return `accessToken`, `refreshToken`, or `accountId` in HTTP responses, `publicSettings`, or error messages; redact all secrets in error formatting.
- Fixed Codex OAuth constants: client id `app_EMoamEEZ73f0CkXaXp7hrann`, redirect URI `http://localhost:1455/auth/callback`, authorize URL `https://auth.openai.com/oauth/authorize`, token URL `https://auth.openai.com/oauth/token`, generations URL `https://chatgpt.com/backend-api/codex/images/generations`, edits URL `https://chatgpt.com/backend-api/codex/images/edits`, fixed model `gpt-image-2.6-flare`.
- No new CLI login/logout subcommand (`dsh-xiaoyue-write-flow settings get` displays subscription login state; `dsh-xiaoyue-write-flow cover` reuses workspace login state).

## Review Focus

1. **Repeated login clicks before callback finishes** — clicking "登录 ChatGPT 账号" twice in the same process must close the previous loopback server cleanly instead of failing with `EADDRINUSE`, while an external process occupying port 1455 must return a clear Chinese error without hanging (pinned in Task 2).
2. **Concurrent image generation token rotation** — generating multiple images concurrently (e.g., `count: 4` covers) when the access token is expired must single-flight one refresh under file lock so rotated refresh tokens are never invalidated by parallel refreshes (pinned in Task 2).
3. **Corrupt or missing `chatgpt-sub-auth.json`** — a truncated or invalid JSON auth file must degrade safely to `{ loggedIn: false, email: '' }` without crashing `GET settings` or plugin startup (pinned in Task 2).
4. **Secret redaction on Codex HTTP errors & 401 expiry** — upstream error bodies containing tokens, account IDs, or emails must be redacted before surfacing to users, and HTTP 401 must prompt re-login cleanly (pinned in Task 3).
5. **Subscription provider dirty-tracking & patch isolation** — toggling/saving settings with `chatgpt-sub` (where `keyField` is `null` and model is fixed) must never emit `undefined` keys into the settings patch, and switching to `chatgpt-sub` must still mark the `cover` tab dirty while readiness reflects `chatgptSubLoggedIn` (pinned in Task 5).

---

## File Structure

- **Create:** `src/chatgpt-sub.js` — OAuth PKCE, JWT payload extraction (`email`, `chatgpt_account_id`), `<root>/chatgpt-sub-auth.json` locked atomic storage, dual-stack loopback callback server (port 1455, loopback-only guard, replace-on-retry, dispose), single-flight token refresh, and connection test.
- **Modify:** `src/cover-options.js` — Register `chatgpt-sub` provider, `gpt-image-2.6-flare` model, `COVER_PROVIDER_META['chatgpt-sub']`, `INLINE_IMAGE_SIZES['chatgpt-sub']`, and `providerFormats`.
- **Modify:** `src/settings.js` — Add `chatgptSubModel` normalization, extend `publicSettings(settings, chatgptSub)`, add `readPublicSettings(root, settings)` and `hasImageProviderAuth(root, settings, provider, env)`.
- **Modify:** `src/cover.js` — Add `generateChatGPTSubCover` and wire `'chatgpt-sub'` into `generateCoverImage`.
- **Modify:** `src/host.js` — Add `GET chatgpt-sub/status`, `POST chatgpt-sub/{login,logout,test}`, switch settings responses to `readPublicSettings`, switch image auth gates to `hasImageProviderAuth`, pass `storeRoot` to `generateCoverImage`, dispose loopback on `handler.dispose()`.
- **Modify:** `src/inline-assets.js`, `src/custom-cover-styles.js`, `src/custom-inline-style-preview.js`, `src/cli.js` — Use `hasImageProviderAuth`, pass `storeRoot` into `generateCoverImage`, display subscription login state in `cli.js` summary.
- **Modify:** `client/settings-dialog-model.js` — Support `keyField: null` and `fixedModel: true` in `computeDirtyPages` and `buildSettingsPatch`.
- **Modify:** `client/state.js` — Add `getChatGPTSubStatus`, `beginChatGPTSubLogin`, `logoutChatGPTSub`, `testChatGPTSub`.
- **Modify:** `client/settings-dialog.jsx` & `client/styles.css` — Render ChatGPT Subscription provider card, login/logout controls, 2s polling + focus refresh, fixed model readout, TUN proxy notice, and connection test receipt.
- **Test:** `test/chatgpt-sub.test.js`, `test/chatgpt-sub-routes.test.js`, `test/settings-dialog.test.js`, `test/cover.test.js`.

---

### Task 1: Provider Metadata & Settings Auth Helpers

**Files:**
- Modify: `src/cover-options.js:4-133`
- Modify: `src/settings.js:1-35,128-148,248-288,390-435`
- Test: `test/cover.test.js`

**Interfaces:**
- Produces in `src/cover-options.js`:
  - `CHATGPT_SUB_MODEL = 'gpt-image-2.6-flare'`
  - `COVER_PROVIDERS` includes `{ id: 'chatgpt-sub', name: 'ChatGPT 订阅' }`
  - `COVER_MODELS` includes `{ id: 'gpt-image-2.6-flare', name: 'GPT Image 2.6 Flare', provider: 'chatgpt-sub' }`
  - `COVER_PROVIDER_META['chatgpt-sub']`: `{ id: 'chatgpt-sub', name: 'ChatGPT 订阅', subtitle: 'GPT Image · 订阅登录', authMode: 'subscription', fixedModel: true, modelField: 'chatgptSubModel', keyField: null, keySetField: 'chatgptSubLoggedIn', emailField: 'chatgptSubEmail', description: '通过已登录的 ChatGPT 订阅账号生图，无需 API Key。', link: '', linkLabel: '', keyPlaceholder: '', missingKeyError: '请先在设置中登录 ChatGPT 订阅账号。', hint: '' }`
  - `INLINE_IMAGE_SIZES['chatgpt-sub'] = '2048x1152'`
- Produces in `src/settings.js`:
  - `publicSettings(settings, chatgptSub = null)` returning `chatgptSubModel`, `chatgptSubLoggedIn`, `chatgptSubEmail`
  - `readPublicSettings(root, settings = null)` -> `Promise<object>` (reads `readChatGPTSubStatus(root)` dynamically or via helper)
  - `hasImageProviderAuth(root, settings, provider = settings?.coverProvider, env = null)` -> `Promise<boolean>`

- [ ] **Step 1: Write failing tests for `chatgpt-sub` metadata and settings normalization**

Add tests in `test/cover.test.js` asserting:
- `COVER_PROVIDERS.map(p => p.id)` includes `'chatgpt-sub'`.
- `providerMeta('chatgpt-sub')` has `authMode: 'subscription'`, `fixedModel: true`, `keyField: null`, `keySetField: 'chatgptSubLoggedIn'`, `modelField: 'chatgptSubModel'`, `missingKeyError: '请先在设置中登录 ChatGPT 订阅账号。'`.
- `modelsFor('chatgpt-sub')` returns exactly `[{ id: 'gpt-image-2.6-flare', name: 'GPT Image 2.6 Flare', provider: 'chatgpt-sub' }]`.
- `providerFormats('chatgpt-sub')` returns `['png', 'jpeg']` and `INLINE_IMAGE_SIZES['chatgpt-sub'] === '2048x1152'`.
- `updateSettings(root, { coverProvider: 'chatgpt-sub' })` persists `coverProvider: 'chatgpt-sub'` and `chatgptSubModel: 'gpt-image-2.6-flare'` without writing any key fields for `chatgpt-sub` into `settings.json`, and `publicSettings(next, { loggedIn: true, email: 'user@example.com' })` exposes `chatgptSubLoggedIn: true` and `chatgptSubEmail: 'user@example.com'`.

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test test/cover.test.js`
Expected: FAIL because `chatgpt-sub` is not in `COVER_PROVIDERS` / `COVER_PROVIDER_META`.

- [ ] **Step 3: Implement metadata in `src/cover-options.js` and settings integration in `src/settings.js`**

- In `src/cover-options.js`: add `CHATGPT_SUB_MODEL`, provider entry, model entry, `COVER_PROVIDER_META['chatgpt-sub']`, and `INLINE_IMAGE_SIZES['chatgpt-sub']`.
- In `src/settings.js`:
  - Keep `SETTING_GROUPS` free of `chatgpt-sub` secrets (only `coverProvider` stores `'chatgpt-sub'`; `chatgptSubModel` is always normalized to `CHATGPT_SUB_MODEL`).
  - Update `publicSettings(settings, chatgptSub = null)` to include `chatgptSubModel: CHATGPT_SUB_MODEL`, `chatgptSubLoggedIn: Boolean(chatgptSub?.loggedIn)`, `chatgptSubEmail: typeof chatgptSub?.email === 'string' ? chatgptSub.email : ''`.
  - Note: `readPublicSettings` and `hasImageProviderAuth` will import `readChatGPTSubStatus` from `./chatgpt-sub.js` once Task 2 creates it; in Task 1 keep `settings.js` self-contained or add those two exports in Task 2/4 once `src/chatgpt-sub.js` exists. (Let's add `hasImageProviderAuth` and `readPublicSettings` in Task 2 right after creating `src/chatgpt-sub.js` so Task 1 stays green on its own!)

- [ ] **Step 4: Run tests to verify they pass**

Run: `node --test test/cover.test.js`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/cover-options.js src/settings.js test/cover.test.js
git commit -m "feat(cover): add chatgpt-sub provider metadata and settings schema"
```

---

### Task 2: ChatGPT Subscription OAuth, Storage, Loopback & Refresh (`src/chatgpt-sub.js`)

**Files:**
- Create: `src/chatgpt-sub.js`
- Modify: `src/settings.js` (add `readPublicSettings` and `hasImageProviderAuth` using `readChatGPTSubStatus`)
- Test: `test/chatgpt-sub.test.js`

**Interfaces:**
- Consumes: `writeJsonAtomic` from `./fs-json.js`, `withFileLock` from `./store.js`, `COVER_PROVIDER_META`, `CHATGPT_SUB_MODEL` from `./cover-options.js`.
- Produces in `src/chatgpt-sub.js`:
  - Constants: `CODEX_AUTH`, `CODEX_TOKEN`, `CODEX_IMAGE_URL`, `CODEX_IMAGE_EDIT_URL`, `CODEX_IMAGE_MODEL`, `CODEX_CLIENT_ID`, `CODEX_REDIRECT_URI`, `CHATGPT_SUB_AUTH_FILE = 'chatgpt-sub-auth.json'`
  - `createPkce()` -> `{ verifier, challenge, state }`
  - `buildCodexAuthorizeUrl(pkce, { redirectUri, clientId } = {})` -> `string`
  - `decodeJwtPayload(token)` -> `object | null`
  - `extractChatGPTAccountId(token)` -> `string`
  - `extractEmailFromToken(token)` -> `string`
  - `readChatGPTSubBlob(root)` -> `Promise<SubscriptionBlob | null>` (corrupt/missing returns `null`)
  - `readChatGPTSubStatus(root)` -> `Promise<{ loggedIn: boolean, email: string }>`
  - `saveChatGPTSubBlob(root, blob)` -> `Promise<SubscriptionBlob>` (locked + atomic write with mode `0o600`)
  - `logoutChatGPTSub(root)` -> `Promise<void>` (locked removal of `chatgpt-sub-auth.json`, does not touch `settings.json`)
  - `beginChatGPTSubLogin(root, { fetchImpl = fetch, redirectUri = CODEX_REDIRECT_URI, timeoutMs = 10 * 60 * 1000 } = {})` -> `Promise<{ url: string, port: number, done: Promise<void> }>`
  - `disposeChatGPTSubLogin()` -> `Promise<void>`
  - `ensureFreshChatGPTSubAuth(root, { forceRefresh = false, fetchImpl = fetch, now = () => Date.now() } = {})` -> `Promise<SubscriptionBlob>`
  - `testChatGPTSubConnection(root)` -> `Promise<{ ok: true, email: string }>` (local-only status check; no extra refresh request)
  - `codexIdentityHeaders(blob)` -> `Record<string, string>`
  - `redactChatGPTSubSecrets(text, blob)` -> `string`
- Produces in `src/settings.js`:
  - `readPublicSettings(root, settings = null)` -> `Promise<object>`
  - `hasImageProviderAuth(root, settings, provider = settings?.coverProvider, env = null)` -> `Promise<boolean>`

- [ ] **Step 1: Write failing unit tests in `test/chatgpt-sub.test.js`**

Write tests covering:
1. `createPkce` + `buildCodexAuthorizeUrl` produces exact Codex OAuth URL params (`response_type=code`, `client_id=app_EMoamEEZ73f0CkXaXp7hrann`, `code_challenge_method=S256`, `id_token_add_organizations=true`, `codex_cli_simplified_flow=true`, `originator=codex_cli_rs`).
2. JWT extraction reads `email` / `preferred_username` and `chatgpt_account_id` (top-level, nested `https://api.openai.com/auth`, and `organizations[0].id`).
3. Full loopback login flow on an ephemeral `http://127.0.0.1:0/auth/callback` (using `port: 0` in tests so parallel tests never conflict with port 1455): exchanges code with PKCE verifier, writes `chatgpt-sub-auth.json` with mode `0600`, does NOT create/modify `settings.json`, updates `readChatGPTSubStatus(root)` to `{ loggedIn: true, email }`, and rejects mismatched `state`.
4. **Review Focus #1**: Calling `beginChatGPTSubLogin` twice on the same port replaces the previous loopback server cleanly so the second login succeeds without `EADDRINUSE`; when an external server occupies the target port, `beginChatGPTSubLogin` rejects with a Chinese error mentioning the port is occupied.
5. **Review Focus #2**: Concurrent calls to `ensureFreshChatGPTSubAuth(root)` when token is expired issue only ONE `POST /oauth/token` refresh request, persist the rotated `refreshToken` (and preserve old `refreshToken`/`accountId` if omitted), and return the fresh blob to all callers.
6. **Review Focus #3**: Corrupt/truncated `chatgpt-sub-auth.json` returns `null` from `readChatGPTSubBlob` and `{ loggedIn: false, email: '' }` from `readChatGPTSubStatus` without throwing.
7. `testChatGPTSubConnection`: throws HTTP 400 error when logged out; when logged in, returns `{ ok: true, email }` without making any network requests.
8. `logoutChatGPTSub` deletes `chatgpt-sub-auth.json`, leaves `settings.json` untouched, and flips `hasImageProviderAuth(root, { coverProvider: 'chatgpt-sub' })` from `true` to `false`.

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test test/chatgpt-sub.test.js`
Expected: FAIL with module not found (`src/chatgpt-sub.js`).

- [ ] **Step 3: Implement `src/chatgpt-sub.js` and wire `readPublicSettings` / `hasImageProviderAuth` in `src/settings.js`**

Key implementation details:
- Loopback server: bind dual-stack (`server.listen(port)` where `port === 0` supports ephemeral test ports and `1455` is the default from `CODEX_REDIRECT_URI`), await `'listening'` before returning `{ url, port: server.address().port, done }`; guard `remoteAddress` against `new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1'])`; track active server in module-level `activeLoopback` and close it before binding a new one; on `EADDRINUSE` throw `Object.assign(new Error(\`端口 ${port} 已被其他登录流程占用，请关闭正在进行的授权窗口或稍后重试。\`), { status: 409, code: 'OAUTH_PORT_BUSY' })`.
- Refresh single-flight: maintain `refreshLocks = new Map()` keyed by resolved `root`; inside the lock, acquire `withFileLock(join(root, 'chatgpt-sub-auth.json.lock'), ...)`, re-read disk blob, skip network refresh if `!forceRefresh && blob.expiresAt - 60_000 > now()`, otherwise call `CODEX_TOKEN` with `grant_type=refresh_token`, merge old `refreshToken`/`accountId`/`email`/`label` when missing, and `writeJsonAtomic` (which uses mode `0o600`).
- Callback HTML: return bilingual Chinese/English success and failure HTML pages (failure page includes a TUN proxy hint), escaping `email` against XSS.
- In `src/settings.js`: export `readPublicSettings(root, settings = null)` and `hasImageProviderAuth(root, settings, provider = settings?.coverProvider, env = null)` (for `authMode === 'subscription'` check `(await readChatGPTSubStatus(root)).loggedIn`; for API-key providers check `Boolean(String((env && meta.envKey ? env[meta.envKey] : undefined) ?? settings?.[meta.keyField] ?? '').trim())`).

- [ ] **Step 4: Run tests to verify they pass**

Run: `node --test test/chatgpt-sub.test.js test/cover.test.js`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/chatgpt-sub.js src/settings.js test/chatgpt-sub.test.js
git commit -m "feat(auth): add ChatGPT subscription OAuth PKCE, loopback and token store"
```

---

### Task 3: ChatGPT Subscription Image Generation Adapter (`src/cover.js`)

**Files:**
- Modify: `src/cover.js:1-15,490-505`
- Test: `test/chatgpt-sub.test.js`

**Interfaces:**
- Consumes from `src/chatgpt-sub.js`: `CODEX_IMAGE_URL`, `CODEX_IMAGE_EDIT_URL`, `CODEX_IMAGE_MODEL`, `codexIdentityHeaders`, `ensureFreshChatGPTSubAuth`, `redactChatGPTSubSecrets`.
- Consumes from `src/cover.js`: `loadReferenceImage`, `MAX_IMAGE`, `MAX_B64_CHARS`, `normalizeImageFormat` (from `../dist/image-crop.mjs`).
- Produces in `src/cover.js`:
  - `generateChatGPTSubCover(prompt, { storeRoot, session = null, model = CODEX_IMAGE_MODEL, format = 'png', referenceImage = null, size = null, aspectRatio = null, subject = '封面' }, fetchImpl = fetch)` -> `Promise<Buffer>`
  - `generateCoverImage('chatgpt-sub', prompt, options, fetchImpl)` dispatches to `generateChatGPTSubCover`.

- [ ] **Step 1: Write failing tests in `test/chatgpt-sub.test.js`**

Add tests covering:
1. Text-to-image cover generation: calls `CODEX_IMAGE_URL` with `authorization: Bearer ...`, `chatgpt-account-id`, `originator: codex_cli_rs`, `model: 'gpt-image-2.6-flare'`, `size: '1536x1024'`, appends `47:20` landscape aspect-ratio guidance to `prompt`, and converts returned PNG `b64_json` to requested `'png'` or `'jpeg'` via `normalizeImageFormat`.
2. Inline diagram generation (`size: '2048x1152'`, `subject: '插图'`): sends `size: '1536x1024'` and appends `16:9` aspect-ratio guidance to `prompt`.
3. Image-to-image with reference image (both `data:image/png;base64,...` and `https://...` fetched reference): calls `CODEX_IMAGE_EDIT_URL` with JSON body containing `images: [{ image_url: 'data:image/png;base64,...' }]`.
4. **Review Focus #4**: Upstream HTTP 401 returns Chinese re-login error (`ChatGPT 订阅授权已失效，请在「设置 → 生图模型」重新登录 ChatGPT 账号。`); upstream HTTP 500 body echoing `accessToken`, `refreshToken`, `accountId`, and `email` has all of them redacted (`[已隐藏]`) in the thrown `Error.message`; HTTP 429 and content moderation errors map to clear Chinese messages.

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test test/chatgpt-sub.test.js`
Expected: FAIL because `generateChatGPTSubCover` is not exported / `generateCoverImage('chatgpt-sub', ...)` rejects provider.

- [ ] **Step 3: Implement `generateChatGPTSubCover` in `src/cover.js`**

Key details:
- Resolve `auth = session ?? await ensureFreshChatGPTSubAuth(storeRoot, { fetchImpl })`.
- Aspect ratio helper `chatgptSubPromptWithAspect(prompt, { size, aspectRatio })`:
  - If `aspectRatio` (e.g. `'16:9'`) is passed, use it; else if `size` matches `^(\d+)x(\d+)$`, reduce to GCD ratio (e.g. `2048x1152` -> `16:9`); else default to `'47:20'` (WeChat cover ratio).
  - Append `\n\n输出图片的画布宽高比必须为${ratio}，${orientation}构图，完整画面铺满${orientation}画布。`.
- Always send `size: OPENAI_LEGACY_LANDSCAPE_SIZE` (`'1536x1024'`) to Codex so the backend never rejects custom dimensions, while `model: CODEX_IMAGE_MODEL`.
- Timeout 180_000 ms (`AbortSignal.timeout(180_000)`), `redirect: 'error'`.
- Validate `b64_json` size against `MAX_B64_CHARS` / `MAX_IMAGE`, decode and pass through `normalizeImageFormat(raw, format)`.
- Register `if (provider === 'chatgpt-sub') return generateChatGPTSubCover(prompt, options, fetchImpl)` in `generateCoverImage`.

- [ ] **Step 4: Run tests to verify they pass**

Run: `node --test test/chatgpt-sub.test.js test/cover.test.js`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/cover.js test/chatgpt-sub.test.js
git commit -m "feat(cover): implement ChatGPT subscription image generation adapter"
```

---

### Task 4: Host Routes, Full Backend Generation Paths & CLI

**Files:**
- Modify: `src/host.js:2,83,664,804-832,1164,1486-1492,1692-1720,1762-1767,1852-1857,2364-2395,3050`
- Modify: `src/inline-assets.js:47-60`
- Modify: `src/custom-cover-styles.js:1034-1086`
- Modify: `src/custom-inline-style-preview.js:149-179`
- Modify: `src/cli.js:777-790,905-933,1025-1027`
- Test: `test/chatgpt-sub-routes.test.js`

**Interfaces:**
- Consumes from `src/chatgpt-sub.js`: `beginChatGPTSubLogin`, `disposeChatGPTSubLogin`, `logoutChatGPTSub`, `readChatGPTSubStatus`, `testChatGPTSubConnection`.
- Consumes from `src/settings.js`: `hasImageProviderAuth`, `readPublicSettings`.
- Produces HTTP routes on `/dsh-xiaoyue-write-flow/*`:
  - `GET chatgpt-sub/status` -> `{ loggedIn: boolean, email: string }`
  - `POST chatgpt-sub/login` -> `{ ok: true, url: string }` (or `{ error }` with 409/502)
  - `POST chatgpt-sub/logout` -> `{ ok: true, loggedIn: false, email: '' }`
  - `POST chatgpt-sub/test` -> `{ ok: true, email: string }` (or `{ error }`)
  - `GET settings` & `POST settings` return `{ ...(await readPublicSettings(store.root, settings)), version: VERSION }`.

- [ ] **Step 1: Write failing integration tests in `test/chatgpt-sub-routes.test.js`**

Write tests using `createHandler` (matching existing route test style in `test/inline-diagram-routes.test.js`) covering:
1. `GET /dsh-xiaoyue-write-flow/settings` and `GET /dsh-xiaoyue-write-flow/chatgpt-sub/status` report `{ loggedIn: false, email: '' }` initially and `{ loggedIn: true, email: 'user@example.com' }` once `chatgpt-sub-auth.json` is saved, never returning `accessToken`, `refreshToken`, or `accountId`.
2. `POST /dsh-xiaoyue-write-flow/chatgpt-sub/test` returns HTTP 400 when logged out, and returns `{ ok: true, email }` locally without network calls when logged in.
3. `POST /dsh-xiaoyue-write-flow/chatgpt-sub/logout` clears auth without modifying `settings.json` (`coverProvider` and API keys preserved).
4. With `coverProvider: 'chatgpt-sub'`:
   - Logged out: `POST /dsh-xiaoyue-write-flow/cover/generate`, `POST /dsh-xiaoyue-write-flow/inline-diagrams/generate`, `POST /dsh-xiaoyue-write-flow/cover-styles/test-generate`, and `POST /dsh-xiaoyue-write-flow/inline-styles/test-generate` all return HTTP 400 with `请先在设置中登录 ChatGPT 订阅账号。`.
   - Logged in: `POST /dsh-xiaoyue-write-flow/cover/generate` succeeds end-to-end with mocked Codex image response and saves a cropped cover file.
5. `cli` `settings get` summary includes `ChatGPT 订阅` status (`已登录` / `未登录`) and does not add a login subcommand.

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test test/chatgpt-sub-routes.test.js`
Expected: FAIL with 404 on new routes / 400 missing key errors.

- [ ] **Step 3: Wire routes, `hasImageProviderAuth`, and `storeRoot` across backend files**

- `src/host.js`:
  - `GET settings` & `POST settings` use `readPublicSettings(store.root, ...)`.
  - Add `GET chatgpt-sub/status` and `POST chatgpt-sub/{login,logout,test}` (calling `beginChatGPTSubLogin(store.root, { fetchImpl: deps.fetchImpl })`, `logoutChatGPTSub(store.root)`, `testChatGPTSubConnection(store.root, { fetchImpl: deps.fetchImpl })`).
  - In `startCover`: pass `storeRoot: store.root` to `generateCoverImage`.
  - In `cover/generate`, `inline-diagrams/generate`, `cover-styles/test-generate`, `inline-styles/test-generate`: check `await hasImageProviderAuth(store.root, settings, provider)` instead of `if (!settings[meta.keyField])`; for `meta.keyField`, safely compute `const apiKey = meta.keyField ? settings[meta.keyField] : ''`.
  - In `handler.dispose`: call `void disposeChatGPTSubLogin().catch(() => {})` alongside `disposeJobOwner(ownerId)`.
- `src/inline-assets.js`: pass `storeRoot` into `generateCoverImage` options and pass `apiKey` cleanly.
- `src/custom-cover-styles.js` & `src/custom-inline-style-preview.js`: use `await hasImageProviderAuth(root, settings, provider)`, safely read `meta.keyField ? settings?.[meta.keyField] : ''`, and pass `storeRoot: root` into `generateCoverImage`.
- `src/cli.js`:
  - `formatSettingsSummary`: include `chatgpt-sub=${pub.chatgptSubModel}` and `ChatGPT 订阅 ${pub.chatgptSubLoggedIn ? `已登录（${pub.chatgptSubEmail || '已授权'}）` : '未登录'}`.
  - `settings get` / `settings set`: use `readPublicSettings(dataDir, settings)`.
  - `handleCover`: use `hasImageProviderAuth(dataDir, settings, provider, io.env)` when `meta.authMode === 'subscription'`, throwing `UsageError(meta.missingKeyError)` if not logged in, and pass `storeRoot: dataDir` into `generateCoverImage`.

- [ ] **Step 4: Run route, cover, collab, and CLI tests**

Run: `node --test test/chatgpt-sub-routes.test.js test/cover.test.js test/inline-diagram-routes.test.js test/custom-cover-styles-routes.test.js test/custom-inline-styles-routes.test.js`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/host.js src/inline-assets.js src/custom-cover-styles.js src/custom-inline-style-preview.js src/cli.js test/chatgpt-sub-routes.test.js
git commit -m "feat(host): wire ChatGPT subscription routes and image generation paths"
```

---

### Task 5: Client Settings UI, Styles & Full Verification

**Files:**
- Modify: `client/settings-dialog-model.js:31-157`
- Modify: `client/state.js:1120-1155`
- Modify: `client/settings-dialog.jsx:1-160,255-345,675-775`
- Modify: `client/styles.css` (near `.ws-st-provider` / `.ws-st-action-bar`)
- Test: `test/settings-dialog.test.js`

**Interfaces:**
- Consumes from `src/cover-options.js`: `COVER_PROVIDERS`, `modelsFor`, `providerMeta`.
- Consumes from `client/runtime.js`: `getHostBridge`.
- Produces in `client/state.js`:
  - `getChatGPTSubStatus()` -> `Promise<{ loggedIn: boolean, email: string } | null>` (also patches `snap.settings` with `chatgptSubLoggedIn` and `chatgptSubEmail` when changed)
  - `beginChatGPTSubLogin()` -> `Promise<{ ok: boolean, url?: string, error?: string }>`
  - `logoutChatGPTSub()` -> `Promise<{ ok: boolean, error?: string }>` (updates `snap.settings` to logged-out state)
  - `testChatGPTSub()` -> `Promise<{ ok?: boolean, email?: string, refreshed?: boolean, error?: string }>` (updates `snap.settings` if refreshed)

- [ ] **Step 1: Write failing tests in `test/settings-dialog.test.js`**

Add tests covering **Review Focus #5**:
1. `computeReadinessSummary(settings, { coverProvider: 'chatgpt-sub' })` reports `byPage.cover === false` when `chatgptSubLoggedIn: false` and `byPage.cover === true` when `chatgptSubLoggedIn: true`.
2. `computeDirtyPages`: switching `coverProvider` from `'ark'` to `'chatgpt-sub'` marks `['cover']` dirty; when `settings.coverProvider === 'chatgpt-sub'` and no other fields changed, `computeDirtyPages` returns `[]` (does not throw or false-positive on `keyField: null`).
3. `buildSettingsPatch`: produces `coverProvider: 'chatgpt-sub'`, does NOT write `null` or `undefined` keys for `chatgpt-sub`'s absent `keyField`, and preserves API-key providers' fields cleanly.

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test test/settings-dialog.test.js`
Expected: FAIL on `chatgpt-sub` readiness / dirty / patch handling.

- [ ] **Step 3: Implement model, state, Settings Dialog UI, and CSS**

- `client/settings-dialog-model.js`:
  - In `computeDirtyPages`: skip model comparison when `meta.fixedModel`; skip key check when `!meta.keyField`.
  - In `buildSettingsPatch`: skip `out[meta.modelField]` when `meta.fixedModel`; skip `out[meta.keyField]` when `!meta.keyField`.
- `client/state.js`: implement `getChatGPTSubStatus`, `beginChatGPTSubLogin`, `logoutChatGPTSub`, `testChatGPTSub` calling the 4 routes from Task 4 and keeping `snap.settings.chatgptSubLoggedIn` & `snap.settings.chatgptSubEmail` in sync.
- `client/settings-dialog.jsx`:
  - In provider tile button: show green dot tooltip `meta.authMode === 'subscription' ? '已登录订阅账号' : '已配置 API Key'`.
  - Add subscription UI state (`subBusy`, `subWaiting`, `subTest`, `subNotice`) and a `useEffect` that polls `getChatGPTSubStatus()` every 2 seconds while `subWaiting` is active (capped at 10.5 minutes) plus re-checks on `window` `focus` whenever on the `cover` page; stops polling and clears error once `loggedIn` flips to `true` (showing toast/notice `ChatGPT 订阅已登录`).
  - When `pMeta.authMode === 'subscription'`:
    - Hide the API Key input and multi-model radio list.
    - Render a clean subscription panel matching the editorial/minimal design system:
      - **订阅生图说明与风险提示**：`通过已登录的 ChatGPT 订阅账号生图，无需 API Key。登录在你的授权下进行，不会修改任何 API Key 或默认提供方。` + 明确风险提示（`风险提示：该模式复用订阅登录通道，仅供个人低频交互使用，存在接口变更或账号风控风险；如需 100% 官方合规稳定，请使用 OpenAI API Key。`）+ TUN 代理提示（`需要代理时，请在登录前开启代理软件的 TUN（虚拟网卡）模式。普通系统代理可能无法覆盖后端请求，导致网页授权后登录失败。`）。
      - **账号区**：显示当前状态（`已登录：${settings.chatgptSubEmail || 'ChatGPT 账号'}` + 绿点胶囊「已登录」+ 「退出登录」按钮；或「未登录」+ 「登录 ChatGPT 账号」主按钮）。点击登录调用 `beginChatGPTSubLogin()`，通过 `window.open(url, '_blank', 'noopener')` 打开授权页，并开启轮询与等待提示。
      - **订阅模型区**：只读框展示 `gpt-image-2.6-flare` 与说明「由订阅通道固定，不可更改。」，并附注「支持图生图：封面人物参考图、自定义封面与插图风格参考图均可直接使用。」
      - **测试连接区**：沿用 `ws-st-action-bar` 样式放置「测试连接」按钮与内联状态回执（成功显示绿勾与邮箱，失败红字提示）。
  - Also update `selectedBadge` on the `cover` page header when `pMeta.authMode === 'subscription'` so the top-right pill says `已登录` / `未登录` instead of `已配置` / `未配置`.
- `client/styles.css`: add minimal `.ws-st-sub-*` styles (account card row, readonly model box, dark theme parity) reusing existing `--card`, `--line`, `--ink`, `--ink2`, `--ok` tokens.

- [ ] **Step 4: Build bundles and run full test suite**

Run:
```bash
npm run build
npm test
```
Expected: the build succeeds cleanly, and ALL tests (existing 871+ and all new tests) pass with 0 failures.

- [ ] **Step 5: Commit**

```bash
git add client/settings-dialog-model.js client/state.js client/settings-dialog.jsx client/styles.css dist/client.js test/settings-dialog.test.js
git commit -m "feat(ui): add ChatGPT subscription login panel in settings dialog"
```
