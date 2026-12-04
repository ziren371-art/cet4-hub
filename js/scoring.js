/**
 * Official CET-4 710-scale scoring engine & dashboard analytics.
 *
 * Weights:
 * - Writing (15%): 106.5
 * - Listening (35% = 248.5): Q1–Q15 * 7.1 (106.5) + Q16–Q25 * 14.2 (142.0)
 * - Reading (35% = 248.5):
 *     Section A Cloze Q26–Q35 * 3.55 (35.5)
 *     Section B Matching Q36–Q45 * 7.1 (71.0)
 *     Section C Careful Q46–Q55 * 14.2 (142.0)
 * - Translation (15%): 106.5
 * Total = 710.0, Pass line = 425
 */

export const CET4_WEIGHTS = {
  WRITING_MAX: 106.5,
  TRANSLATION_MAX: 106.5,
  LISTENING_MAX: 248.5,
  READING_MAX: 248.5,
  OBJECTIVE_MAX: 497.0,
  TOTAL_MAX: 710.0,
  PASS_LINE: 425,
};

export const SUBJECTIVE_TIERS = [
  { id: 'tier5', label: '优秀 (13-15分)', shortLabel: '优秀', ratio: 0.9, points: 95.9, desc: '切题全面、逻辑严谨、句式词汇丰富、几乎无语法错误' },
  { id: 'tier4', label: '良好 (10-12分)', shortLabel: '良好', ratio: 0.75, points: 79.9, desc: '切题清楚、表达流畅、偶有小错不影响理解' },
  { id: 'tier3', label: '中等 (7-9分)', shortLabel: '中等', ratio: 0.58, points: 61.8, desc: '基本切题、意思尚可理解，但语言错误较多' },
  { id: 'tier2', label: '偏弱 (4-6分)', shortLabel: '偏弱', ratio: 0.38, points: 40.5, desc: '内容不完整或严重语法错误影响达意' },
  { id: 'tier1', label: '极弱/未写 (0-3分)', shortLabel: '极弱', ratio: 0.15, points: 16.0, desc: '严重跑题、支离破碎或字数严重不足' },
];

function round1(val) {
  return Math.round((Number(val) || 0) * 10) / 10;
}

function round2(val) {
  return Math.round((Number(val) || 0) * 100) / 100;
}

function getWeightForQuestion(num) {
  if (num >= 1 && num <= 15) return 7.1;
  if (num >= 16 && num <= 25) return 14.2;
  if (num >= 26 && num <= 35) return 3.55;
  if (num >= 36 && num <= 45) return 7.1;
  if (num >= 46 && num <= 55) return 14.2;
  return 0;
}

function getUserAnswer(answers, num) {
  if (!answers || typeof answers !== 'object') return '';
  const raw =
    answers[num] ??
    answers[String(num)] ??
    answers[`Q${num}`] ??
    answers.objective?.[num] ??
    answers.objective?.[String(num)] ??
    '';
  return String(raw || '').trim().toUpperCase();
}

function resolveSubjectivePoints(rawVal, maxPts = 106.5) {
  if (rawVal === null || rawVal === undefined || rawVal === '') {
    return { points: 0, graded: false };
  }
  const n = Number(rawVal);
  if (!Number.isFinite(n) || n < 0) {
    return { points: 0, graded: false };
  }
  if (n <= 1) {
    return { points: round1(n * maxPts), graded: true };
  }
  return { points: round1(Math.min(maxPts, n)), graded: true };
}

