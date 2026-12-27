import { Router } from 'express';
import db from '../db.js';
import { requireAuth } from '../middleware/auth.js';
import { moderateChatMessage } from '../services/ai.js';
import { broadcast } from '../services/wsHub.js';

const router = Router();

const RATE_LIMIT_MAX = 5;
const RATE_LIMIT_WINDOW_MS = 10_000;

// Map<userId, number[]> timestamps of recent requests
const userMessageTimestamps = new Map();

const findMatchStmt = db.prepare('SELECT id FROM matches WHERE id = ?');

const getRecentChatStmt = db.prepare(`
  SELECT id, match_id, user_id, user_name, text, created_at
  FROM chat_messages
  WHERE match_id = ?
  ORDER BY id DESC
  LIMIT ?
`);

const insertChatStmt = db.prepare(`
  INSERT INTO chat_messages (match_id, user_id, user_name, text)
  VALUES (@match_id, @user_id, @user_name, @text)
`);

const getChatByIdStmt = db.prepare(`
  SELECT id, match_id, user_id, user_name, text, created_at
  FROM chat_messages
  WHERE id = ?
`);

function checkRateLimit(userId) {
  const now = Date.now();
  const cutoff = now - RATE_LIMIT_WINDOW_MS;
  const recent = (userMessageTimestamps.get(userId) || []).filter((ts) => ts > cutoff);

  if (recent.length >= RATE_LIMIT_MAX) {
    const oldest = recent[0];
    const retryAfterMs = Math.max(0, RATE_LIMIT_WINDOW_MS - (now - oldest));
    userMessageTimestamps.set(userId, recent);
    return { allowed: false, retryAfterMs };
  }

  recent.push(now);
  userMessageTimestamps.set(userId, recent);
  return { allowed: true, retryAfterMs: 0 };
}

router.get('/:id/chat', (req, res) => {
  const match = findMatchStmt.get(req.params.id);
  if (!match) {
    return res.status(404).json({ error: 'Match not found' });
  }

  const limitRaw = Number.parseInt(req.query.limit ?? '60', 10);
  const limit = Number.isFinite(limitRaw) && limitRaw > 0 ? Math.min(limitRaw, 200) : 60;

  const messages = getRecentChatStmt.all(match.id, limit).reverse();
  return res.json({ messages });
});

router.post('/:id/chat', requireAuth, async (req, res, next) => {
  try {
    const match = findMatchStmt.get(req.params.id);
    if (!match) {
      return res.status(404).json({ error: 'Match not found' });
    }

    const rawText = typeof req.body?.text === 'string' ? req.body.text.trim() : '';
    if (!rawText) {
      return res.status(400).json({ error: 'Message text is required' });
    }
    if (rawText.length > 500) {
      return res.status(400).json({ error: 'Message must be 500 characters or fewer' });
    }

    const rate = checkRateLimit(req.user.id);
    if (!rate.allowed) {
      return res.status(429).json({
        error: 'Rate limit exceeded: max 5 messages per 10 seconds.',
        retry_after_ms: rate.retryAfterMs,
      });
    }

    const moderation = await moderateChatMessage(rawText);
    if (!moderation.allowed) {
      return res.status(422).json({
        error: 'Message blocked by moderation.',
        reason: moderation.reason || 'Inappropriate content detected.',
      });
    }

    const result = insertChatStmt.run({
      match_id: match.id,
      user_id: req.user.id,
      user_name: req.user.name,
      text: rawText,
    });

    const message = getChatByIdStmt.get(result.lastInsertRowid);
    broadcast(match.id, {
      type: 'chat',
      matchId: match.id,
      message,
    });

    return res.status(201).json({ message });
  } catch (err) {
    return next(err);
  }
});

export default router;
