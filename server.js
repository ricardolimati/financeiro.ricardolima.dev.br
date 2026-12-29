require('dotenv').config();

const path = require('path');
const express = require('express');
const cookieParser = require('cookie-parser');
const { initSchema } = require('./src/db');
const { requireAuth } = require('./src/auth');

const authRoutes = require('./src/routes/auth');
const transactionsRoutes = require('./src/routes/transactions');
const importRoutes = require('./src/routes/import');
const boxesRoutes = require('./src/routes/boxes');
const distributionsRoutes = require('./src/routes/distributions');
const reportsRoutes = require('./src/routes/reports');

const app = express();
const PORT = Number(process.env.PORT || 3002);

app.disable('x-powered-by');
app.use(express.json({ limit: '1mb' }));
app.use(cookieParser());

app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Referrer-Policy', 'no-referrer-when-downgrade');
  next();
});

app.use('/api/auth', authRoutes);

app.use('/api', requireAuth);
app.use('/api/transactions', transactionsRoutes);
app.use('/api/import', importRoutes);
app.use('/api/boxes', boxesRoutes);
app.use('/api/distributions', distributionsRoutes);
app.use('/api/reports', reportsRoutes);

app.get('/api/health', (req, res) => res.json({ ok: true }));

const publicDir = path.join(__dirname, 'public');
app.use(express.static(publicDir));

app.get('/login', (req, res) => {
  res.sendFile(path.join(publicDir, 'login.html'));
});

app.get(['/', '/app', '/dashboard', '/importar', '/caixinhas', '/distribuir', '/relatorios'], (req, res) => {
  res.sendFile(path.join(publicDir, 'index.html'));
});

app.use('/api', (req, res) => res.status(404).json({ error: 'Endpoint não encontrado' }));

app.use((err, req, res, next) => {
  console.error('[ERRO]', err.message);
  res.status(err.status || 500).json({ error: err.status ? err.message : 'Erro interno do servidor' });
});

async function start() {
  try {
    await initSchema();
    console.log('Schema do banco verificado/criado.');

    if (!process.env.JWT_SECRET) console.warn('[AVISO] JWT_SECRET não definido — usando valor padrão (defina em .env)');
    if (!process.env.ADMIN_PASS) console.warn('[AVISO] ADMIN_PASS não definido');

    app.listen(PORT, () => {
      console.log(`Sistema Financeiro rodando em http://localhost:${PORT}`);
    });
  } catch (err) {
    console.error('Falha ao iniciar:', err);
    process.exit(1);
  }
}

start();
