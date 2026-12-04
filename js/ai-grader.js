/**
 * Optional BYOK (Bring Your Own Key) AI grader for CET-4 Writing & Translation.
 * Supports OpenAI-compatible Chat Completions (OpenAI, DeepSeek, Qwen, SiliconFlow, etc.)
 * and Google Gemini generateContent endpoints.
 */

import { getSettings } from './store.js';

export const AI_PRESETS = {
  deepseek: {
    label: 'DeepSeek (推荐)',
    endpoint: 'https://api.deepseek.com/v1/chat/completions',
    model: 'deepseek-chat',
  },
  openai: {
    label: 'OpenAI',
    endpoint: 'https://api.openai.com/v1/chat/completions',
    model: 'gpt-4o-mini',
  },
  gemini: {
    label: 'Google Gemini',
    endpoint: 'https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent',
    model: 'gemini-2.0-flash',
  },
};

const MAX_SUBJECTIVE_POINTS = 106.5;

function isGeminiEndpoint(endpoint, model) {
  const ep = (endpoint || '').toLowerCase();
  const m = (model || '').toLowerCase();
  if (ep.includes('generativelanguage.googleapis.com') || ep.includes(':generatecontent')) {
    return true;
  }
  if (!ep && m.startsWith('gemini')) return true;
  return false;
}

function buildPrompts({ type, prompt, sourceText, userAnswer, reference }) {
  const isWriting = type === 'writing';
  const taskLabel = isWriting ? 'CET-4 大学英语四级作文（满分 15 分制 / 710 分制占 106.5 分）' : 'CET-4 大学英语四级汉译英翻译（满分 15 分制 / 710 分制占 106.5 分）';

  const systemPrompt = [
    `你是一位资深大学英语四级（CET-4）阅卷专家，请严格按照官方 ${taskLabel} 评分标准（切题度、语法准确性、词汇丰富度、连贯性/忠实度）给出客观批改。`,
    '请严格只输出合法的 JSON 对象，不要包含额外 Markdown 说明，字段如下：',
    '{',
    '  "scoreRatio": 0.0 到 1.0 之间的小数（如 11/15 写作约为 0.73）,',
    '  "feedback": "2-4 句精炼中文总评（含亮点与主要扣分点）",',
    '  "grammarIssues": ["原表达 -> 修改建议（简短中文原因）"],',
    '  "improvedVersion": "在保留考生原意基础上润色提升后的高分英文版本"',
    '}',
  ].join('\n');

  const userLines = [];
  if (prompt) userLines.push(`【题目要求】\n${prompt}`);
  if (sourceText) userLines.push(`【中文原文】\n${sourceText}`);
  userLines.push(`【考生作答】\n${userAnswer}`);
  if (reference) userLines.push(`【参考范文/译文（仅供参考，不要求一致）】\n${reference}`);

  return { systemPrompt, userPrompt: userLines.join('\n\n') };
}

function extractJsonObject(text) {
  const cleaned = String(text || '').trim();
  if (!cleaned) throw new Error('AI 返回内容为空。');

  // Try direct JSON first
  try {
    return JSON.parse(cleaned);
  } catch {
    // Strip ```json ... ``` fences
    const fenced = cleaned.match(/```(?:json)?\s*([\s\S]*?)```/i);
    if (fenced) {
      try {
        return JSON.parse(fenced[1].trim());
      } catch {
        // continue
      }
    }
    // Extract outermost braces
    const first = cleaned.indexOf('{');
    const last = cleaned.lastIndexOf('}');
    if (first >= 0 && last > first) {
      return JSON.parse(cleaned.slice(first, last + 1));
    }
  }
  throw new Error('AI 返回格式非有效 JSON，请重试或更换模型。');
}

