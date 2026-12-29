const express = require('express');
const { query, withTransaction, toNumber } = require('../db');

const router = express.Router();

function round2(n) {
  return Math.round(n * 100) / 100;
}

router.get('/status', async (req, res, next) => {
  try {
    const start = req.query.start;
    const end = req.query.end;
    if (!start || !end || !/^\d{4}-\d{2}-\d{2}$/.test(start) || !/^\d{4}-\d{2}-\d{2}$/.test(end)) {
      return res.status(400).json({ error: 'Parâmetros start e end obrigatórios (YYYY-MM-DD)' });
    }

    const sums = await query(
      `SELECT
         COALESCE(SUM(amount) FILTER (WHERE type = 'receita'), 0) AS receitas,
         COALESCE(SUM(amount) FILTER (WHERE type = 'despesa'), 0) AS despesas
       FROM transactions WHERE date BETWEEN $1 AND $2`,
      [start, end]
    );
    const receitas = toNumber(sums.rows[0].receitas);
    const despesas = toNumber(sums.rows[0].despesas);
    const lucro = round2(receitas + despesas);

    const dist = await query(
      `SELECT COALESCE(SUM(total_profit_distributed), 0) AS distribuido,
              COUNT(*)::int AS count
       FROM profit_distributions
       WHERE period_start >= $1 AND period_end <= $2`,
      [start, end]
    );
    const distribuido = toNumber(dist.rows[0].distribuido);
    const pendente = round2(lucro - distribuido);

    const already = await query(
      `SELECT id, total_profit_distributed, created_at
       FROM profit_distributions
       WHERE period_start = $1 AND period_end = $2`,
      [start, end]
    );

    const boxes = await query(
      `SELECT b.id, b.name, b.color, b.icon, b.default_percentage,
              COALESCE((
                SELECT SUM(CASE WHEN m.type IN ('saldo_inicial','entrada','transferencia_entrada') THEN m.amount
                                WHEN m.type IN ('saida','transferencia_saida') THEN -m.amount END)
                FROM box_movements m WHERE m.box_id = b.id
              ), 0) AS balance
       FROM boxes b WHERE b.is_active = TRUE ORDER BY b.id`
    );

    res.json({
      period: { start, end },
      receitas: round2(receitas),
      despesas: round2(despesas),
      lucro,
      distribuido: round2(distribuido),
      pendente,
      distribution_count: dist.rows[0].count,
      already_distributed: already.rows.length > 0,
      distribution: already.rows[0] || null,
      boxes: boxes.rows.map((b) => ({
        id: b.id,
        name: b.name,
        color: b.color,
        icon: b.icon,
        default_percentage: toNumber(b.default_percentage),
        balance: toNumber(b.balance),
      })),
    });
  } catch (err) {
    next(err);
  }
});

