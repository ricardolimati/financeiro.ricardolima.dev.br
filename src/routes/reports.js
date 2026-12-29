const express = require('express');
const { query, toNumber } = require('../db');

const router = express.Router();

function csvEscape(v) {
  if (v === null || v === undefined) return '';
  const s = String(v);
  if (/[",;\n]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

function toCsv(headers, rows) {
  const lines = [headers.map(csvEscape).join(';')];
  for (const row of rows) lines.push(row.map(csvEscape).join(';'));
  return '﻿' + lines.join('\r\n');
}

function sendCsv(res, filename, csv) {
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  res.send(csv);
}

function parsePeriod(req, res) {
  const { start, end } = req.query;
  if (!start || !end || !/^\d{4}-\d{2}-\d{2}$/.test(start) || !/^\d{4}-\d{2}-\d{2}$/.test(end) || start > end) {
    res.status(400).json({ error: 'Parâmetros start e end obrigatórios (YYYY-MM-DD)' });
    return null;
  }
  return { start, end };
}

router.get('/transactions.csv', async (req, res, next) => {
  try {
    const period = parsePeriod(req, res);
    if (!period) return;
    const { start, end } = period;

    const result = await query(
      `SELECT date, type, category, platform, description, rides_count, quantity_raw, amount
       FROM transactions WHERE date BETWEEN $1 AND $2 ORDER BY date ASC, id ASC`,
      [start, end]
    );

    const rows = result.rows.map((r) => [
      r.date.toISOString().slice(0, 10),
      r.type === 'receita' ? 'Receita' : 'Despesa',
      r.category,
      r.platform || '',
      r.description || '',
      r.rides_count ?? '',
      r.quantity_raw || '',
      toNumber(r.amount).toFixed(2).replace('.', ','),
    ]);

    sendCsv(res, `lancamentos_${start}_${end}.csv`, toCsv(
      ['Data', 'Tipo', 'Categoria', 'Plataforma', 'Descrição', 'Corridas', 'Quantidade', 'Valor'],
      rows
    ));
  } catch (err) {
    next(err);
  }
});

router.get('/box-movements.csv', async (req, res, next) => {
  try {
    const period = parsePeriod(req, res);
    if (!period) return;
    const { start, end } = period;
    const boxId = Number(req.query.box_id) || null;

    const params = [start, end];
    let boxFilter = '';
    if (boxId) {
      params.push(boxId);
      boxFilter = `AND m.box_id = $3`;
    }

    const result = await query(
      `SELECT m.date, m.type, b.name AS box_name, m.amount, m.description, m.reference_period
       FROM box_movements m
       JOIN boxes b ON b.id = m.box_id
       WHERE m.date BETWEEN $1 AND $2 ${boxFilter}
       ORDER BY m.date ASC, m.id ASC`,
      params
    );

    const typeLabels = {
      saldo_inicial: 'Saldo Inicial',
      entrada: 'Entrada',
      saida: 'Saída',
      transferencia_entrada: 'Transferência (entrada)',
      transferencia_saida: 'Transferência (saída)',
    };

    const rows = result.rows.map((r) => [
      r.date.toISOString().slice(0, 10),
      r.box_name,
      typeLabels[r.type] || r.type,
      toNumber(r.amount).toFixed(2).replace('.', ','),
      r.description || '',
      r.reference_period || '',
    ]);

    sendCsv(res, `caixinhas_${start}_${end}.csv`, toCsv(
      ['Data', 'Caixinha', 'Tipo', 'Valor', 'Descrição', 'Período'],
      rows
    ));
  } catch (err) {
    next(err);
  }
});

module.exports = router;
