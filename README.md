# 💰 Rota Financeira

Sistema web de gestão financeira para motorista de aplicativo: importa o CSV do **Rota Pro**, apura o lucro líquido por período e distribui esse lucro em **caixinhas** (reservas) com extrato próprio.

## Funcionalidades

- **Importar CSV do Rota Pro** — UTF-8 com BOM, separador `;`, valores em formato pt-BR (`1.234,56`), deduplicação por hash da linha, pré-visualização antes de gravar.
- **Dashboard** — receitas, despesas, lucro líquido, lucro pendente de distribuição, saldo total nas caixinhas, gráficos por plataforma e categoria.
- **6 caixinhas padrão** — Salário, IPVA, Manutenção, Financiamento, Seguro, Combustível (criadas automaticamente, editáveis).
- **Movimentações** — saldo inicial, entrada, saída e transferência atômica entre caixinhas, com bloqueio de saldo negativo.
- **Distribuir lucro** — por percentual (soma 100%) ou valor fixo (soma = lucro pendente), perfil padrão salvável, histórico de fechamentos.
- **Relatórios** — exportação CSV dos lançamentos e do extrato das caixinhas.

## Estrutura

```
rota-financeira/
├── server.js               # Express + bootstrap
├── src/
│   ├── db.js               # Pool PostgreSQL + transações
│   ├── schema.sql          # Tabelas + caixinhas padrão
│   ├── csv.js              # Parser/preview/import do Rota Pro
│   ├── auth.js             # JWT em cookie httpOnly
│   └── routes/             # auth, transactions, import, boxes, distributions, reports
├── public/                 # Frontend mobile-first (HTML/CSS/JS + Chart.js)
├── scripts/
│   ├── setup-vps.sh        # Setup completo na VPS
│   └── nginx-financeiro.conf
└── apoio/                  # CSV de exemplo
```

## Desenvolvimento local

```bash
npm install
# requer PostgreSQL com banco/usuario criados (ver .env.example)
cp .env.example .env   # ajustar credenciais
npm run dev
```

## Deploy na VPS (162.35.33.221)

```bash
# do seu computador
scp -r ./* root@162.35.33.221:/var/www/financeiro/

# na VPS
bash /var/www/financeiro/scripts/setup-vps.sh
```

O script cria banco/usuário no PostgreSQL com senha aleatória, gera `.env` com `JWTSenha` e senha de admin aleatórios, instala dependências, configura Nginx + SSL e o serviço systemd `financeiro`.

- **URL:** https://financeiro.ricardolima.dev.br
- **Usuário:** `admin` (senha impressa no setup e salva em `/var/www/financeiro/.admin_pass`)

### Comandos úteis na VPS

```bash
systemctl status financeiro
journalctl -u financeiro -f
systemctl restart financeiro
sudo -u postgres psql -d financeiro_controle
```

## Formato do CSV aceito

```
1: Data;Tipo;Categoria;Plataforma;Descrição;Corridas;Quantidade;Valor
2: 23/12/2026;Despesa;Alimentação;;;;;-7,74
3: 23/12/2026;Receita;Corridas;Uber;;16;;168,78
```

- Encoding UTF-8 com BOM; separador `;`
- Prefixo `N: ` no início das linhas é tolerado e removido
- `Valor` em pt-BR com vírgula decimal; despesas já negativas
- `Quantidade` ex.: `17,35 L` (litros extraídos para estatísticas)

## Segurança

- Login obrigatório (JWT em cookie httpOnly, Secure em produção)
- Senhas geradas aleatoriamente no setup (não reutilizadas do projeto anterior)
- Comparação de senha com `timingSafeEqual`
- `DECIMAL(10,2)` no banco (sem FLOAT para dinheiro)
- Distribuição e transferências em transação SQL atômica (BEGIN/COMMIT/ROLLBACK)
