#!/bin/bash
# ============================================================================
# Setup / Deploy - Rota Financeira (Sistema de Gestão Financeira do Motorista)
# VPS: Ubuntu/Debian — Nginx + Node.js + PostgreSQL
# Subdomínio: financeiro.ricardolima.dev.br
# Uso: bash setup-vps.sh   (a partir de /var/www/financeiro)
# ============================================================================
set -euo pipefail

echo "========================================"
echo "  SETUP ROTA FINANCEIRA - VPS"
echo "========================================"

RED='\033[0;31m'; GREEN='\033[0;32m'; YELLOW='\033[1;33m'; NC='\033[0m'
log()  { echo -e "${GREEN}[INFO]${NC} $1"; }
warn() { echo -e "${YELLOW}[AVISO]${NC} $1"; }

PROJECT_DIR="/var/www/financeiro"
DB_NAME="financeiro_controle"
DB_USER="financeiro_user"
DOMAIN="financeiro.ricardolima.dev.br"

# 1. Pacotes
log "Instalando/atualizando dependências do sistema..."
apt-get update -qq
if ! command -v node >/dev/null 2>&1; then
  curl -fsSL https://deb.nodesource.com/setup_22.x | bash -
  apt-get install -y nodejs
fi
apt-get install -y postgresql postgresql-contrib nginx certbot python3-certbot-nginx >/dev/null

# 2. PostgreSQL: usuário e banco
log "Configurando PostgreSQL..."
DB_PASSWORD="$(openssl rand -hex 16)"
if sudo -u postgres psql -tc "SELECT 1 FROM pg_roles WHERE rolname='${DB_USER}'" | grep -q 1; then
  sudo -u postgres psql -c "ALTER USER ${DB_USER} WITH PASSWORD '${DB_PASSWORD}';"
else
  sudo -u postgres psql -c "CREATE USER ${DB_USER} WITH PASSWORD '${DB_PASSWORD}';"
fi
sudo -u postgres psql -tc "SELECT 1 FROM pg_database WHERE datname='${DB_NAME}'" | grep -q 1 || \
  sudo -u postgres psql -c "CREATE DATABASE ${DB_NAME} OWNER ${DB_USER};"
sudo -u postgres psql -c "GRANT ALL PRIVILEGES ON DATABASE ${DB_NAME} TO ${DB_USER};"
# Permissões no schema public (PG 15+)
sudo -u postgres psql -d ${DB_NAME} -c "GRANT ALL ON SCHEMA public TO ${DB_USER};" 2>/dev/null || true

# 3. .env (gera segredos)
log "Gerando arquivo .env..."
JWT_SECRET="$(openssl rand -hex 32)"
ADMIN_PASS_FILE="${PROJECT_DIR}/.admin_pass"
if [ -f "$ADMIN_PASS_FILE" ]; then
  ADMIN_PASS="$(cat "$ADMIN_PASS_FILE")"
else
  ADMIN_PASS="$(openssl rand -base64 12 | tr -d '=+/' | cut -c1-12)"
  echo -n "$ADMIN_PASS" > "$ADMIN_PASS_FILE"
  chmod 600 "$ADMIN_PASS_FILE"
fi

cat > "${PROJECT_DIR}/.env" << ENVFILE
PORT=3002
NODE_ENV=production
ADMIN_USER=admin
ADMIN_PASS=${ADMIN_PASS}
JWT_SECRET=${JWT_SECRET}
DB_HOST=localhost
DB_PORT=5432
DB_NAME=${DB_NAME}
DB_USER=${DB_USER}
DB_PASSWORD=${DB_PASSWORD}
DOMAIN=${DOMAIN}
ENVFILE
chmod 600 "${PROJECT_DIR}/.env"

# 4. Dependências Node
log "Instalando dependências Node.js..."
cd "$PROJECT_DIR"
npm install --omit=dev --no-audit --no-fund

# 5. Nginx: config temporária só-HTTP para emitir o certificado
log "Configurando Nginx..."
cat > /etc/nginx/sites-available/financeiro << 'NGINXHTTP'
server {
    listen 80;
    server_name financeiro.ricardolima.dev.br;
    location / {
        proxy_pass http://localhost:3002;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}
NGINXHTTP
ln -sf /etc/nginx/sites-available/financeiro /etc/nginx/sites-enabled/financeiro
nginx -t
systemctl reload nginx

# 6. SSL (se ainda não existir)
if [ ! -d "/etc/letsencrypt/live/${DOMAIN}" ]; then
  log "Obtendo certificado SSL via Let's Encrypt..."
  certbot certonly --nginx -d "$DOMAIN" --non-interactive --agree-tos \
    --register-unsafely-without-email --keep-until-expiring || warn "Falha no certbot — execute manualmente depois."
fi

# 7. Config final com HTTPS
if [ -d "/etc/letsencrypt/live/${DOMAIN}" ]; then
  cp "${PROJECT_DIR}/scripts/nginx-financeiro.conf" /etc/nginx/sites-available/financeiro
  nginx -t
  systemctl reload nginx
fi

# 8. Serviço systemd
log "Configurando serviço financeiro..."
cat > /etc/systemd/system/financeiro.service << SERVICEDATA
[Unit]
Description=Rota Financeira - Gestao Financeira Motorista
After=network.target postgresql.service

[Service]
Type=simple
User=root
WorkingDirectory=${PROJECT_DIR}
EnvironmentFile=${PROJECT_DIR}/.env
ExecStart=/usr/bin/node server.js
Restart=always
RestartSec=5

[Install]
WantedBy=multi-user.target
SERVICEDATA

systemctl daemon-reload
systemctl enable financeiro
systemctl restart financeiro

# 9. Status
sleep 2
log "========================================"
log "  SETUP CONCLUÍDO!"
log "========================================"
log "URL: https://${DOMAIN}"
log "Usuário: admin"
log "Senha:   $(cat "${PROJECT_DIR}/.admin_pass")"
log "  (também salva em ${PROJECT_DIR}/.admin_pass)"
log "========================================"
systemctl is-active financeiro && log "Serviço financeiro: ATIVO" || warn "Serviço financeiro: FALHOU — veja: journalctl -u financeiro -n 50"
