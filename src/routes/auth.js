const express = require('express');
const { signToken, setAuthCookie, clearAuthCookie, timingSafeEqualStr } = require('../auth');

const router = express.Router();

router.post('/login', (req, res) => {
  const { user, pass } = req.body || {};
  const adminUser = process.env.ADMIN_USER || 'admin';
  const adminPass = process.env.ADMIN_PASS || '';

  if (!timingSafeEqualStr(user || '', adminUser) || !timingSafeEqualStr(pass || '', adminPass)) {
    return res.status(401).json({ error: 'Usuário ou senha inválidos' });
  }

  setAuthCookie(res, signToken({ user: adminUser }));
  res.json({ ok: true, user: adminUser });
});

router.post('/logout', (req, res) => {
  clearAuthCookie(res);
  res.json({ ok: true });
});

router.get('/me', (req, res) => {
  const token = req.cookies && req.cookies.token;
  if (!token) return res.status(401).json({ error: 'Não autenticado' });
  try {
    const jwt = require('jsonwebtoken');
    const payload = jwt.verify(token, process.env.JWT_SECRET || 'dev-secret');
    res.json({ user: payload.user });
  } catch {
    res.status(401).json({ error: 'Sessão expirada' });
  }
});

module.exports = router;
