#!/usr/bin/env node
/**
 * scripts/summary/prompt.mjs
 * ------------------------------------------------------------------
 * 30 天 GitHub 活动总结 · AI 提示词与纠正反馈（零依赖 ESM）。
 *
 * 口径：确定数字条由 scripts/summary/collect.mjs 求和，AI 只叙述、不计算；
 * system prompt 里写死 JSON schema 与硬规则（措辞风格对齐 scripts/daily/lib/ai.mjs
 * 的 SYSTEM_PROMPT：逐条 `- ` 规则、句式照抄日报口径）。
 *
 * 导出：
 *   SUMMARY_SYSTEM                          —— 英文 system prompt（含 JSON schema）
 *   buildSummaryPrompts({ collected })      —— { system, user }
 *   summaryFeedback(reason, n)              —— 按校验失败原因给可执行的英文纠正提示
 *
 * 用法：const { system, user } = buildSummaryPrompts({ collected });
 *       generateStructured({ system, user, validate: (p) => validateSummary(p, ctx),
 *                            feedback: summaryFeedback, providers: defaultProviders() });
 */

// ---------------------------------------------------------------- system prompt

const SUMMARY_SCHEMA =
  '{"en":{"headline":"…","teaser":"…","overview":"…","highlights":[{"repo":"o/r","number":123,"kind":"pr|issue|discussion|release","text":"…"}],"byRepo":[{"repo":"o/r","text":"…"}]},"zh":{…same shape…}}';