function normalizeGradeResult(obj) {
  let ratio = Number(obj?.scoreRatio);
  if (!Number.isFinite(ratio)) {
    // Fallback if model returned 0-15 or 0-106.5
    const rawPts = Number(obj?.estimatedPoints ?? obj?.score ?? 0);
    if (rawPts > 15) ratio = rawPts / MAX_SUBJECTIVE_POINTS;
    else if (rawPts > 1) ratio = rawPts / 15;
    else ratio = 0.65;
  }
  if (ratio > 1 && ratio <= 15) ratio = ratio / 15;
  else if (ratio > 15) ratio = ratio / MAX_SUBJECTIVE_POINTS;
  ratio = Math.max(0, Math.min(1, ratio));

  const estimatedPoints = Math.round(ratio * MAX_SUBJECTIVE_POINTS * 10) / 10;
  const grammarIssues = Array.isArray(obj?.grammarIssues)
    ? obj.grammarIssues.map((item) =>
        typeof item === 'string'
          ? item
          : `${item?.original || ''} -> ${item?.correction || item?.suggestion || ''} ${item?.reason ? `(${item.reason})` : ''}`.trim()
      ).filter(Boolean)
    : [];

  return {
    scoreRatio: Math.round(ratio * 1000) / 1000,
    estimatedPoints,
    maxPoints: MAX_SUBJECTIVE_POINTS,
    feedback: typeof obj?.feedback === 'string' ? obj.feedback.trim() : '批改完成。',
    grammarIssues,
    improvedVersion: typeof obj?.improvedVersion === 'string' ? obj.improvedVersion.trim() : '',
  };
}

