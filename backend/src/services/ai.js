import { GoogleGenAI } from '@google/genai';

const DEFAULT_MODEL = process.env.GEMINI_MODEL || 'gemini-2.5-flash';

let cachedClient = null;
let cachedKey = null;

function getGeminiClient() {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) return null;
  if (cachedClient && cachedKey === apiKey) return cachedClient;
  cachedClient = new GoogleGenAI({ apiKey });
  cachedKey = apiKey;
  return cachedClient;
}

async function generateWithTimeout(prompt, { timeoutMs = 4500, systemInstruction } = {}) {
  const client = getGeminiClient();
  if (!client) return null;

  let timer;
  try {
    const request = client.models.generateContent({
      model: DEFAULT_MODEL,
      contents: prompt,
      config: {
        temperature: 0.2,
        ...(systemInstruction ? { systemInstruction } : {}),
      },
    });

    const timeoutPromise = new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error('Gemini request timed out')), timeoutMs);
    });

    const response = await Promise.race([request, timeoutPromise]);
    const text = response?.text?.trim();
    return text || null;
  } catch (err) {
    console.warn('Gemini fallback triggered:', err?.message || err);
    return null;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export function buildTemplateCommentary(ball) {
  const overDisplay = `${Math.max(0, ball.over - 1)}.${ball.ball}`;
  const bowler = ball.bowler || 'The bowler';
  const batsman = ball.batsman || 'The batter';

  if (ball.is_wicket) {
    return `${overDisplay} WICKET! ${bowler} dismisses ${batsman}. Big breakthrough!`;
  }
  if (ball.extra_type === 'WD') {
    const total = (ball.runs || 0) + (ball.extras || 1);
    return `${overDisplay} Wide ball by ${bowler}; ${total} extra run${total === 1 ? '' : 's'} added.`;
  }
  if (ball.extra_type === 'NB') {
    const total = (ball.runs || 0) + (ball.extras || 1);
    return `${overDisplay} No-ball from ${bowler}! ${batsman} picks up ${total} total run${total === 1 ? '' : 's'}.`;
  }
  if (ball.extra_type === 'LB') {
    return `${overDisplay} Leg bye off ${batsman} against ${bowler}; ${ball.extras || 1} run added.`;
  }
  if (ball.runs === 6) {
    return `${overDisplay} SIX! ${batsman} launches ${bowler} cleanly over the ropes!`;
  }
  if (ball.runs === 4) {
    return `${overDisplay} FOUR! Crisp boundary from ${batsman} off ${bowler}.`;
  }
  if (ball.runs === 0) {
    return `${overDisplay} Dot ball — tidy delivery from ${bowler} to ${batsman}.`;
  }
  return `${overDisplay} ${batsman} takes ${ball.runs} run${ball.runs === 1 ? '' : 's'} off ${bowler}.`;
}

export async function generateBallCommentary(ball) {
  const ballFact = {
    seq: ball.seq,
    innings: ball.innings,
    over: ball.over,
    ball: ball.ball,
    runs: ball.runs,
    extras: ball.extras,
    extra_type: ball.extra_type,
    is_legal: Boolean(ball.is_legal),
    is_wicket: Boolean(ball.is_wicket),
    batsman: ball.batsman,
    bowler: ball.bowler,
  };

  const aiLine = await generateWithTimeout(
    `Write exactly one energetic cricket commentary sentence (max 18 words) describing this ball.\nBALL_JSON:\n${JSON.stringify(ballFact)}`,
    {
      timeoutMs: 4500,
      systemInstruction:
        'You are a concise cricket commentator. Use ONLY facts explicitly present in BALL_JSON. Never invent speeds, dismissal types, shot names, stadiums, player stats, or match totals not in BALL_JSON. Output plain text only.',
    }
  );

  if (!aiLine) return buildTemplateCommentary(ball);
  // Keep commentary strictly single-line and compact
  return aiLine.replace(/\s+/g, ' ').replace(/^["']|["']$/g, '').slice(0, 180);
}

const TOXIC_PATTERNS = [
  /\b(fuck|fucking|fucked|motherfucker|shit|bullshit|bitch|asshole|bastard|dickhead|cunt|slut|whore|prick)\b/i,
  /\b(idiot|moron|stupid\s+(?:loser|idiot|fool)|loser\s+die|go\s+die|kill\s+yourself|kys)\b/i,
  /\b(nigger|nigga|faggot|fag|retard|retarded|chink|paki|kike|spic)\b/i,
  /\b(i\s+will\s+kill\s+you|hate\s+all\s+\w+|scam\s+link|buy\s+crypto\s+now)\b/i,
];

function checkKeywordModeration(text) {
  for (const pattern of TOXIC_PATTERNS) {
    if (pattern.test(text)) {
      return {
        allowed: false,
        reason: 'Message contains abusive, hateful, or inappropriate language.',
      };
    }
  }
  return { allowed: true, reason: null };
}

export async function moderateChatMessage(text) {
  // Always apply deterministic keyword guardrail first for zero-latency safety & consistent offline behavior.
  const keywordResult = checkKeywordModeration(text);
  if (!keywordResult.allowed) {
    return keywordResult;
  }

  const aiVerdict = await generateWithTimeout(
    `Classify this live cricket fan chat message for moderation.\nRespond with ONLY "ALLOW" if respectful/harmless sports banter, or "BLOCK: <short reason>" if abusive, toxic, hateful, harassing, threatening, or spam.\nMESSAGE:\n${JSON.stringify(text)}`,
    {
      timeoutMs: 3500,
      systemInstruction:
        'You are a strict chat moderator for a live family-friendly cricket app. Benign cricket hype like "smash a six!", "what a wicket!", or "destroy that delivery" must be ALLOWED. Abuse, slurs, harassment, threats, or hate speech must be BLOCKED.',
    }
  );

  if (!aiVerdict) {
    return { allowed: true, reason: null };
  }

  if (/^BLOCK\b/i.test(aiVerdict)) {
    const reason = aiVerdict.replace(/^BLOCK\s*:?\s*/i, '').trim() || 'Flagged as inappropriate by moderation.';
    return { allowed: false, reason };
  }

  return { allowed: true, reason: null };
}

export function buildDeterministicAnswer(stats, rawQuestion) {
  const q = (rawQuestion || '').toLowerCase();
  const sb = stats.scoreboard;

  if (!sb || stats.total_balls_recorded === 0) {
    return 'No balls have been recorded for this match yet, so I cannot answer match-stat questions yet.';
  }

  const refusesOutOfScope =
    /\b(weather|rain|temperature|humidity|pitch|toss|umpire|referee|stadium|venue|city|crowd|capacity|ticket|salary|net\s+worth|wife|age|birthday|world\s+cup\s+history|head[\s-]to[\s-]head|who\s+will\s+win|predict|odds|bet|forecast|next\s+ball|next\s+match|coach|captain)\b/i;
  if (refusesOutOfScope.test(q)) {
    return 'I cannot answer that because that information is not available in the stored match data. I can only report recorded scores, overs, run rate, extras, batters, bowlers, and recent deliveries.';
  }

  if (/\b(top\s+scorer|highest\s+scorer|most\s+runs|leading\s+batter|leading\s+batsman|best\s+batter|best\s+batsman)\b/i.test(q)) {
    if (!stats.top_scorer) return 'No batting run data is available yet.';
    const p = stats.top_scorer;
    return `${p.name} is the top scorer in the current innings with ${p.runs} runs off ${p.balls} ball${p.balls === 1 ? '' : 's'} (${p.fours} fours, ${p.sixes} sixes).`;
  }

  if (/\b(top\s+wicket|most\s+wickets|leading\s+bowler|best\s+bowler|wicket[\s-]?taker)\b/i.test(q)) {
    if (!stats.top_wicket_taker || stats.top_wicket_taker.wickets === 0) {
      return `No wickets have fallen yet in innings ${sb.innings}.`;
    }
    const b = stats.top_wicket_taker;
    return `${b.name} is the top wicket-taker in the current innings with ${b.wickets} wicket${b.wickets === 1 ? '' : 's'} for ${b.runs_conceded} runs (${b.overs} overs).`;
  }

  if (/\b(run\s*rate|crr|scoring\s+rate)\b/i.test(q)) {
    return `The current run rate for ${sb.batting_team} is ${sb.run_rate} runs per over (${sb.runs}/${sb.wickets} in ${sb.overs} overs).`;
  }

  if (/\b(extra|extras|wide|wides|no[\s-]?ball|no[\s-]?balls|leg\s*bye|byes)\b/i.test(q)) {
    const ex = stats.extras_breakdown;
    return `Extras in innings ${sb.innings}: ${ex.total} total (${ex.wides} wide${ex.wides === 1 ? '' : 's'}, ${ex.no_balls} no-ball${ex.no_balls === 1 ? '' : 's'}, ${ex.leg_byes} leg bye${ex.leg_byes === 1 ? '' : 's'}).`;
  }

  if (/\b(six|sixes|6s|four|fours|4s|boundar)\b/i.test(q)) {
    return `In innings ${sb.innings}, ${sb.batting_team} has hit ${stats.boundaries.fours} four${stats.boundaries.fours === 1 ? '' : 's'} and ${stats.boundaries.sixes} six${stats.boundaries.sixes === 1 ? '' : 'es'}.`;
  }

  if (/\b(last\s+ball|latest\s+ball|recent\s+ball|previous\s+ball|what\s+just\s+happened)\b/i.test(q)) {
    const last = stats.recent_balls[stats.recent_balls.length - 1];
    if (!last) return 'No deliveries recorded yet.';
    const outcome = last.is_wicket
      ? 'WICKET'
      : last.extra_type
        ? `${last.extra_type} (${last.runs + last.extras} total)`
        : `${last.runs} run${last.runs === 1 ? '' : 's'}`;
    return `Latest ball (#${last.seq}, ${Math.max(0, last.over - 1)}.${last.ball}): ${last.bowler} to ${last.batsman} — ${outcome}.`;
  }

  if (/\b(wickets?|out|dismiss)\b/i.test(q)) {
    return `${sb.batting_team} has lost ${sb.wickets} wicket${sb.wickets === 1 ? '' : 's'} so far in innings ${sb.innings} (${sb.runs}/${sb.wickets} in ${sb.overs} overs).`;
  }

  if (/\b(overs?|balls?\s+bowled|legal\s+balls)\b/i.test(q)) {
    return `${sb.overs} legal overs (${sb.legal_balls} legal balls) have been bowled in innings ${sb.innings}. Current score is ${sb.batting_team} ${sb.runs}/${sb.wickets}.`;
  }

  if (/\b(score|total|runs?|summary|status|who\s+is\s+playing|batting|bowling|match)\b/i.test(q)) {
    const topBatter = stats.top_scorer
      ? ` Top scorer: ${stats.top_scorer.name} (${stats.top_scorer.runs} off ${stats.top_scorer.balls}).`
      : '';
    const topBowler =
      stats.top_wicket_taker && stats.top_wicket_taker.wickets > 0
        ? ` Top wicket-taker: ${stats.top_wicket_taker.name} (${stats.top_wicket_taker.wickets}/${stats.top_wicket_taker.runs_conceded}).`
        : '';
    return `${stats.match.title} — Innings ${sb.innings}: ${sb.batting_team} ${sb.runs}/${sb.wickets} in ${sb.overs} overs (RR ${sb.run_rate}, Extras ${sb.extras}).${topBatter}${topBowler}`;
  }

  return 'I can only answer questions supported by the stored match data (score, wickets, overs, run rate, boundaries, extras, top scorer, top wicket-taker, and recent balls). Please ask about one of those facts.';
}

export async function answerMatchQuestion(stats, question) {
  const aiAnswer = await generateWithTimeout(
    `QUESTION: ${question}\n\nMATCH_DATA:\n${JSON.stringify(stats)}`,
    {
      timeoutMs: 6000,
      systemInstruction:
        'You are the grounded analyst for Krikbuzz Live. Answer the user QUESTION using ONLY facts and numbers explicitly present in MATCH_DATA JSON. NEVER invent, guess, extrapolate, or add outside cricket knowledge (no weather, toss, venue, pitch, player career stats, or future predictions). If MATCH_DATA does not contain the answer, politely refuse and state that the stored match data does not include that information. Keep answers concise (1-3 sentences).',
    }
  );

  if (!aiAnswer) {
    return buildDeterministicAnswer(stats, question);
  }
  return aiAnswer;
}