export const SUMMARY_SYSTEM = [
  "You write a neutral, factual 30-day GitHub activity summary.",
  "Reply with ONE strict JSON object only: no prose, no markdown, no code fences.",
  `Schema: ${SUMMARY_SCHEMA}`,
  "Rules:",
  "- headline: one line, at most 80 characters (count them; NEVER exceed 80) and PLAIN TEXT — no backticks, no asterisks, no hashes, no square brackets.",
  "- teaser: 1-2 sentences and AT MOST 240 characters (hard limit — count them; stay well below), written for the home-page card: the short hook above the numbers. Plain and factual, no filler, no lists, no repeating the headline.",
  "- overview: 3-6 paragraphs separated by a single blank line, about 10-16 sentences, and UNDER 4200 characters (hard limit — count characters; stay well below). A block may start with a `### ` line used as an in-overview sub-heading (that is the ONLY heading allowed, and only at the start of a block); everything else stays forbidden — no lists, no links, no tables, no code fences, no italic, no plain headings (no `# ` / `## ` / `#### `…). Neutral and factual: only describe things that really happened in the input, no hype, no speculation, no filler, no repeating the headline. Beyond the grand totals it MUST say what was mainly worked on during the window — the concrete features, fixes, releases and review work per project, synthesized from the input — never a pile of numbers: an overview that only counts is a failure.",
  "- highlights: 3-8 entries, each one concrete fact from the input. `repo` must be a repository that appears in the input; `kind` must be one of pr / issue / discussion / release. For pr / issue / discussion entries `number` is REQUIRED: a positive integer that really exists for that repo in the input — never omit it, never use null. Release entries carry only `repo` (plus optional `tag`). NEVER invent URLs — you are not given any URL and must not write any.",
  "- byRepo: ONE entry for EVERY repository in `repos` (in the order given there — do not pick a subset, do not drop a repo, do not repeat one). `repo` must match the input exactly. Each entry's `text` must explain concretely WHAT was done in that repository during the window — the features, fixes, refactors and releases, synthesized from that repo's commit messages, PR/issue titles and release notes. Do NOT restate that repository's numbers (`commits` / `automated` / `prs` / `issues` / `reviews` / `releases`): the page renders the code-computed figures itself, so copying them into the narrative would show each number twice. An entry that only lists numbers, or that could describe any repository, is a failure.",
  "- Grand totals: use the numbers in `totals` (`commits` / `prs` / `issues` / `reviews`) VERBATIM for any overall count — never recompute, round, adjust, or derive them from detail lists.",
  "- Issues: `totals.issues` and every `repos[].issues` count ACTIONS taken on issues — opened, closed and commented all count, and the same issue counts once per action. They are NOT the number of issues created. Never write \"opened N issues\", \"filed N issues\", \"N new issues\", \"提出 N 个 issue\" or \"新建 N 个 issue\", and never leave a bare count such as \"50 issues\" / \"50 个 issue\" — not even when you enumerate the `totals` row or a `repos[]` row. Always attach the unit: \"N issue actions\" / \"N 次 issue 互动（新开、关闭或评论）\". When you name one specific item, describe the action on it without a count (\"opened issue #42\", \"commented on the tracking issue\").",
  "- Commits: `commits[].count` is the user's OWN commit count; `commits[].automated` is a SEPARATE, ADDITIONAL count of bot/automated commits — phrase them as additive, e.g. \"12 own commits plus 35 automated commits\" / \"12 次本人提交，另有 35 次自动提交\" — never \"of which\" / \"其中\" overlap; do NOT sum commits across repos to produce a different grand total.",
  "- Missing days: if `missing.days` is greater than 0, you MUST say explicitly how many days of the window have no data and list those dates.",
  "- NEVER mention comment counts — no \"N comments\", no \"N 条评论\", no wording that quantifies comments on any item.",
  "- If `backfillLimits` is present, earlier dates were reconstructed via GitHub Search and are approximate: star counts may be unavailable and releases cover only the user's own repositories. Do not pretend the data is complete; state it honestly but briefly.",
  "- en and zh must state exactly the same facts.",
  "- zh must be natural Simplified Chinese, not a literal machine translation.",
  "- Inline formatting: inside `overview`, `teaser` and `byRepo[].text` use EXACTLY two Markdown markers and nothing else — inline code with a single backtick `like-this` for literal identifiers, and bold with double asterisks **like this** (1-3 bolded spans total, in `overview` and/or `byRepo[].text` only). The single exception: a `### ` sub-heading line at the start of an `overview` block is allowed (block-level, rendered as a small heading). The headline must be PLAIN TEXT — no backticks, no asterisks, no other markup of any kind. Do NOT use any other Markdown anywhere (no other headings, no lists, no links, no italic, no tables, no code fences). Keep raw HTML out. The JSON envelope itself must stay pure JSON with no markdown.",
].join("\n");

// ---------------------------------------------------------------- prompts

/**
 * 把 collectSummaryData 的结果压成 user prompt：
 * 只喂聚合后的 aiPayload（确定数字条 + 聚合条目，无原始事件、无 comments）。
 */
export function buildSummaryPrompts({ collected } = {}) {
  const c = collected || {};
  const user =
    `Write the 30-day GitHub activity summary (${c.windowStart ?? ""}..${c.windowEnd ?? ""}, UTC+8) as ONE strict JSON object.\n` +
    `Input:\n${JSON.stringify(c.aiPayload ?? {})}`;
  return { system: SUMMARY_SYSTEM, user };
}

// ---------------------------------------------------------------- 纠正反馈

/** 未命中具体原因时的通用提醒（最多 3 条，按 n 轮换）。 */
const GENERIC_REMINDERS = [
  "Return ONLY valid JSON, no prose, no markdown fences.",
  "Output must start with { and end with }. No other text.",
  "Output the COMPLETE JSON object ending with }; do not cut it off.",
];

/**
 * 根据上一轮校验失败原因，生成可执行的纠正提示（让模型能真正改对，而不是重复同一错误）。
 * 未命中的通用失败退回「只输出 JSON」提醒数组（最多 3 条，按 n 轮换）。
 */