export async function gradeSubjective({ type = 'writing', prompt = '', sourceText = '', userAnswer = '', reference = '' }) {
  const answer = String(userAnswer || '').trim();
  if (!answer) {
    throw new Error('请先填写作答内容，再使用 AI 批改。');
  }

  const { aiEndpoint, aiKey, aiModel } = getSettings();
  const key = (aiKey || '').trim();
  if (!key) {
    throw new Error('未配置 AI API Key。请前往「设置」页面填写你自己的 OpenAI / DeepSeek / Gemini API Key（仅存本地浏览器）。');
  }

  const endpoint = (aiEndpoint || '').trim() || AI_PRESETS.openai.endpoint;
  const model = (aiModel || '').trim() || (isGeminiEndpoint(endpoint, '') ? 'gemini-2.0-flash' : 'gpt-4o-mini');
  const { systemPrompt, userPrompt } = buildPrompts({ type, prompt, sourceText, userAnswer: answer, reference });

  let rawText = '';

  try {
    if (isGeminiEndpoint(endpoint, model)) {
      let url = endpoint.includes('{model}')
        ? endpoint.replace('{model}', encodeURIComponent(model))
        : endpoint;
      if (!url.includes(':generateContent')) {
        url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
      }
      const sep = url.includes('?') ? '&' : '?';
      const finalUrl = url.includes('key=') ? url : `${url}${sep}key=${encodeURIComponent(key)}`;

      const res = await fetch(finalUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: systemPrompt }] },
          contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
          generationConfig: {
            temperature: 0.3,
            responseMimeType: 'application/json',
          },
        }),
      });

      if (!res.ok) {
        const errBody = await res.json().catch(() => ({}));
        const msg = errBody?.error?.message || `HTTP ${res.status}`;
        throw new Error(`Gemini API 调用失败：${msg}`);
      }
      const data = await res.json();
      rawText = data?.candidates?.[0]?.content?.parts?.map((p) => p.text || '').join('') || '';
    } else {
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${key}`,
        },
        body: JSON.stringify({
          model,
          temperature: 0.3,
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: userPrompt },
          ],
        }),
      });

      if (!res.ok) {
        const errBody = await res.json().catch(() => ({}));
        const msg = errBody?.error?.message || errBody?.message || `HTTP ${res.status}`;
        if (res.status === 401) throw new Error(`API Key 认证失败（401）：${msg}`);
        if (res.status === 429) throw new Error(`API 配额不足或触发限流（429）：${msg}`);
        throw new Error(`AI 接口调用失败（HTTP ${res.status}）：${msg}`);
      }

      const data = await res.json();
      rawText = data?.choices?.[0]?.message?.content || '';
    }
  } catch (err) {
    if (err instanceof TypeError) {
      throw new Error(
        '网络或跨域（CORS）请求失败：请确认所选 API Endpoint 支持浏览器直连，并检查网络环境。'
      );
    }
    throw err;
  }

  const parsed = extractJsonObject(rawText);
  return normalizeGradeResult(parsed);
}

// ---------- Single-Question Beginner AI Tutor (explainQuestionSimply) ----------

const AI_TUTOR_CACHE_KEY = 'cet4_hub_ai_tutor_v1';
const _tutorMemCache = new Map();

function loadTutorCache() {
  try {
    const raw = globalThis.localStorage?.getItem(AI_TUTOR_CACHE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function saveTutorCacheEntry(cacheKey, data) {
  _tutorMemCache.set(cacheKey, data);
  try {
    const all = loadTutorCache();
    const keys = Object.keys(all);
    // Keep cache bounded to 60 questions
    if (keys.length >= 60) {
      delete all[keys[0]];
    }
    all[cacheKey] = { data, savedAt: new Date().toISOString() };
    globalThis.localStorage?.setItem(AI_TUTOR_CACHE_KEY, JSON.stringify(all));
  } catch {
    // ignore storage quota errors
  }
}

function getTutorCacheEntry(cacheKey) {
  if (_tutorMemCache.has(cacheKey)) return _tutorMemCache.get(cacheKey);
  const all = loadTutorCache();
  if (all[cacheKey]?.data) {
    _tutorMemCache.set(cacheKey, all[cacheKey].data);
    return all[cacheKey].data;
  }
  return null;
}

async function callConfiguredAiJson(systemPrompt, userPrompt) {
  const { aiEndpoint, aiKey, aiModel } = getSettings();
  const key = (aiKey || '').trim();
  const endpoint = (aiEndpoint || '').trim() || AI_PRESETS.openai.endpoint;
  const model = (aiModel || '').trim() || (isGeminiEndpoint(endpoint, '') ? 'gemini-2.0-flash' : 'gpt-4o-mini');

  let rawText = '';
  if (isGeminiEndpoint(endpoint, model)) {
    let url = endpoint.includes('{model}')
      ? endpoint.replace('{model}', encodeURIComponent(model))
      : endpoint;
    if (!url.includes(':generateContent')) {
      url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
    }
    const sep = url.includes('?') ? '&' : '?';
    const finalUrl = url.includes('key=') ? url : `${url}${sep}key=${encodeURIComponent(key)}`;

    const res = await fetch(finalUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: systemPrompt }] },
        contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
        generationConfig: {
          temperature: 0.35,
          responseMimeType: 'application/json',
        },
      }),
    });
    if (!res.ok) {
      const errBody = await res.json().catch(() => ({}));
      throw new Error(`Gemini API 调用失败：${errBody?.error?.message || `HTTP ${res.status}`}`);
    }
    const data = await res.json();
    rawText = data?.candidates?.[0]?.content?.parts?.map((p) => p.text || '').join('') || '';
  } else {
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${key}`,
      },
      body: JSON.stringify({
        model,
        temperature: 0.35,
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userPrompt },
        ],
      }),
    });
    if (!res.ok) {
      const errBody = await res.json().catch(() => ({}));
      const msg = errBody?.error?.message || errBody?.message || `HTTP ${res.status}`;
      if (res.status === 401) throw new Error(`API Key 认证失败（401）：${msg}`);
      if (res.status === 429) throw new Error(`API 配额不足或限流（429）：${msg}`);
      throw new Error(`AI 接口调用失败（HTTP ${res.status}）：${msg}`);
    }
    const data = await res.json();
    rawText = data?.choices?.[0]?.message?.content || '';
  }

  return extractJsonObject(rawText);
}

/**
 * Generates an ultra-friendly plain-Chinese explanation for a single CET-4 question.
 * Returns { ok, needsApiKey?, cached?, data?, message? }.
 */
