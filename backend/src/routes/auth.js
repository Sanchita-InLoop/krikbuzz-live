import { Router } from 'express';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import db from '../db.js';
import { getJwtSecret } from '../middleware/auth.js';

const router = Router();

const findUserByEmail = db.prepare(`
  SELECT id, email, password_hash, name, role, created_at
  FROM users
  WHERE email = ?
`);

const insertUser = db.prepare(`
  INSERT INTO users (email, password_hash, name, role)
  VALUES (@email, @password_hash, @name, 'fan')
`);

const findPublicUserById = db.prepare(`
  SELECT id, email, name, role, created_at
  FROM users
  WHERE id = ?
`);

function signToken(user) {
  return jwt.sign({ sub: user.id, role: user.role }, getJwtSecret(), {
    expiresIn: '7d',
  });
}

router.post('/signup', async (req, res, next) => {
  try {
    const { email, password, name } = req.body ?? {};

    if (
      typeof email !== 'string' ||
      typeof password !== 'string' ||
      typeof name !== 'string'
    ) {
      return res
        .status(400)
        .json({ error: 'email, password, and name are required' });
    }

    const normalizedEmail = email.trim().toLowerCase();
    const trimmedName = name.trim();

    if (!normalizedEmail || !normalizedEmail.includes('@')) {
      return res.status(400).json({ error: 'Valid email is required' });
    }
    if (!trimmedName) {
      return res.status(400).json({ error: 'Name is required' });
    }
    if (password.length < 6) {
      return res
        .status(400)
        .json({ error: 'Password must be at least 6 characters' });
    }

    const existing = findUserByEmail.get(normalizedEmail);
    if (existing) {
      return res.status(409).json({ error: 'Email is already registered' });
    }

    const passwordHash = await bcrypt.hash(password, 10);
    const result = insertUser.run({
      email: normalizedEmail,
      password_hash: passwordHash,
      name: trimmedName,
    });

    const user = findPublicUserById.get(result.lastInsertRowid);
    const token = signToken(user);

    return res.status(201).json({ token, user });
  } catch (err) {
    if (err?.code === 'SQLITE_CONSTRAINT_UNIQUE') {
      return res.status(409).json({ error: 'Email is already registered' });
    }
    return next(err);
  }
});

router.post('/login', async (req, res, next) => {
  try {
    const { email, password } = req.body ?? {};

    if (typeof email !== 'string' || typeof password !== 'string') {
      return res
        .status(400)
        .json({ error: 'email and password are required' });
    }

    const normalizedEmail = email.trim().toLowerCase();
    if (!normalizedEmail || !password) {
      return res
        .status(400)
        .json({ error: 'email and password are required' });
    }

    const record = findUserByEmail.get(normalizedEmail);
    if (!record) {
      return res.status(401).json({ error: 'Invalid email or password' });
    }

    const valid = await bcrypt.compare(password, record.password_hash);
    if (!valid) {
      return res.status(401).json({ error: 'Invalid email or password' });
    }

    const user = {
      id: record.id,
      email: record.email,
      name: record.name,
      role: record.role,
      created_at: record.created_at,
    };
    const token = signToken(user);

    return res.status(200).json({ token, user });
  } catch (err) {
    return next(err);
  }
});

export default router;
