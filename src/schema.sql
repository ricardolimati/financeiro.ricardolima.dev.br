CREATE TABLE IF NOT EXISTS import_batches (
  id SERIAL PRIMARY KEY,
  filename TEXT NOT NULL,
  period_start DATE,
  period_end DATE,
  rows_imported INT NOT NULL DEFAULT 0,
  rows_skipped INT NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS transactions (
  id SERIAL PRIMARY KEY,
  batch_id INT REFERENCES import_batches(id) ON DELETE SET NULL,
  date DATE NOT NULL,
  type TEXT NOT NULL CHECK (type IN ('receita', 'despesa')),
  category TEXT NOT NULL,
  platform TEXT,
  description TEXT,
  rides_count INT,
  quantity_raw TEXT,
  quantity_liters NUMERIC(10, 3),
  amount NUMERIC(10, 2) NOT NULL,
  row_hash TEXT NOT NULL UNIQUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_transactions_date ON transactions (date);
CREATE INDEX IF NOT EXISTS idx_transactions_type_date ON transactions (type, date);

CREATE TABLE IF NOT EXISTS boxes (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  slug TEXT NOT NULL UNIQUE,
  target_amount NUMERIC(10, 2),
  default_percentage NUMERIC(5, 2) NOT NULL DEFAULT 0,
  color TEXT NOT NULL DEFAULT '#4f46e5',
  icon TEXT NOT NULL DEFAULT '📦',
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS profit_distributions (
  id SERIAL PRIMARY KEY,
  period_start DATE NOT NULL,
  period_end DATE NOT NULL,
  total_profit_distributed NUMERIC(10, 2) NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_profit_dist_period ON profit_distributions (period_start, period_end);

CREATE TABLE IF NOT EXISTS box_movements (
  id SERIAL PRIMARY KEY,
  box_id INT NOT NULL REFERENCES boxes(id) ON DELETE CASCADE,
  type TEXT NOT NULL CHECK (type IN ('saldo_inicial', 'entrada', 'saida', 'transferencia_entrada', 'transferencia_saida')),
  amount NUMERIC(10, 2) NOT NULL CHECK (amount > 0),
  date DATE NOT NULL,
  description TEXT,
  reference_period TEXT,
  transfer_group_id UUID,
  distribution_id INT REFERENCES profit_distributions(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_box_movements_box_date ON box_movements (box_id, date);

CREATE TABLE IF NOT EXISTS distribution_items (
  id SERIAL PRIMARY KEY,
  distribution_id INT NOT NULL REFERENCES profit_distributions(id) ON DELETE CASCADE,
  box_id INT NOT NULL REFERENCES boxes(id),
  amount NUMERIC(10, 2) NOT NULL,
  percentage NUMERIC(5, 2)
);

CREATE TABLE IF NOT EXISTS app_settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

INSERT INTO boxes (name, slug, default_percentage, color, icon) VALUES
  ('Salário', 'salario', 40, '#10b981', '💰'),
  ('IPVA', 'ipva', 5, '#f59e0b', '🏛️'),
  ('Manutenção', 'manutencao', 15, '#8b5cf6', '🔧'),
  ('Financiamento', 'financiamento', 10, '#ef4444', '🚗'),
  ('Seguro', 'seguro', 5, '#06b6d4', '🛡️'),
  ('Combustível', 'combustivel', 25, '#f97316', '⛽')
ON CONFLICT (slug) DO NOTHING;