function collectPaperObjectiveQuestions(paper) {
  const list = [];
  if (!paper || typeof paper !== 'object') return list;

  // Part 2: Listening (Q1-25)
  const sections = paper.part2_listening?.sections || [];
  for (const sec of sections) {
    for (const grp of sec.groups || []) {
      for (const q of grp.questions || []) {
        const num = Number(q.num);
        list.push({
          num,
          type: 'listening',
          section: `Listening Section ${sec.section || ''}`.trim(),
          subSection: sec.section === 'A' ? 'listeningA' : sec.section === 'B' ? 'listeningB' : 'listeningC',
          stem: q.prompt || q.stem || `Listening Q${num}`,
          options: q.options || null,
          answer: String(q.answer || '').trim().toUpperCase(),
          analysis: q.analysis || '',
          analysisStructured: q.analysisStructured || null,
          weight: getWeightForQuestion(num),
        });
      }
    }
  }

  // Part 3: Reading Section A Cloze (Q26-35)
  const cloze = paper.part3_reading?.sectionA_cloze;
  if (cloze) {
    const wordBankMap = {};
    for (const wb of cloze.wordBank || []) {
      if (wb?.letter) {
        wordBankMap[String(wb.letter).toUpperCase()] = `${wb.word || ''}${wb.pos ? ` (${wb.pos})` : ''}`;
      }
    }
    for (const q of cloze.questions || []) {
      const num = Number(q.num);
      list.push({
        num,
        type: 'cloze',
        section: 'Reading Section A (选词填空)',
        subSection: 'cloze',
        stem: q.stem || `选词填空 第 ${num} 空`,
        options: Object.keys(wordBankMap).length ? wordBankMap : null,
        answer: String(q.answer || '').trim().toUpperCase(),
        analysis: q.analysis || '',
        analysisStructured: q.analysisStructured || null,
        weight: getWeightForQuestion(num),
      });
    }
  }

  // Part 3: Reading Section B Matching (Q36-45)
  const matching = paper.part3_reading?.sectionB_matching;
  if (matching) {
    for (const q of matching.questions || []) {
      const num = Number(q.num);
      list.push({
        num,
        type: 'matching',
        section: 'Reading Section B (长篇匹配)',
        subSection: 'matching',
        stem: q.statement || q.stem || `长篇匹配 Q${num}`,
        options: null,
        answer: String(q.answer || '').trim().toUpperCase(),
        analysis: q.analysis || '',
        analysisStructured: q.analysisStructured || null,
        weight: getWeightForQuestion(num),
      });
    }
  }

  // Part 3: Reading Section C Careful Reading (Q46-55)
  const careful = paper.part3_reading?.sectionC_careful;
  if (careful) {
    for (const p of careful.passages || []) {
      for (const q of p.questions || []) {
        const num = Number(q.num);
        list.push({
          num,
          type: 'careful',
          section: `Reading Section C (Passage ${p.passageIndex || ''})`.trim(),
          subSection: 'careful',
          stem: q.stem || q.prompt || `仔细阅读 Q${num}`,
          options: q.options || null,
          answer: String(q.answer || '').trim().toUpperCase(),
          analysis: q.analysis || '',
          analysisStructured: q.analysisStructured || null,
          weight: getWeightForQuestion(num),
        });
      }
    }
  }

  list.sort((a, b) => a.num - b.num);
  return list;
}

export function scoreAttempt(paper, answers = {}, subjectiveScores = {}) {
  const questions = collectPaperObjectiveQuestions(paper);

  const buckets = {
    listening: { label: '听力', correct: 0, total: 0, score: 0, max: 0 },
    listeningA: { label: '新闻听力', correct: 0, total: 0, score: 0, max: 0 },
    listeningB: { label: '长对话', correct: 0, total: 0, score: 0, max: 0 },
    listeningC: { label: '听力篇章', correct: 0, total: 0, score: 0, max: 0 },
    cloze: { label: '选词填空', correct: 0, total: 0, score: 0, max: 0 },
    matching: { label: '长篇匹配', correct: 0, total: 0, score: 0, max: 0 },
    careful: { label: '仔细阅读', correct: 0, total: 0, score: 0, max: 0 },
    reading: { label: '阅读总计', correct: 0, total: 0, score: 0, max: 0 },
  };

  let correctCount = 0;
  const wrongItems = [];

  for (const q of questions) {
    const userAnswer = getUserAnswer(answers, q.num);
    const isCorrect = Boolean(q.answer) && userAnswer === q.answer;
    const pts = isCorrect ? q.weight : 0;

    if (isCorrect) correctCount += 1;

    const addBucket = (key) => {
      if (!buckets[key]) return;
      buckets[key].total += 1;
      buckets[key].max = round2(buckets[key].max + q.weight);
      if (isCorrect) {
        buckets[key].correct += 1;
        buckets[key].score = round2(buckets[key].score + pts);
      }
    };

    if (q.type === 'listening') {
      addBucket('listening');
      addBucket(q.subSection);
    } else {
      addBucket(q.type);
      addBucket('reading');
    }

    if (!isCorrect) {
      wrongItems.push({
        qKey: `${paper?.id || 'unknown'}::${q.num}`,
        paperId: paper?.id || '',
        paperTitle: paper?.title || paper?.id || '',
        num: q.num,
        type: q.type,
        section: q.section,
        stem: q.stem,
        questionText: q.stem,
        options: q.options,
        answer: q.answer,
        correctAnswer: q.answer,
        userAnswer,
        analysis: q.analysis,
        analysisStructured: q.analysisStructured || null,
        weight: q.weight,
      });
    }
  }

  for (const b of Object.values(buckets)) {
    b.accuracy = b.total > 0 ? round1((b.correct / b.total) * 100) : null;
  }

  const listening = round1(buckets.listening.score);
  const reading = round1(buckets.reading.score);
  const objectiveScore = round1(buckets.listening.score + buckets.reading.score);

  const writingRes = resolveSubjectivePoints(subjectiveScores?.writing, CET4_WEIGHTS.WRITING_MAX);
  const translationRes = resolveSubjectivePoints(subjectiveScores?.translation, CET4_WEIGHTS.TRANSLATION_MAX);

  const total710 = round1(writingRes.points + listening + reading + translationRes.points);

  return {
    total710,
    passed: total710 >= CET4_WEIGHTS.PASS_LINE,
    writing: writingRes.points,
    writingMax: CET4_WEIGHTS.WRITING_MAX,
    writingGraded: writingRes.graded,
    listening,
    listeningMax: CET4_WEIGHTS.LISTENING_MAX,
    reading,
    readingMax: CET4_WEIGHTS.READING_MAX,
    translation: translationRes.points,
    translationMax: CET4_WEIGHTS.TRANSLATION_MAX,
    translationGraded: translationRes.graded,
    objectiveScore,
    objectiveMax: CET4_WEIGHTS.OBJECTIVE_MAX,
    correctCount,
    totalObjective: questions.length || 55,
    sectionStats: buckets,
    wrongItems,
  };
}

