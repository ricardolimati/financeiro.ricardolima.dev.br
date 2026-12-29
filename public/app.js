/* Rota Financeira — frontend */
'use strict';

const app = document.getElementById('app');

/* ================= API ================= */
async function api(path, options = {}) {
  const opts = { ...options, headers: { ...(options.headers || {}) } };
  if (opts.body && typeof opts.body === 'object' && !(opts.body instanceof FormData)) {
    opts.headers['Content-Type'] = 'application/json';
    opts.body = JSON.stringify(opts.body);
  }
  const res = await fetch(path, opts);
  if (res.status === 401 && !path.includes('/auth/')) {
    window.location.href = '/login';
    throw new Error('Sessão expirada');
  }
  const ct = res.headers.get('content-type') || '';
  if (ct.includes('application/json')) {
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Erro na requisição');
    return data;
  }
  if (!res.ok) throw new Error('Erro na requisição');
  return res;
}

/* ================= Helpers ================= */
function brl(n) {
  const v = Number(n) || 0;
  return v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

function pct(n) {
  return `${(Number(n) || 0).toLocaleString('pt-BR', { minimumFractionDigits: 0, maximumFractionDigits: 2 })}%`;
}

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function fmtDate(iso) {
  if (!iso) return '—';
  const [y, m, d] = String(iso).slice(0, 10).split('-');
  return `${d}/${m}/${y}`;
}

function todayISO() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function monthStartISO() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-01`;
}

function monthEndISO() {
  const now = new Date();
  const last = new Date(now.getFullYear(), now.getMonth() + 1, 0);
  return `${last.getFullYear()}-${String(last.getMonth() + 1).padStart(2, '0')}-${String(last.getDate()).padStart(2, '0')}`;
}

function toast(msg, type = 'success') {
  const el = document.getElementById('toast');
  el.textContent = msg;
  el.className = `toast ${type}`;
  clearTimeout(toast._t);
  toast._t = setTimeout(() => el.classList.add('hidden'), 3200);
}

function openModal(title, bodyHtml) {
  document.getElementById('modal-title').textContent = title;
  document.getElementById('modal-body').innerHTML = bodyHtml;
  document.getElementById('modal-overlay').classList.remove('hidden');
}

function closeModal() {
  document.getElementById('modal-overlay').classList.add('hidden');
  document.getElementById('modal-body').innerHTML = '';
}

document.getElementById('modal-close').addEventListener('click', closeModal);
document.getElementById('modal-overlay').addEventListener('click', (e) => {
  if (e.target.id === 'modal-overlay') closeModal();
});

/* ================= State ================= */
const state = {
  tab: 'dashboard',
  periodStart: monthStartISO(),
  periodEnd: monthEndISO(),
  charts: { platform: null, category: null },
  distMode: 'percent',
  distItems: null,
};

function setPeriodFromInputs() {
  const s = document.getElementById('period-start');
  const e = document.getElementById('period-end');
  if (s && e && s.value && e.value) {
    state.periodStart = s.value;
    state.periodEnd = e.value;
  }
}

function periodBarHtml() {
  return `
    <div class="period-bar">
      <input type="date" id="period-start" value="${state.periodStart}">
      <span class="sep">até</span>
      <input type="date" id="period-end" value="${state.periodEnd}">
      <button class="btn btn-sm" id="btn-apply-period">Aplicar</button>
      <button class="btn btn-sm" id="btn-period-month">Mês atual</button>
    </div>`;
}

function bindPeriodBar(onApply) {
  const apply = document.getElementById('btn-apply-period');
  const month = document.getElementById('btn-period-month');
  if (apply) apply.addEventListener('click', () => { setPeriodFromInputs(); onApply(); });
  if (month)
    month.addEventListener('click', () => {
      state.periodStart = monthStartISO();
      state.periodEnd = monthEndISO();
      onApply();
    });
}

/* ================= Views ================= */

async function viewDashboard() {
  app.innerHTML = `${periodBarHtml()}<div class="loading">Carregando…</div>`;
  bindPeriodBar(viewDashboard);

  let data;
  try {
    data = await api(`/api/transactions/summary?start=${state.periodStart}&end=${state.periodEnd}`);
  } catch (err) {
    app.innerHTML = `<div class="error-box">${esc(err.message)}</div>`;
    return;
  }

  const cards = `
    <div class="cards">
      <div class="card"><div class="label">Receita Bruta</div><div class="value positive">${brl(data.receitas)}</div></div>
      <div class="card"><div class="label">Despesas</div><div class="value negative">${brl(data.despesas)}</div></div>
      <div class="card"><div class="label">Lucro Líquido</div><div class="value ${data.lucro >= 0 ? 'positive' : 'negative'}">${brl(data.lucro)}</div></div>
      <div class="card"><div class="label">Pendente p/ Distribuir</div><div class="value ${data.pendente > 0 ? '' : 'positive'}">${brl(data.pendente)}</div></div>
      <div class="card"><div class="label">Saldo nas Caixinhas</div><div class="value">${brl(data.saldo_caixinhas)}</div></div>
    </div>`;

  const boxCards = data.boxes.length
    ? `<div class="box-grid">${data.boxes
        .map(
          (b) => `
      <div class="box-card" style="border-top-color:${esc(b.color)}" data-box-id="${b.id}">
        <div class="box-head"><span class="box-icon">${b.icon}</span><span class="box-name">${esc(b.name)}</span></div>
        <div class="box-balance ${b.balance < 0 ? 'neg' : ''}">${brl(b.balance)}</div>
        <div class="box-target">Regra padrão: ${pct(b.default_percentage)}</div>
      </div>`
        )
        .join('')}</div>`
    : '<div class="empty">Nenhuma caixinha cadastrada</div>';

  const recentRows = data.recent.length
    ? data.recent
        .map(
          (t) => `
      <tr>
        <td>${fmtDate(t.date)}</td>
        <td><span class="badge badge-${t.type}">${t.type === 'receita' ? 'Receita' : 'Despesa'}</span></td>
        <td>${esc(t.category)}</td>
        <td>${esc(t.platform || '—')}</td>
        <td class="num ${t.amount >= 0 ? 'amount-pos' : 'amount-neg'}">${brl(t.amount)}</td>
      </tr>`
        )
        .join('')
    : '<tr><td colspan="5" class="muted">Sem lançamentos no período</td></tr>';

  app.innerHTML = `
    ${periodBarHtml()}
    ${cards}
    <div class="grid-2">
      <div class="chart-card"><h4>Receitas por plataforma</h4><div class="chart-wrap"><canvas id="chart-platform"></canvas></div></div>
      <div class="chart-card"><h4>Despesas por categoria</h4><div class="chart-wrap"><canvas id="chart-category"></canvas></div></div>
    </div>
    <div class="section-title">Caixinhas</div>
    ${boxCards}
    <div class="section-title">Últimos lançamentos</div>
    <div class="table-wrap">
      <table>
        <thead><tr><th>Data</th><th>Tipo</th><th>Categoria</th><th>Plataforma</th><th class="num">Valor</th></tr></thead>
        <tbody>${recentRows}</tbody>
      </table>
    </div>`;

  bindPeriodBar(viewDashboard);
  renderCharts(data);

  app.querySelectorAll('.box-card').forEach((el) => {
    el.addEventListener('click', () => {
      state.tab = 'caixinhas';
      location.hash = 'caixinhas';
      setTimeout(() => openBoxStatement(Number(el.dataset.boxId)), 50);
    });
  });
}

function renderCharts(data) {
  if (state.charts.platform) state.charts.platform.destroy();
  if (state.charts.category) state.charts.category.destroy();

  const platformColors = ['#6366f1', '#10b981', '#f59e0b', '#06b6d4', '#f97316', '#8b5cf6', '#ef4444'];
  const categoryColors = ['#ef4444', '#f97316', '#f59e0b', '#8b5cf6', '#64748b', '#06b6d4'];

  const pEl = document.getElementById('chart-platform');
  const cEl = document.getElementById('chart-category');
  if (pEl) {
    state.charts.platform = new Chart(pEl, {
      type: 'doughnut',
      data: {
        labels: data.platforms.map((p) => p.name),
        datasets: [{ data: data.platforms.map((p) => p.total), backgroundColor: platformColors, borderWidth: 0 }],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: {
          legend: { position: 'bottom', labels: { boxWidth: 14, font: { size: 12 } } },
          tooltip: { callbacks: { label: (c) => ` ${c.label}: ${brl(c.parsed)}` } },
        },
      },
    });
  }
  if (cEl) {
    state.charts.category = new Chart(cEl, {
      type: 'bar',
      data: {
        labels: data.categories.map((c) => c.name),
        datasets: [{ data: data.categories.map((c) => Math.abs(c.total)), backgroundColor: categoryColors, borderRadius: 6 }],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        indexAxis: 'y',
        plugins: {
          legend: { display: false },
          tooltip: { callbacks: { label: (c) => ` ${brl(-c.parsed.x)}` } },
        },
        scales: {
          x: { ticks: { callback: (v) => brl(v), font: { size: 11 } } },
          y: { ticks: { font: { size: 12 } } },
        },
      },
    });
  }
}

/* ================= Import ================= */
function viewImport() {
  app.innerHTML = `
    <div class="section-title" style="margin-top:4px">Importar CSV do Rota Pro</div>
    <div class="dropzone" id="dropzone">
      <div class="dz-icon">📄</div>
      <h3>Arraste o arquivo aqui</h3>
      <p>ou clique para selecionar — CSV exportado do Rota Pro</p>
      <input type="file" id="file-input" accept=".csv,text/csv" class="hidden">
    </div>
    <div id="import-result"></div>`;

  const dz = document.getElementById('dropzone');
  const input = document.getElementById('file-input');

  dz.addEventListener('click', () => input.click());
  dz.addEventListener('dragover', (e) => { e.preventDefault(); dz.classList.add('dragover'); });
  dz.addEventListener('dragleave', () => dz.classList.remove('dragover'));
  dz.addEventListener('drop', (e) => {
    e.preventDefault();
    dz.classList.remove('dragover');
    if (e.dataTransfer.files[0]) handleFile(e.dataTransfer.files[0]);
  });
  input.addEventListener('change', () => {
    if (input.files[0]) handleFile(input.files[0]);
  });
}

async function handleFile(file) {
  const resultEl = document.getElementById('import-result');
  resultEl.innerHTML = '<div class="loading">Analisando arquivo…</div>';

  const fd = new FormData();
  fd.append('arquivo', file);

  let preview;
  try {
    preview = await api('/api/import/preview', { method: 'POST', body: fd });
  } catch (err) {
    resultEl.innerHTML = `<div class="error-box">${esc(err.message)}</div>`;
    return;
  }

  const errList = preview.errors && preview.errors.length
    ? `<details style="margin-top:8px"><summary class="muted" style="cursor:pointer">${preview.errors.length} linha(s) ignorada(s)</summary>
       <ul class="muted" style="font-size:13px;margin:6px 0 0 18px">${preview.errors.map((e) => `<li>${esc(e)}</li>`).join('')}</ul></details>`
    : '';

  resultEl.innerHTML = `
    <div class="preview-panel">
      <strong>Pré-visualização — ${esc(file.name)}</strong>
      <div class="preview-grid">
        <div class="preview-item"><div class="pv-label">Registros</div><div class="pv-value">${preview.total_rows}</div></div>
        <div class="preview-item"><div class="pv-label">Novos</div><div class="pv-value" style="color:var(--green)">${preview.new_rows}</div></div>
        <div class="preview-item"><div class="pv-label">Duplicados</div><div class="pv-value" style="color:var(--amber)">${preview.duplicate_rows}</div></div>
        <div class="preview-item"><div class="pv-label">Ignorados</div><div class="pv-value">${preview.skipped_rows}</div></div>
        <div class="preview-item"><div class="pv-label">Receitas</div><div class="pv-value" style="color:var(--green)">${brl(preview.receitas)}</div></div>
        <div class="preview-item"><div class="pv-label">Despesas</div><div class="pv-value" style="color:var(--red)">${brl(preview.despesas)}</div></div>
        <div class="preview-item"><div class="pv-label">Lucro</div><div class="pv-value">${brl(preview.lucro)}</div></div>
      </div>
      <div class="muted" style="font-size:13px">
        Período do arquivo: ${fmtDate(preview.period_start)} a ${fmtDate(preview.period_end)}
      </div>
      ${errList}
      <div style="margin-top:16px;display:flex;gap:10px">
        <button class="btn btn-primary" id="btn-confirm-import" ${preview.new_rows === 0 ? 'disabled' : ''}>
          Importar ${preview.new_rows} registro(s)
        </button>
        <button class="btn" id="btn-cancel-import">Cancelar</button>
      </div>
    </div>`;

  document.getElementById('btn-cancel-import').addEventListener('click', () => {
    resultEl.innerHTML = '';
  });

  const confirmBtn = document.getElementById('btn-confirm-import');
  if (confirmBtn && preview.new_rows > 0) {
    confirmBtn.addEventListener('click', async () => {
      confirmBtn.disabled = true;
      confirmBtn.textContent = 'Importando…';
      const fd2 = new FormData();
      fd2.append('arquivo', file);
      try {
        const done = await api('/api/import/confirm', { method: 'POST', body: fd2 });
        toast(`Importados ${done.rows_imported} registro(s)!`, 'success');
        resultEl.innerHTML = `
          <div class="preview-panel">
            <div class="success-box">Importação concluída: <strong>${done.rows_imported}</strong> novo(s) registro(s),
            ${done.rows_skipped} ignorado(s) (duplicados/inválidos).</div>
            <div class="preview-grid">
              <div class="preview-item"><div class="pv-label">Receitas</div><div class="pv-value" style="color:var(--green)">${brl(done.receitas)}</div></div>
              <div class="preview-item"><div class="pv-label">Despesas</div><div class="pv-value" style="color:var(--red)">${brl(done.despesas)}</div></div>
              <div class="preview-item"><div class="pv-label">Lucro</div><div class="pv-value">${brl(done.lucro)}</div></div>
            </div>
            <button class="btn btn-primary" id="btn-go-dash">Ver no Dashboard</button>
          </div>`;
        document.getElementById('btn-go-dash').addEventListener('click', () => {
          location.hash = 'dashboard';
        });
      } catch (err) {
        toast(err.message, 'error');
        confirmBtn.disabled = false;
        confirmBtn.textContent = `Importar ${preview.new_rows} registro(s)`;
      }
    });
  }
}

/* ================= Caixinhas ================= */
async function viewBoxes() {
  app.innerHTML = `
    <div class="section-title" style="margin-top:4px">
      Caixinhas
      <button class="btn btn-primary btn-sm" id="btn-new-box">+ Nova caixinha</button>
    </div>
    <div class="loading">Carregando…</div>`;

  document.getElementById('btn-new-box').addEventListener('click', openNewBoxModal);

  let data;
  try {
    data = await api('/api/boxes');
  } catch (err) {
    app.innerHTML = `<div class="error-box">${esc(err.message)}</div>`;
    return;
  }

  const boxes = data.boxes;
  const container = document.createElement('div');
  container.className = 'box-grid';
  container.innerHTML = boxes.length
    ? boxes
        .map(
          (b) => `
    <div class="box-card" style="border-top-color:${esc(b.color)}" data-id="${b.id}">
      <div class="box-head">
        <span class="box-icon">${b.icon}</span>
        <span class="box-name">${esc(b.name)}</span>
      </div>
      <div class="box-balance ${b.balance < 0 ? 'neg' : ''}">${brl(b.balance)}</div>
      <div class="box-target">Regra padrão: ${pct(b.default_percentage)}${b.target_amount ? ` · Meta: ${brl(b.target_amount)}` : ''}</div>
      <div class="box-actions">
        <button class="btn btn-sm" data-act="entrada" data-id="${b.id}">+ Entrada</button>
        <button class="btn btn-sm" data-act="saida" data-id="${b.id}">− Saída</button>
        <button class="btn btn-sm" data-act="transfer" data-id="${b.id}">⇄ Transferir</button>
        <button class="btn btn-sm" data-act="saldo" data-id="${b.id}">Saldo Inicial</button>
      </div>
    </div>`
        )
        .join('')
    : '<div class="empty">Nenhuma caixinha cadastrada</div>';

  const loading = app.querySelector('.loading');
  if (loading) loading.replaceWith(container);
  else app.appendChild(container);

  container.querySelectorAll('.box-card').forEach((card) => {
    card.addEventListener('click', (e) => {
      if (e.target.closest('button')) return;
      openBoxStatement(Number(card.dataset.id));
    });
  });

  container.querySelectorAll('button[data-act]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = Number(btn.dataset.id);
      const act = btn.dataset.act;
      const box = boxes.find((b) => b.id === id);
      if (act === 'transfer') openTransferModal(box, boxes);
      else openMovementModal(box, act === 'entrada' ? 'entrada' : act === 'saida' ? 'saida' : 'saldo_inicial');
    });
  });
}

function movementFormHtml(box, type) {
  const typeLabel = { entrada: 'Entrada', saida: 'Saída', saldo_inicial: 'Saldo Inicial' }[type];
  return `
    <div class="muted" style="margin-bottom:12px">${box.icon} <strong>${esc(box.name)}</strong> — saldo atual: <strong>${brl(box.balance)}</strong></div>
    <div class="field">
      <label>${typeLabel === 'Saldo Inicial' ? 'Valor do saldo inicial' : 'Valor (R$)'}</label>
      <input type="number" id="mv-amount" step="0.01" min="0.01" placeholder="0,00" required>
    </div>
    <div class="field">
      <label>Data</label>
      <input type="date" id="mv-date" value="${todayISO()}" required>
    </div>
    <div class="field">
      <label>Descrição (opcional)</label>
      <input type="text" id="mv-desc" placeholder="${type === 'entrada' ? 'Ex.: aporte externo' : type === 'saida' ? 'Ex.: troca de óleo' : 'Saldo ao iniciar o controle'}">
    </div>
    <div id="mv-error" class="error-box hidden"></div>
    <button class="btn btn-primary btn-block" id="mv-save">Salvar ${typeLabel}</button>`;
}

function openMovementModal(box, type) {
  const titles = { entrada: '+ Entrada', saida: '− Saída', saldo_inicial: 'Saldo Inicial' };
  openModal(titles[type], movementFormHtml(box, type));
  document.getElementById('mv-save').addEventListener('click', async () => {
    const amount = Number(document.getElementById('mv-amount').value);
    const date = document.getElementById('mv-date').value;
    const description = document.getElementById('mv-desc').value;
    const errEl = document.getElementById('mv-error');
    errEl.classList.add('hidden');
    try {
      await api(`/api/boxes/${box.id}/movements`, { method: 'POST', body: { type, amount, date, description } });
      closeModal();
      toast('Movimentação registrada!', 'success');
      viewBoxes();
    } catch (err) {
      errEl.textContent = err.message;
      errEl.classList.remove('hidden');
    }
  });
}

function openTransferModal(fromBox, boxes) {
  const others = boxes.filter((b) => b.id !== fromBox.id);
  openModal(
    '⇄ Transferir entre caixinhas',
    `
    <div class="field">
      <label>Da caixinha</label>
      <select id="tf-from">${boxes.map((b) => `<option value="${b.id}" ${b.id === fromBox.id ? 'selected' : ''}>${b.icon} ${esc(b.name)} (${brl(b.balance)})</option>`).join('')}</select>
    </div>
    <div class="field">
      <label>Para a caixinha</label>
      <select id="tf-to">${others.map((b) => `<option value="${b.id}">${b.icon} ${esc(b.name)} (${brl(b.balance)})</option>`).join('')}</select>
    </div>
    <div class="field"><label>Valor (R$)</label><input type="number" id="tf-amount" step="0.01" min="0.01"></div>
    <div class="field"><label>Data</label><input type="date" id="tf-date" value="${todayISO()}"></div>
    <div class="field"><label>Descrição (opcional)</label><input type="text" id="tf-desc" placeholder="Ex.: reserva para manutenção"></div>
    <div id="tf-error" class="error-box hidden"></div>
    <button class="btn btn-primary btn-block" id="tf-save">Transferir</button>`
  );
  document.getElementById('tf-save').addEventListener('click', async () => {
    const body = {
      from_box_id: Number(document.getElementById('tf-from').value),
      to_box_id: Number(document.getElementById('tf-to').value),
      amount: Number(document.getElementById('tf-amount').value),
      date: document.getElementById('tf-date').value,
      description: document.getElementById('tf-desc').value,
    };
    const errEl = document.getElementById('tf-error');
    errEl.classList.add('hidden');
    try {
      await api('/api/boxes/transfer', { method: 'POST', body });
      closeModal();
      toast('Transferência realizada!', 'success');
      viewBoxes();
    } catch (err) {
      errEl.textContent = err.message;
      errEl.classList.remove('hidden');
    }
  });
}

function openNewBoxModal() {
  openModal(
    'Nova caixinha',
    `
    <div class="field"><label>Nome</label><input type="text" id="nb-name" placeholder="Ex.: IPVA 2027"></div>
    <div class="field"><label>Ícone (emoji)</label><input type="text" id="nb-icon" value="📦" maxlength="4"></div>
    <div class="field"><label>Cor</label><input type="color" id="nb-color" value="#4f46e5"></div>
    <div class="field"><label>% padrão na distribuição</label><input type="number" id="nb-pct" step="0.01" min="0" max="100" value="0"></div>
    <div class="field"><label>Meta (opcional, R$)</label><input type="number" id="nb-target" step="0.01" min="0"></div>
    <div id="nb-error" class="error-box hidden"></div>
    <button class="btn btn-primary btn-block" id="nb-save">Criar</button>`
  );
  document.getElementById('nb-save').addEventListener('click', async () => {
    const errEl = document.getElementById('nb-error');
    errEl.classList.add('hidden');
    try {
      await api('/api/boxes', {
        method: 'POST',
        body: {
          name: document.getElementById('nb-name').value,
          icon: document.getElementById('nb-icon').value || '📦',
          color: document.getElementById('nb-color').value,
          default_percentage: Number(document.getElementById('nb-pct').value) || 0,
          target_amount: document.getElementById('nb-target').value || null,
        },
      });
      closeModal();
      toast('Caixinha criada!', 'success');
      viewBoxes();
    } catch (err) {
      errEl.textContent = err.message;
      errEl.classList.remove('hidden');
    }
  });
}

async function openBoxStatement(boxId) {
  let boxesData;
  try {
    boxesData = await api('/api/boxes');
  } catch {
    return;
  }
  const box = boxesData.boxes.find((b) => b.id === boxId);
  if (!box) return;

  openModal(`${box.icon} ${box.name} — Extrato`, '<div class="loading">Carregando…</div>');

  const now = new Date();
  const start = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-01`;
  const end = monthEndISO();

  const load = async (s, e) => {
    const data = await api(`/api/boxes/${boxId}/movements?start=${s}&end=${e}`);
    const typeLabels = {
      saldo_inicial: 'Saldo Inicial',
      entrada: 'Entrada',
      saida: 'Saída',
      transferencia_entrada: 'Transf. entrada',
      transferencia_saida: 'Transf. saída',
    };
    const rows = data.movements.length
      ? data.movements
          .map(
            (m) => `
        <tr>
          <td>${fmtDate(m.date)}</td>
          <td><span class="badge badge-${m.type}">${typeLabels[m.type]}</span></td>
          <td>${esc(m.description || (m.other_box_name ? `↔ ${esc(m.other_box_name)}` : '—'))}</td>
          <td class="num ${m.type === 'saida' || m.type === 'transferencia_saida' ? 'amount-neg' : 'amount-pos'}">
            ${m.type === 'saida' || m.type === 'transferencia_saida' ? '−' : '+'}${brl(m.amount)}
          </td>
        </tr>`
          )
          .join('')
      : '<tr><td colspan="4" class="muted">Sem movimentações no período</td></tr>';

    document.getElementById('modal-body').innerHTML = `
      <div class="muted" style="margin-bottom:10px">Saldo no período: <strong>${brl(data.balance)}</strong></div>
      <div class="period-bar">
        <input type="date" id="st-start" value="${s}">
        <span class="sep">até</span>
        <input type="date" id="st-end" value="${e}">
        <button class="btn btn-sm" id="st-apply">Filtrar</button>
      </div>
      <div class="table-wrap" style="box-shadow:none">
        <table>
          <thead><tr><th>Data</th><th>Tipo</th><th>Descrição</th><th class="num">Valor</th></tr></thead>
          <tbody>${rows}</tbody>
        </table>
      </div>
      <div style="margin-top:14px;display:flex;gap:8px;flex-wrap:wrap">
        <button class="btn btn-sm" id="st-entrada">+ Entrada</button>
        <button class="btn btn-sm" id="st-saida">− Saída</button>
        <button class="btn btn-sm" id="st-export">Exportar CSV</button>
      </div>`;

    document.getElementById('st-apply').addEventListener('click', () => {
      load(document.getElementById('st-start').value, document.getElementById('st-end').value);
    });
    document.getElementById('st-entrada').addEventListener('click', () => openMovementModal(box, 'entrada'));
    document.getElementById('st-saida').addEventListener('click', () => openMovementModal(box, 'saida'));
    document.getElementById('st-export').addEventListener('click', () => {
      window.open(`/api/reports/box-movements.csv?start=${s}&end=${e}&box_id=${boxId}`, '_blank');
    });
  };

  try {
    await load(start, end);
  } catch (err) {
    document.getElementById('modal-body').innerHTML = `<div class="error-box">${esc(err.message)}</div>`;
  }
}

