const crypto = require('crypto');
const { query, toNumber } = require('./db');

function stripLinePrefix(value) {
  return String(value ?? '').replace(/^\d+:\s*/, '').trim();
}

function parseMoneyBR(raw) {
  if (raw === null || raw === undefined) return null;
  const s = String(raw).trim();
  if (!s) return null;
  const n = parseFloat(s.replace(/\./g, '').replace(',', '.'));
  return Number.isFinite(n) ? n : null;
}

function parseDate(raw) {
  const s = stripLinePrefix(raw);
  const m = s.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
  if (!m) return null;
  const [, dd, mm, yyyy] = m;
  const d = new Date(Number(yyyy), Number(mm) - 1, Number(dd));
  if (d.getFullYear() !== Number(yyyy) || d.getMonth() !== Number(mm) - 1 || d.getDate() !== Number(dd)) return null;
  return `${yyyy}-${mm}-${dd}`;
}

function parseQuantity(raw) {
  const s = String(raw ?? '').trim();
  if (!s) return { raw: null, liters: null };
  const n = parseFloat(s.replace(/\./g, '').replace(',', '.'));
  return { raw: s, liters: Number.isFinite(n) ? n : null };
}

function parseRides(raw) {
  const s = String(raw ?? '').trim();
  if (!s) return null;
  const n = parseInt(s, 10);
  return Number.isFinite(n) ? n : null;
}

function rowHash({ date, type, category, platform, description, amount }) {
  const payload = [
    date,
    type,
    category,
    platform || '',
    description || '',
    Number(amount).toFixed(2),
  ].join('|');
  return crypto.createHash('sha256').update(payload, 'utf8').digest('hex');
}

function parseRotaProCsv(buffer) {
  let text = buffer.toString('utf8');
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);

  const lines = text.split(/\r?\n/).filter((l) => l.trim() !== '');
  const rows = [];
  const errors = [];
  let headerSeen = false;

  for (let i = 0; i < lines.length; i++) {
    const cells = lines[i].split(';').map((c) => c.trim());
    const first = stripLinePrefix(cells[0]);

    if (!headerSeen && /data/i.test(first) && (cells[1] || '').toLowerCase() === 'tipo') {
      headerSeen = true;
      continue;
    }

    const date = parseDate(cells[0]);
    if (!date) {
      errors.push(`Linha ${i + 1}: data inválida (${cells[0] || 'vazia'})`);
      continue;
    }

    const tipoRaw = (cells[1] || '').toLowerCase();
    if (tipoRaw !== 'receita' && tipoRaw !== 'despesa') {
      errors.push(`Linha ${i + 1}: tipo inválido (${cells[1] || 'vazio'})`);
      continue;
    }
    const type = tipoRaw;

    const category = (cells[2] || '').trim();
    if (!category) {
      errors.push(`Linha ${i + 1}: categoria vazia`);
      continue;
    }

    const platform = (cells[3] || '').trim() || null;
    const description = (cells[4] || '').trim() || null;
    const rides = parseRides(cells[5]);
    const qty = parseQuantity(cells[6]);
    const amount = parseMoneyBR(cells[7]);

    if (amount === null) {
      errors.push(`Linha ${i + 1}: valor inválido (${cells[7] || 'vazio'})`);
      continue;
    }

    const hash = rowHash({ date, type, category, platform, description, amount });
    rows.push({
      date,
      type,
      category,
      platform,
      description,
      rides_count: rides,
      quantity_raw: qty.raw,
      quantity_liters: qty.liters,
      amount,
      row_hash: hash,
    });
  }

  return { rows, errors, headerSeen };
}

function summarize(rows) {
  let receitas = 0;
  let despesas = 0;
  for (const r of rows) {
    if (r.type === 'receita') receitas += r.amount;
    else despesas += r.amount;
  }
  const round = (n) => Math.round(n * 100) / 100;
  const dates = rows.map((r) => r.date).sort();
  return {
    total_rows: rows.length,
    receitas: round(receitas),
    despesas: round(despesas),
    lucro: round(receitas + despesas),
    period_start: dates[0] || null,
    period_end: dates[dates.length - 1] || null,
  };
}

async function previewImport(buffer) {
  const { rows, errors } = parseRotaProCsv(buffer);
  const hashes = rows.map((r) => r.row_hash);

  let newRows = rows.length;
  if (hashes.length > 0) {
    const res = await query('SELECT row_hash FROM transactions WHERE row_hash = ANY($1::text[])', [hashes]);
    const existing = new Set(res.rows.map((r) => r.row_hash));
    newRows = rows.filter((r) => !existing.has(r.row_hash)).length;
  }

  const summary = summarize(rows);
  return {
    ...summary,
    new_rows: newRows,
    duplicate_rows: rows.length - newRows,
    skipped_rows: errors.length,
    errors: errors.slice(0, 20),
  };
}

async function runImport(buffer, filename) {
  const { rows, errors } = parseRotaProCsv(buffer);
  const summary = summarize(rows);

  let imported = 0;
  let skipped = errors.length;

  if (rows.length > 0) {
    const { pool } = require('./db');
    const client = await pool.connect();
    try {
      await client.query('BEGIN');

      const batch = await client.query(
        `INSERT INTO import_batches (filename, period_start, period_end, rows_imported, rows_skipped)
         VALUES ($1, $2, $3, 0, $4) RETURNING id`,
        [filename, summary.period_start, summary.period_end, skipped]
      );
      const batchId = batch.rows[0].id;

      for (const r of rows) {
        const res = await client.query(
          `INSERT INTO transactions
             (batch_id, date, type, category, platform, description, rides_count, quantity_raw, quantity_liters, amount, row_hash)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
           ON CONFLICT (row_hash) DO NOTHING
           RETURNING id`,
          [
            batchId,
            r.date,
            r.type,
            r.category,
            r.platform,
            r.description,
            r.rides_count,
            r.quantity_raw,
            r.quantity_liters,
            r.amount.toFixed(2),
            r.row_hash,
          ]
        );
        if (res.rowCount > 0) imported++;
        else skipped++;
      }

      await client.query('UPDATE import_batches SET rows_imported = $1, rows_skipped = $2 WHERE id = $3', [
        imported,
        skipped,
        batchId,
      ]);
      await client.query('COMMIT');

      return {
        batch_id: batchId,
        ...summary,
        rows_imported: imported,
        rows_skipped: skipped,
        errors: errors.slice(0, 20),
      };
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }

  return {
    batch_id: null,
    ...summary,
    rows_imported: 0,
    rows_skipped: skipped,
    errors: errors.slice(0, 20),
  };
}

module.exports = { parseRotaProCsv, previewImport, runImport, summarize };