export async function explainQuestionSimply({
  qKey = '',
  questionType = '',
  stem = '',
  options = null,
  userAnswer = '',
  answer = '',
  evidenceText = '',
  analysis = '',
  forceRefresh = false,
} = {}) {
  const cacheKey = qKey || `${questionType}::${String(stem).slice(0, 60)}::${answer}`;
  if (!forceRefresh) {
    const cached = getTutorCacheEntry(cacheKey);
    if (cached) {
      return { ok: true, cached: true, data: cached };
    }
  }

  const { aiKey } = getSettings();
  if (!(aiKey || '').trim()) {
    return {
      ok: false,
      needsApiKey: true,
      message:
        '尚未配置 AI API Key。前往「设置」填入你自己的 DeepSeek / OpenAI / Gemini Key（仅保存在本地浏览器），即可随时让 AI 用大白话拆解长难句和选项陷阱。',
    };
  }

  const systemPrompt = [
    '你是一位极擅长带英语基础薄弱同学过 CET-4 的“保姆级”英语老师。',
    '请完全避开晦涩语法黑话（如“宾语补足语”“后置定语”），用最接地气的大白话把这道四级题彻底讲透！',
    '严格只输出合法 JSON 对象，字段如下：',
    '{',
    '  "plainSummary": "2-3句大白话讲透：题目问什么 + 原文说了什么 + 为什么锁定正确答案",',
    '  "sentenceBreakdown": "挑出最关键的1句原文长难句，拆出【主干：谁干了什么】+【修饰补充】+【通顺中文翻译】",',
    '  "optionsZh": [{ "letter": "A", "zh": "选项通顺中文意思", "verdict": "正确依据 或 一句话排坑原因" }],',
    '  "trapTip": "一句实用避坑口诀（以后遇到类似题怎么一眼秒杀）"',
    '}',
  ].join('\n');

  const lines = [];
  if (questionType) lines.push(`【题型】${questionType}`);
  if (stem) lines.push(`【题干】${stem}`);
  if (options && typeof options === 'object') {
    const optStr = Object.entries(options)
      .map(([k, v]) => `${k}. ${v}`)
      .join('\n');
    if (optStr) lines.push(`【选项】\n${optStr}`);
  }
  if (userAnswer) lines.push(`【考生所选】${userAnswer}`);
  if (answer) lines.push(`【正确答案】${answer}`);
  if (evidenceText) lines.push(`【相关原文】\n${String(evidenceText).slice(0, 1200)}`);
  if (analysis) lines.push(`【原始解析参考】\n${String(analysis).slice(0, 800)}`);

  try {
    const parsed = await callConfiguredAiJson(systemPrompt, lines.join('\n\n'));
    const normalized = {
      plainSummary: typeof parsed?.plainSummary === 'string' ? parsed.plainSummary.trim() : '',
      sentenceBreakdown: typeof parsed?.sentenceBreakdown === 'string' ? parsed.sentenceBreakdown.trim() : '',
      optionsZh: Array.isArray(parsed?.optionsZh)
        ? parsed.optionsZh
            .filter((o) => o && (o.letter || o.zh))
            .map((o) => ({
              letter: String(o.letter || '').trim().toUpperCase(),
              zh: String(o.zh || '').trim(),
              verdict: String(o.verdict || '').trim(),
            }))
        : [],
      trapTip: typeof parsed?.trapTip === 'string' ? parsed.trapTip.trim() : '',
    };
    saveTutorCacheEntry(cacheKey, normalized);
    return { ok: true, cached: false, data: normalized };
  } catch (err) {
    const msg =
      err instanceof TypeError
        ? '网络或跨域（CORS）请求失败：请检查所选 AI Endpoint 是否支持浏览器直连及网络状态。'
        : err.message || 'AI 讲解请求失败，请稍后重试。';
    return { ok: false, needsApiKey: false, message: msg };
  }
}