/* ================= Distribuir ================= */
async function viewDistribute() {
  app.innerHTML = `${periodBarHtml()}<div class="loading">Carregando…</div>`;
  bindPeriodBar(viewDistribute);

  let status;
  try {
    status = await api(`/api/distributions/status?start=${state.periodStart}&end=${state.periodEnd}`);
  } catch (err) {
    app.innerHTML = `<div class="error-box">${esc(err.message)}</div>`;
    return;
  }

  if (!state.distItems || state.distItems._period !== `${state.periodStart}|${state.periodEnd}`) {
    state.distItems = status.boxes.map((b) => ({
      box_id: b.id,
      percentage: b.default_percentage,
      amount: status.pendente > 0 ? Math.round(((status.pendente * b.default_percentage) / 100) * 100) / 100 : 0,
      _prevPct: b.default_percentage,
    }));
    state.distItems._period = `${state.periodStart}|${state.periodEnd}`;
    state.distMode = 'percent';
  }

  const already = status.already_distributed
    ? `<div class="success-box">Este período já foi distribuído em ${fmtDate(status.distribution.created_at.slice(0, 10))} — total de ${brl(status.distribution.total_profit_distributed)}.</div>`
    : '';

  app.innerHTML = `
    ${periodBarHtml()}
    <div class="dist-header">
      <div class="dh-label">Lucro pendente de distribuição</div>
      <div class="dh-value">${brl(status.pendente)}</div>
      <div class="dh-sub">Receitas ${brl(status.receitas)} − Despesas ${brl(Math.abs(status.despesas))} − Já distribuído ${brl(status.distribuido)}</div>
    </div>
    ${already}
    <div class="section-title">Distribuir nas caixinhas</div>
    <div class="mode-toggle">
      <button class="btn ${state.distMode === 'percent' ? 'active' : ''}" id="mode-percent">Por Percentual (%)</button>
      <button class="btn ${state.distMode === 'value' ? 'active' : ''}" id="mode-value">Por Valor (R$)</button>
    </div>
    <div id="dist-rows"></div>
    <div class="dist-footer">
      <div class="remaining" id="dist-remaining"></div>
      <div style="display:flex;gap:8px;flex-wrap:wrap">
        <button class="btn" id="btn-save-profile">Salvar como regra padrão</button>
        <button class="btn btn-primary" id="btn-confirm-dist" ${status.already_distributed || status.pendente <= 0 ? 'disabled' : ''}>Confirmar distribuição</button>
      </div>
    </div>
    <div class="section-title">Histórico de fechamentos</div>
    <div id="dist-history"><div class="loading">Carregando…</div></div>`;

  bindPeriodBar(viewDistribute);

  const renderRows = () => {
    const rowsEl = document.getElementById('dist-rows');
    const isPercent = state.distMode === 'percent';
    rowsEl.innerHTML = status.boxes
      .map((b) => {
        const item = state.distItems.find((it) => it.box_id === b.id);
        const val = isPercent ? item.percentage : item.amount;
        return `
      <div class="dist-row">
        <span class="dr-icon">${b.icon}</span>
        <span class="dr-name">${esc(b.name)}<br><span class="muted" style="font-size:11.5px;font-weight:400">saldo ${brl(b.balance)}</span></span>
        <div class="dr-input"><input type="number" step="0.01" min="0" data-box="${b.id}" value="${Number(val).toFixed(2)}"></div>
        <span class="dr-suffix">${isPercent ? '%' : 'R$'}</span>
      </div>`;
      })
      .join('');

    rowsEl.querySelectorAll('input').forEach((inp) => {
      inp.addEventListener('input', () => {
        const boxId = Number(inp.dataset.box);
        const item = state.distItems.find((it) => it.box_id === boxId);
        const v = Number(inp.value) || 0;
        if (isPercent) item.percentage = v;
        else item.amount = v;
        updateRemaining();
      });
    });
    updateRemaining();
  };

  const totalAllocated = () => {
    const isPercent = state.distMode === 'percent';
    return Math.round(state.distItems.reduce((a, it) => a + (isPercent ? it.percentage : it.amount), 0) * 100) / 100;
  };

  const updateRemaining = () => {
    const el = document.getElementById('dist-remaining');
    const total = totalAllocated();
    if (state.distMode === 'percent') {
      const rest = Math.round((100 - total) * 100) / 100;
      el.textContent = `Somatório: ${total.toFixed(2)}% de 100%`;
      el.className = `remaining ${Math.abs(rest) < 0.01 ? 'ok' : 'warn'}`;
    } else {
      const rest = Math.round((status.pendente - total) * 100) / 100;
      el.textContent = `A distribuir: ${brl(total)} · Restante: ${brl(rest)}`;
      el.className = `remaining ${Math.abs(rest) < 0.01 ? 'ok' : 'warn'}`;
    }
  };

  document.getElementById('mode-percent').addEventListener('click', () => {
    if (state.distMode === 'percent') return;
    state.distMode = 'percent';
    state.distItems.forEach((it) => {
      it.percentage = status.pendente > 0 ? Math.round((it.amount / status.pendente) * 10000) / 100 : 0;
    });
    viewDistribute();
  });
  document.getElementById('mode-value').addEventListener('click', () => {
    if (state.distMode === 'value') return;
    state.distMode = 'value';
    state.distItems.forEach((it) => {
      it.amount = status.pendente > 0 ? Math.round((status.pendente * it.percentage) / 100 * 100) / 100 : 0;
    });
    viewDistribute();
  });

  document.getElementById('btn-save-profile').addEventListener('click', async () => {
    if (state.distMode !== 'percent') {
      toast('Salve a regra apenas no modo Percentual', 'error');
      return;
    }
    try {
      await api('/api/boxes/percentages', {
        method: 'POST',
        body: { items: state.distItems.map((it) => ({ box_id: it.box_id, percentage: it.percentage })) },
      });
      toast('Regra padrão de percentuais salva!', 'success');
    } catch (err) {
      toast(err.message, 'error');
    }
  });

  document.getElementById('btn-confirm-dist').addEventListener('click', async () => {
    const body = {
      period_start: state.periodStart,
      period_end: state.periodEnd,
      mode: state.distMode,
      items:
        state.distMode === 'percent'
          ? state.distItems.map((it) => ({ box_id: it.box_id, percentage: it.percentage }))
          : state.distItems.map((it) => ({ box_id: it.box_id, amount: it.amount })),
    };
    try {
      await api('/api/distributions', { method: 'POST', body });
      toast('Lucro distribuído com sucesso!', 'success');
      state.distItems = null;
      viewDistribute();
    } catch (err) {
      toast(err.message, 'error');
    }
  });

  renderRows();

  try {
    const hist = await api('/api/distributions');
    const histEl = document.getElementById('dist-history');
    if (!histEl) return;
    histEl.innerHTML = hist.distributions.length
      ? `<div class="table-wrap"><table>
          <thead><tr><th>Período</th><th class="num">Total</th><th>Detalhamento</th></tr></thead>
          <tbody>${hist.distributions
            .map(
              (d) => `<tr>
                <td>${fmtDate(d.period_start)} → ${fmtDate(d.period_end)}</td>
                <td class="num">${brl(d.total_profit_distributed)}</td>
                <td style="white-space:normal">${d.items.map((it) => `${esc(it.box_name)}: ${brl(it.amount)}${it.percentage != null ? ` (${pct(it.percentage)})` : ''}`).join(' · ')}</td>
              </tr>`
            )
            .join('')}</tbody></table></div>`
      : '<div class="empty">Nenhuma distribuição registrada ainda</div>';
  } catch {
    /* silencioso */
  }
}

