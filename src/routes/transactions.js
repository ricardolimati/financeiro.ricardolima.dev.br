const express = require('express');
const { query, toNumber } = require('../db');

const router = express.Router();

function validPeriod(req, res) {
  const start = req.query.start;
  const end = req.query.end;
  if (!start || !end || !/^\d{4}-\d{2}-\d{2}$/.test(start) || !/^\d{4}-\d{2}-\d{2}$/.test(end)) {
    res.status(400).json({ error: 'Parâmetros start e end obrigatórios (YYYY-MM-DD)' });
    return null;
  }
  if (start > end) {
    res.status(400).json({ error: 'Período inválido: start após end' });
    return null;
  }
  return { start, end };
}

router.get('/summary', async (req, res, next) => {
  try {
    const period = validPeriod(req, res);
    if (!period) return;
    const { start, end } = period;

    const sums = await query(
      `SELECT
         COALESCE(SUM(amount) FILTER (WHERE type = 'receita'), 0) AS receitas,
         COALESCE(SUM(amount) FILTER (WHERE type = 'despesa'), 0) AS despesas
       FROM transactions
       WHERE date BETWEEN $1 AND $2`,
      [start, end]
    );
    const receitas = toNumber(sums.rows[0].receitas);
    const despesas = toNumber(sums.rows[0].despesas);
    const lucro = Math.round((receitas + despesas) * 100) / 100;

    const dist = await query(
      `SELECT COALESCE(SUM(total_profit_distributed), 0) AS distribuido
       FROM profit_distributions
       WHERE period_start >= $1 AND period_end <= $2`,
      [start, end]
    );
    const distribuido = toNumber(dist.rows[0].distribuido);
    const pendente = Math.round((lucro - distribuido) * 100) / 100;

    const platforms = await query(
      `SELECT COALESCE(platform, 'Sem plataforma') AS name,
              COUNT(*)::int AS count,
              SUM(amount) AS total
       FROM transactions
       WHERE type = 'receita' AND date BETWEEN $1 AND $2
       GROUP BY 1 ORDER BY SUM(amount) DESC`,
      [start, end]
    );

    const categories = await query(
      `SELECT category AS name, COUNT(*)::int AS count, SUM(amount) AS total
       FROM transactions
       WHERE type = 'despesa' AND date BETWEEN $1 AND $2
       GROUP BY 1 ORDER BY SUM(amount) ASC`,
      [start, end]
    );

    const boxes = await query(
      `SELECT b.id, b.name, b.slug, b.color, b.icon, b.default_percentage, b.target_amount, b.is_active,
              COALESCE((
                SELECT SUM(CASE WHEN m.type IN ('saldo_inicial', 'entrada', 'transferencia_entrada') THEN m.amount
                                WHEN m.type IN ('saida', 'transferencia_saida') THEN -m.amount END)
                FROM box_movements m WHERE m.box_id = b.id
              ), 0) AS balance
       FROM boxes b
       WHERE b.is_active = TRUE
       ORDER BY b.id`
    );

    const saldoTotal = boxes.rows.reduce((acc, b) => acc + toNumber(b.balance), 0);

    const recent = await query(
      `SELECT id, date, type, category, platform, description, amount
       FROM transactions
       WHERE date BETWEEN $1 AND $2
       ORDER BY date DESC, id DESC
       LIMIT 12`,
      [start, end]
    );

    res.json({
      period: { start, end },
      receitas: Math.round(receitas * 100) / 100,
      despesas: Math.round(despesas * 100) / 100,
      lucro,
      distribuido: Math.round(distribuido * 100) / 100,
      pendente,
      saldo_caixinhas: Math.round(saldoTotal * 100) / 100,
      platforms: platforms.rows.map((r) => ({ name: r.name, count: r.count, total: toNumber(r.total) })),
      categories: categories.rows.map((r) => ({ name: r.name, count: r.count, total: toNumber(r.total) })),
      boxes: boxes.rows.map((r) => ({
        id: r.id,
        name: r.name,
        slug: r.slug,
        color: r.color,
        icon: r.icon,
        default_percentage: toNumber(r.default_percentage),
        target_amount: r.target_amount === null ? null : toNumber(r.target_amount),
        balance: toNumber(r.balance),
      })),
      recent: recent.rows.map((r) => ({ ...r, amount: toNumber(r.amount) })),
    });
  } catch (err) {
    next(err);
  }
});

router.get('/transactions', async (req, res, next) => {
  try {
    const period = validPeriod(req, res);
    if (!period) return;
    const { start, end } = period;
    const limit = Math.min(Number(req.query.limit) || 200, 1000);

    const result = await query(
      `SELECT id, date, type, category, platform, description, rides_count, quantity_raw, amount
       FROM transactions
       WHERE date BETWEEN $1 AND $2
       ORDER BY date DESC, id DESC
       LIMIT $3`,
      [start, end, limit]
    );
    res.json({
      transactions: result.rows.map((r) => ({ ...r, amount: toNumber(r.amount) })),
    });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