export function computeDashboardStats(history = [], manifest = { papers: [] }) {
  const list = Array.isArray(history) ? history.filter(Boolean) : [];
  const papers = Array.isArray(manifest) ? manifest : (manifest?.papers || []);
  const totalPapers = papers.length;

  const fullAttempts = list.filter(
    (h) => !h.section || h.section === 'all' || h.mode === 'strict' || h.mode === 'free'
  );
  const completedPaperIds = new Set(fullAttempts.map((h) => h.paperId).filter(Boolean));

  let totalQuestions = 0;
  let scoreSum = 0;
  let scoreCount = 0;
  let bestScore = 0;

  const typeTotals = {
    listening: { correct: 0, total: 0 },
    cloze: { correct: 0, total: 0 },
    matching: { correct: 0, total: 0 },
    careful: { correct: 0, total: 0 },
  };

  for (const h of list) {
    const sc = h.score;
    if (!sc) continue;

    // Count answered or scored questions
    const answeredCount = h.answers
      ? Object.keys(h.answers).filter((k) => /^\d+$/.test(k) && h.answers[k]).length
      : 0;
    totalQuestions += Math.max(answeredCount, sc.correctCount || 0);

    const stats = sc.sectionStats || {};
    for (const typeKey of ['listening', 'cloze', 'matching', 'careful']) {
      const b = stats[typeKey];
      if (!b || !b.total) continue;
      // For section practice, only aggregate the practiced section (avoid counting unattempted 0s from other sections)
      const isSectionPractice = h.mode === 'practice' && h.section && h.section !== 'all';
      if (isSectionPractice) {
        const matchesSection =
          h.section === typeKey ||
          (h.section === 'reading' && ['cloze', 'matching', 'careful'].includes(typeKey));
        if (!matchesSection) continue;
      }
      typeTotals[typeKey].correct += b.correct || 0;
      typeTotals[typeKey].total += b.total || 0;
    }
  }

  const scoreTrend = [];
  for (const h of fullAttempts) {
    const s = h.score?.total710;
    if (typeof s === 'number' && Number.isFinite(s)) {
      scoreSum += s;
      scoreCount += 1;
      if (s > bestScore) bestScore = s;
      scoreTrend.push({
        attemptId: h.id,
        id: h.id,
        paperId: h.paperId,
        paperTitle: h.paperTitle || h.paperId,
        date: h.timestamp || '',
        score: round1(s),
        total710: round1(s),
        passed: s >= CET4_WEIGHTS.PASS_LINE,
      });
    }
  }

  const typeAccuracy = {};
  let weakestType = null;
  let lowestAcc = Infinity;

  for (const typeKey of ['listening', 'cloze', 'matching', 'careful']) {
    const { correct, total } = typeTotals[typeKey];
    const accuracy = total > 0 ? round1((correct / total) * 100) : null;
    typeAccuracy[typeKey] = { correct, total, accuracy };
    if (accuracy !== null && accuracy < lowestAcc) {
      lowestAcc = accuracy;
      weakestType = typeKey;
    }
  }

  scoreTrend.sort((a, b) => String(a.date || '').localeCompare(String(b.date || '')));

  return {
    completedPapers: completedPaperIds.size,
    totalPapers,
    totalAttempts: list.length,
    totalQuestions,
    avgScore: scoreCount > 0 ? round1(scoreSum / scoreCount) : 0,
    bestScore: round1(bestScore),
    scoreTrend: scoreTrend.slice(-12),
    typeAccuracy,
    weakestType,
  };
}
