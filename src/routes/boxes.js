const express = require('express');
const crypto = require('crypto');
const { query, withTransaction, toNumber } = require('../db');

const router = express.Router();

const ALLOWED_MOVEMENT_TYPES = ['saldo_inicial', 'entrada', 'saida'];

async function getBoxWithBalance(boxId) {
  const result = await query(
    `SELECT b.id, b.name, b.slug, b.target_amount, b.default_percentage, b.color, b.icon, b.is_active,
            COALESCE((
              SELECT SUM(CASE WHEN m.type IN ('saldo_inicial', 'entrada', 'transferencia_entrada') THEN m.amount
                              WHEN m.type IN ('saida', 'transferencia_saida') THEN -m.amount END)
              FROM box_movements m WHERE m.box_id = b.id
            ), 0) AS balance
     FROM boxes b WHERE b.id = $1`,
    [boxId]
  );
  if (!result.rows[0]) return null;
  const b = result.rows[0];
  return {
    ...b,
    target_amount: b.target_amount === null ? null : toNumber(b.target_amount),
    default_percentage: toNumber(b.default_percentage),
    balance: toNumber(b.balance),
  };
}

router.get('/', async (req, res, next) => {
  try {
    const includeInactive = req.query.include_inactive === '1';
    const result = await query(
      `SELECT b.id, b.name, b.slug, b.target_amount, b.default_percentage, b.color, b.icon, b.is_active,
              COALESCE((
                SELECT SUM(CASE WHEN m.type IN ('saldo_inicial', 'entrada', 'transferencia_entrada') THEN m.amount
                                WHEN m.type IN ('saida', 'transferencia_saida') THEN -m.amount END)
                FROM box_movements m WHERE m.box_id = b.id
              ), 0) AS balance
       FROM boxes b
       WHERE $1 OR b.is_active = TRUE
       ORDER BY b.id`,
      [includeInactive]
    );
    res.json({
      boxes: result.rows.map((b) => ({
        ...b,
        target_amount: b.target_amount === null ? null : toNumber(b.target_amount),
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
    const { name, color, icon, default_percentage, target_amount } = req.body || {};
    if (!name || !String(name).trim()) return res.status(400).json({ error: 'Nome obrigatório' });

    const slug = String(name)
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/(^-|-$)/g, '');

    const result = await query(
      `INSERT INTO boxes (name, slug, default_percentage, color, icon, target_amount)
       VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
      [
        String(name).trim(),
        slug,
        Number(default_percentage) || 0,
        color || '#4f46e5',
        icon || '📦',
        target_amount != null && target_amount !== '' ? Number(target_amount) : null,
      ]
    );
    res.status(201).json(await getBoxWithBalance(result.rows[0].id));
  } catch (err) {
    if (err.code === '23505') return res.status(409).json({ error: 'Já existe uma caixinha com esse nome' });
    next(err);
  }
});

router.patch('/:id', async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    const { name, color, icon, default_percentage, target_amount, is_active } = req.body || {};
    const fields = [];
    const values = [];
    let i = 1;

    if (name !== undefined) {
      fields.push(`name = $${i++}`);
      values.push(String(name).trim());
    }
    if (color !== undefined) {
      fields.push(`color = $${i++}`);
      values.push(color);
    }
    if (icon !== undefined) {
      fields.push(`icon = $${i++}`);
      values.push(icon);
    }
    if (default_percentage !== undefined) {
      fields.push(`default_percentage = $${i++}`);
      values.push(Number(default_percentage) || 0);
    }
    if (target_amount !== undefined) {
      fields.push(`target_amount = $${i++}`);
      values.push(target_amount != null && target_amount !== '' ? Number(target_amount) : null);
    }
    if (is_active !== undefined) {
      fields.push(`is_active = $${i++}`);
      values.push(Boolean(is_active));
    }
    if (fields.length === 0) return res.status(400).json({ error: 'Nada para atualizar' });

    values.push(id);
    await query(`UPDATE boxes SET ${fields.join(', ')} WHERE id = $${i}`, values);
    const box = await getBoxWithBalance(id);
    if (!box) return res.status(404).json({ error: 'Caixinha não encontrada' });
    res.json(box);
  } catch (err) {
    next(err);
  }
});

router.post('/percentages', async (req, res, next) => {
  try {
    const items = req.body && req.body.items;
    if (!Array.isArray(items) || items.length === 0) {
      return res.status(400).json({ error: 'Lista de percentuais inválida' });
    }
    const total = items.reduce((acc, it) => acc + (Number(it.percentage) || 0), 0);
    if (Math.abs(total - 100) > 0.01) {
      return res.status(400).json({ error: `A soma dos percentuais deve ser 100% (atual: ${total.toFixed(2)}%)` });
    }

    await withTransaction(async (client) => {
      for (const it of items) {
        await client.query('UPDATE boxes SET default_percentage = $1 WHERE id = $2', [
          Number(it.percentage) || 0,
          Number(it.box_id),
        ]);
      }
    });
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

router.get('/:id/movements', async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    const start = req.query.start;
    const end = req.query.end;

    const clauses = ['m.box_id = $1'];
    const params = [id];
    if (start && /^\d{4}-\d{2}-\d{2}$/.test(start)) {
      params.push(start);
      clauses.push(`m.date >= $${params.length}`);
    }
    if (end && /^\d{4}-\d{2}-\d{2}$/.test(end)) {
      params.push(end);
      clauses.push(`m.date <= $${params.length}`);
    }

    const result = await query(
      `SELECT m.id, m.box_id, m.type, m.amount, m.date, m.description, m.reference_period, m.transfer_group_id,
              m.distribution_id, m.created_at,
              b.name AS box_name,
              ob.name AS other_box_name
       FROM box_movements m
       JOIN boxes b ON b.id = m.box_id
       LEFT JOIN box_movements om ON om.transfer_group_id = m.transfer_group_id AND om.box_id <> m.box_id
       LEFT JOIN boxes ob ON ob.id = om.box_id
       WHERE ${clauses.join(' AND ')}
       ORDER BY m.date DESC, m.id DESC
       LIMIT 500`,
      params
    );

    let balance = 0;
    const ascending = [...result.rows].reverse();
    for (const m of ascending) {
      const signed =
        m.type === 'saida' || m.type === 'transferencia_saida' ? -toNumber(m.amount) : toNumber(m.amount);
      balance += signed;
    }

    res.json({
      movements: result.rows.map((m) => ({
        ...m,
        amount: toNumber(m.amount),
      })),
      balance: Math.round(balance * 100) / 100,
    });
  } catch (err) {
    next(err);
  }
});

router.post('/:id/movements', async (req, res, next) => {
  try {
    const boxId = Number(req.params.id);
    const { type, amount, date, description } = req.body || {};

    if (!ALLOWED_MOVEMENT_TYPES.includes(type)) {
      return res.status(400).json({ error: 'Tipo inválido (use: saldo_inicial, entrada ou saida)' });
    }
    const value = Number(amount);
    if (!Number.isFinite(value) || value <= 0) return res.status(400).json({ error: 'Valor deve ser maior que zero' });
    if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return res.status(400).json({ error: 'Data obrigatória (YYYY-MM-DD)' });

    const result = await withTransaction(async (client) => {
      const box = await client.query('SELECT id, name FROM boxes WHERE id = $1 FOR UPDATE', [boxId]);
      if (!box.rows[0]) throw Object.assign(new Error('Caixinha não encontrada'), { status: 404 });

      const bal = await client.query(
        `SELECT COALESCE(SUM(CASE WHEN type IN ('saldo_inicial','entrada','transferencia_entrada') THEN amount
                                WHEN type IN ('saida','transferencia_saida') THEN -amount END), 0) AS balance
         FROM box_movements WHERE box_id = $1`,
        [boxId]
      );
      const current = toNumber(bal.rows[0].balance);

      if (type === 'saida' && current - value < -0.005) {
        throw Object.assign(
          new Error(
            `Saldo insuficiente na caixinha "${box.rows[0].name}": saldo atual R$ ${current.toFixed(2)}, saída R$ ${value.toFixed(2)}`
          ),
          { status: 400 }
        );
      }

      const refPeriod = date.slice(0, 7);
      const inserted = await client.query(
        `INSERT INTO box_movements (box_id, type, amount, date, description, reference_period)
         VALUES ($1, $2, $3, $4, $5, $6) RETURNING *`,
        [boxId, type, value.toFixed(2), date, description || null, refPeriod]
      );
      return inserted.rows[0];
    });

    res.status(201).json({ movement: { ...result, amount: toNumber(result.amount) }, box: await getBoxWithBalance(boxId) });
  } catch (err) {
    if (err.status) return res.status(err.status).json({ error: err.message });
    next(err);
  }
});

router.post('/transfer', async (req, res, next) => {
  try {
    const { from_box_id, to_box_id, amount, date, description } = req.body || {};
    const fromId = Number(from_box_id);
    const toId = Number(to_box_id);
    const value = Number(amount);

    if (!fromId || !toId || fromId === toId) {
      return res.status(400).json({ error: 'Caixinhas de origem e destino devem ser diferentes' });
    }
    if (!Number.isFinite(value) || value <= 0) return res.status(400).json({ error: 'Valor deve ser maior que zero' });
    if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return res.status(400).json({ error: 'Data obrigatória (YYYY-MM-DD)' });

    const groupId = crypto.randomUUID();
    const refPeriod = date.slice(0, 7);

    await withTransaction(async (client) => {
      const boxes = await client.query(
        'SELECT id, name FROM boxes WHERE id = ANY($1::int[]) ORDER BY id FOR UPDATE',
        [[fromId, toId]]
      );
      if (boxes.rows.length !== 2) throw Object.assign(new Error('Caixinha não encontrada'), { status: 404 });

      const bal = await client.query(
        `SELECT box_id,
                COALESCE(SUM(CASE WHEN type IN ('saldo_inicial','entrada','transferencia_entrada') THEN amount
                                WHEN type IN ('saida','transferencia_saida') THEN -amount END), 0) AS balance
         FROM box_movements WHERE box_id = ANY($1::int[]) GROUP BY box_id`,
        [[fromId, toId]]
      );
      const fromBal = toNumber((bal.rows.find((r) => r.box_id === fromId) || {}).balance);

      if (fromBal - value < -0.005) {
        const fromName = boxes.rows.find((b) => b.id === fromId).name;
        throw Object.assign(
          new Error(
            `Saldo insuficiente na caixinha "${fromName}": saldo atual R$ ${fromBal.toFixed(2)}, transferência R$ ${value.toFixed(2)}`
          ),
          { status: 400 }
        );
      }

      await client.query(
        `INSERT INTO box_movements (box_id, type, amount, date, description, reference_period, transfer_group_id)
         VALUES ($1, 'transferencia_saida', $2, $3, $4, $5, $6)`,
        [fromId, value.toFixed(2), date, description || null, refPeriod, groupId]
      );
      await client.query(
        `INSERT INTO box_movements (box_id, type, amount, date, description, reference_period, transfer_group_id)
         VALUES ($1, 'transferencia_entrada', $2, $3, $4, $5, $6)`,
        [toId, value.toFixed(2), date, description || null, refPeriod, groupId]
      );
    });

    res.status(201).json({ ok: true, transfer_group_id: groupId });
  } catch (err) {
    if (err.status) return res.status(err.status).json({ error: err.message });
    next(err);
  }
});

module.exports = router;