/* ================= Relatórios ================= */
function viewReports() {
  app.innerHTML = `
    <div class="section-title" style="margin-top:4px">Relatórios e exportação</div>
    ${periodBarHtml()}
    <div class="box-grid" style="grid-template-columns:repeat(auto-fill,minmax(220px,1fr))">
      <div class="box-card" style="border-top-color:#6366f1;cursor:default">
        <div class="box-head"><span class="box-icon">📋</span><span class="box-name">Lançamentos do período</span></div>
        <div class="box-target">CSV no formato do Rota Pro (Data, Tipo, Categoria…)</div>
        <div class="box-actions"><button class="btn btn-primary btn-sm" id="exp-transactions">Exportar CSV</button></div>
      </div>
      <div class="box-card" style="border-top-color:#10b981;cursor:default">
        <div class="box-head"><span class="box-icon">📦</span><span class="box-name">Movimentações das caixinhas</span></div>
        <div class="box-target">Extrato completo de todas as caixinhas</div>
        <div class="box-actions"><button class="btn btn-primary btn-sm" id="exp-boxes">Exportar CSV</button></div>
      </div>
      <div class="box-card" style="border-top-color:#f59e0b;cursor:default">
        <div class="box-head"><span class="box-icon">✂️</span><span class="box-name">Fechamentos</span></div>
        <div class="box-target">Histórico de distribuições de lucro</div>
        <div class="box-actions"><button class="btn btn-sm" id="go-distribute">Ver histórico</button></div>
      </div>
    </div>
    <div class="section-title">Lançamentos do período</div>
    <div id="report-table"><div class="loading">Carregando…</div></div>`;

  bindPeriodBar(viewReports);

  const loadTable = async () => {
    const el = document.getElementById('report-table');
    try {
      const data = await api(`/api/transactions?start=${state.periodStart}&end=${state.periodEnd}&limit=500`);
      el.innerHTML = data.transactions.length
        ? `<div class="table-wrap"><table>
            <thead><tr><th>Data</th><th>Tipo</th><th>Categoria</th><th>Plataforma</th><th>Descrição</th><th class="num">Qtd</th><th class="num">Valor</th></tr></thead>
            <tbody>${data.transactions
              .map(
                (t) => `<tr>
                  <td>${fmtDate(t.date)}</td>
                  <td><span class="badge badge-${t.type}">${t.type === 'receita' ? 'Receita' : 'Despesa'}</span></td>
                  <td>${esc(t.category)}</td>
                  <td>${esc(t.platform || '—')}</td>
                  <td>${esc(t.description || '—')}</td>
                  <td class="num">${t.rides_count ?? t.quantity_raw ?? '—'}</td>
                  <td class="num ${t.amount >= 0 ? 'amount-pos' : 'amount-neg'}">${brl(t.amount)}</td>
                </tr>`
              )
              .join('')}</tbody></table></div>`
        : '<div class="empty">Sem lançamentos no período</div>';
    } catch (err) {
      el.innerHTML = `<div class="error-box">${esc(err.message)}</div>`;
    }
  };

  loadTable();

  document.getElementById('exp-transactions').addEventListener('click', () => {
    window.open(`/api/reports/transactions.csv?start=${state.periodStart}&end=${state.periodEnd}`, '_blank');
  });
  document.getElementById('exp-boxes').addEventListener('click', () => {
    window.open(`/api/reports/box-movements.csv?start=${state.periodStart}&end=${state.periodEnd}`, '_blank');
  });
  document.getElementById('go-distribute').addEventListener('click', () => {
    location.hash = 'distribuir';
  });
}

/* ================= Router ================= */
const views = {
  dashboard: viewDashboard,
  importar: viewImport,
  caixinhas: viewBoxes,
  distribuir: viewDistribute,
  relatorios: viewReports,
};

function setActiveTab(tab) {
  document.querySelectorAll('[data-tab]').forEach((el) => {
    el.classList.toggle('active', el.dataset.tab === tab);
  });
}

function route() {
  const hash = (location.hash || '#dashboard').replace('#', '');
  const tab = views[hash] ? hash : 'dashboard';
  state.tab = tab;
  setActiveTab(tab);
  window.scrollTo(0, 0);
  views[tab]();
}

window.addEventListener('hashchange', route);

document.getElementById('btn-logout').addEventListener('click', async () => {
  try {
    await api('/api/auth/logout', { method: 'POST' });
  } finally {
    window.location.href = '/login';
  }
});

(async function boot() {
  try {
    await api('/api/auth/me');
  } catch {
    window.location.href = '/login';
    return;
  }
  route();
})();