router.post('/', async (req, res, next) => {
  try {
    const { period_start, period_end, mode, items } = req.body || {};

    if (!period_start || !period_end || !/^\d{4}-\d{2}-\d{2}$/.test(period_start) || !/^\d{4}-\d{2}-\d{2}$/.test(period_end)) {
      return res.status(400).json({ error: 'Período obrigatório (YYYY-MM-DD)' });
    }
    if (period_start > period_end) return res.status(400).json({ error: 'Período inválido' });
    if (mode !== 'percent' && mode !== 'value') return res.status(400).json({ error: 'Modo inválido (percent ou value)' });
    if (!Array.isArray(items) || items.length === 0) return res.status(400).json({ error: 'Nenhuma caixinha informada' });

    const result = await withTransaction(async (client) => {
      const dup = await client.query(
        'SELECT id FROM profit_distributions WHERE period_start = $1 AND period_end = $2 FOR UPDATE',
        [period_start, period_end]
      );
      if (dup.rows.length > 0) {
        throw Object.assign(new Error('Este período já foi distribuído anteriormente'), { status: 409 });
      }

      const sums = await client.query(
        `SELECT
           COALESCE(SUM(amount) FILTER (WHERE type = 'receita'), 0) AS receitas,
           COALESCE(SUM(amount) FILTER (WHERE type = 'despesa'), 0) AS despesas
         FROM transactions WHERE date BETWEEN $1 AND $2`,
        [period_start, period_end]
      );
      const lucro = round2(toNumber(sums.rows[0].receitas) + toNumber(sums.rows[0].despesas));

      const dist = await client.query(
        `SELECT COALESCE(SUM(total_profit_distributed), 0) AS distribuido
         FROM profit_distributions WHERE period_start >= $1 AND period_end <= $2`,
        [period_start, period_end]
      );
      const pendente = round2(lucro - toNumber(dist.rows[0].distribuido));

      if (pendente <= 0) {
        throw Object.assign(
          new Error(
            pendente === 0
              ? 'Não há lucro pendente de distribuição neste período'
              : `Lucro negativo neste período (R$ ${pendente.toFixed(2)}) — nada a distribuir`
          ),
          { status: 400 }
        );
      }

      const boxIds = items.map((it) => Number(it.box_id));
      const boxes = await client.query(
        'SELECT id, name FROM boxes WHERE id = ANY($1::int[]) AND is_active = TRUE',
        [boxIds]
      );
      if (boxes.rows.length !== items.length) {
        throw Object.assign(new Error('Uma ou mais caixinhas inválidas'), { status: 400 });
      }

      let allocations = [];
      if (mode === 'percent') {
        const totalPct = items.reduce((a, it) => a + (Number(it.percentage) || 0), 0);
        if (Math.abs(totalPct - 100) > 0.01) {
          throw Object.assign(
            new Error(`A soma dos percentuais deve ser 100% (atual: ${totalPct.toFixed(2)}%)`),
            { status: 400 }
          );
        }
        allocations = items.map((it) => ({
          box_id: Number(it.box_id),
          percentage: Number(it.percentage),
          amount: round2((pendente * Number(it.percentage)) / 100),
        }));
        const sum = round2(allocations.reduce((a, al) => a + al.amount, 0));
        const diff = round2(pendente - sum);
        if (Math.abs(diff) >= 0.01) {
          allocations[0].amount = round2(allocations[0].amount + diff);
        }
      } else {
        allocations = items.map((it) => ({
          box_id: Number(it.box_id),
          percentage: null,
          amount: round2(Number(it.amount) || 0),
        }));
        if (allocations.some((al) => al.amount <= 0)) {
          throw Object.assign(new Error('Todos os valores devem ser maiores que zero'), { status: 400 });
        }
        const sum = round2(allocations.reduce((a, al) => a + al.amount, 0));
        if (Math.abs(sum - pendente) > 0.01) {
          throw Object.assign(
            new Error(
              `A soma dos valores (R$ ${sum.toFixed(2)}) deve ser igual ao lucro pendente (R$ ${pendente.toFixed(2)})`
            ),
            { status: 400 }
          );
        }
      }

      const inserted = await client.query(
        `INSERT INTO profit_distributions (period_start, period_end, total_profit_distributed)
         VALUES ($1, $2, $3) RETURNING id`,
        [period_start, period_end, pendente.toFixed(2)]
      );
      const distributionId = inserted.rows[0].id;
      const refPeriod = period_end.slice(0, 7);

      for (const al of allocations) {
        await client.query(
          `INSERT INTO distribution_items (distribution_id, box_id, amount, percentage)
           VALUES ($1, $2, $3, $4)`,
          [distributionId, al.box_id, al.amount.toFixed(2), al.percentage]
        );
        await client.query(
          `INSERT INTO box_movements (box_id, type, amount, date, description, reference_period, distribution_id)
           VALUES ($1, 'entrada', $2, $3, $4, $5, $6)`,
          [
            al.box_id,
            al.amount.toFixed(2),
            period_end,
            `Distribuição de lucro ${period_start} a ${period_end}`,
            refPeriod,
            distributionId,
          ]
        );
      }

      return { distribution_id: distributionId, total: pendente, allocations };
    });

    res.status(201).json(result);
  } catch (err) {
    if (err.status) return res.status(err.status).json({ error: err.message });
    next(err);
  }
});

router.get('/', async (req, res, next) => {
  try {
    const result = await query(
      `SELECT d.id, d.period_start, d.period_end, d.total_profit_distributed, d.created_at,
              COALESCE(json_agg(
                json_build_object('box_id', i.box_id, 'box_name', b.name, 'amount', i.amount, 'percentage', i.percentage)
                ORDER BY i.id
              ) FILTER (WHERE i.id IS NOT NULL), '[]') AS items
       FROM profit_distributions d
       LEFT JOIN distribution_items i ON i.distribution_id = d.id
       LEFT JOIN boxes b ON b.id = i.box_id
       GROUP BY d.id
       ORDER BY d.period_end DESC, d.id DESC
       LIMIT 60`
    );
    res.json({
      distributions: result.rows.map((d) => ({
        ...d,
        total_profit_distributed: toNumber(d.total_profit_distributed),
        items: (d.items || []).map((it) => ({ ...it, amount: toNumber(it.amount), percentage: it.percentage === null ? null : toNumber(it.percentage) })),
      })),
    });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