export function summaryFeedback(reason, n = 0) {
  const r = String(reason || "");
  if (/重复仓库/.test(r)) {
    return "REJECTED: byRepo contains the same repository more than once. Keep exactly ONE entry per repository, in the order they appear in the input `repos` array; delete the duplicate.";
  }
  if (/漏掉输入里的仓库|byRepo 为空/.test(r)) {
    return "REJECTED: byRepo is missing one or more repositories that appear in the input `repos` array. Add one entry for EVERY repo listed there, in that exact order — do not drop any, do not pick a subset. Copy the repo names verbatim from the input.";
  }
  if (/出现输入之外/.test(r)) {
    return "REJECTED: you referenced a repo, item number or release that is NOT in the input. Use ONLY repository names, item numbers and tags that literally appear in the input JSON; drop everything else.";
  }
  // 校验器要求非 release 的 highlight 必带正整数 number；提示词早先写「when present」，
  // 模型据此省略 number 就会一直重试同一错误（2026-11-20 ai-failure issue #13 实证）。
  if (/number 必须是正整数|number.*null|缺少.*number/.test(r)) {
    return "REJECTED: every pr / issue / discussion highlight MUST carry `number` as a positive integer that exists for that repo in the input. Add the real item number or replace that highlight with one you can number; never send null or omit `number`.";
  }
  if (/评论数/.test(r)) {
    return "REJECTED: the text mentions comment counts. Remove every comment-count phrasing (no \"N comments\", no \"N 条评论\") from overview, highlights and byRepo.";
  }
  if (/issue 动作/.test(r)) {
    return "REJECTED: `issues` counts ACTIONS on issues (opened, closed and commented), not issues you created. Do not write \"提出/新建 N 个 issue\", \"opened/created N issues\", or a bare count like \"50 issues\" / \"50 个 issue\" (that includes enumerating the totals or a repos[] row). Rewrite it as \"N issue actions\" / \"N 次 issue 互动（新开、关闭或评论）\"; name a single issue without a count if you want to describe it.";
  }
  if (/包含关系|自动提交/.test(r)) {
    return "REJECTED: automated commits are SEPARATE and ADDITIONAL, never a subset of the user's own commits. Rewrite additive — \"99 own commits plus 331 automated commits\" / \"99 次本人提交，另有 331 次自动提交\" — and never \"其中\" / \"of which\" / \"includes\" / \"包含\" for that relation.";
  }
  if (/teaser/.test(r)) {
    return "REJECTED: `teaser` is missing or empty. Add a home-page teaser of 1-2 sentences and at most 240 characters to both en and zh.";
  }
  if (/纯文本/.test(r) || /headline 含/.test(r)) {
    return "REJECTED: the headline must be PLAIN TEXT. Rewrite it with no backticks, no asterisks, no hashes and no square brackets, still one line and at most 80 characters.";
  }
  if (/markdown/.test(r)) {
    return "REJECTED: the overview contains markdown that is NOT allowed. Rewrite it using ONLY `### ` sub-heading lines at block starts, inline `code` and **bold** — remove every list, link, code fence, italic, table, blockquote and any heading level other than `### `; keep 3-6 paragraphs under 4200 characters.";
  }
  if (/段数|分成 2[–-]3 段/.test(r)) {
    return "REJECTED: overview must be split into 3-6 paragraphs separated by a SINGLE BLANK LINE (`### ` sub-heading lines do not count as paragraphs). Insert empty lines between paragraphs and keep total length under 4200 characters.";
  }
  if (/句数/.test(r)) {
    return "REJECTED: overview has too few sentences. Rewrite it with 10-16 sentences covering totals, main repos and notable items, still under 4200 characters.";
  }
  if (/缺几天|缺失.*天|missing/.test(r)) {
    return "REJECTED: you must state explicitly how many window days have no data and list those dates (see missing.days and missing.dates in the input).";
  }
  return GENERIC_REMINDERS[Math.min(n, GENERIC_REMINDERS.length - 1)];
}
