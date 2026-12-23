#!/usr/bin/env bash
# MOTORIA KIDS — Ubuntu VPS-ке орнату скрипті
# Қолдану:
#   bash setup.sh                 — IP арқылы (http://СЕРВЕР_IP)
#   bash setup.sh motoria.kz      — домен + HTTPS (домен алдын ала серверге бағытталуы керек)
# Қайта іске қоссаңыз — сайтты жаңартады, студенттер мен видеолар сақталады.
set -euo pipefail

DOMAIN="${1:-}"
APP_DIR=/opt/motoria
DATA_DIR=/var/lib/motoria
# Домен әкімші панелінде («Баптаулар» → HTTPS) берілген болса, соны аламыз
if [ -z "$DOMAIN" ] && [ -f "$DATA_DIR/https-domain" ]; then
  DOMAIN="$(tr -cd 'a-z0-9.-' < "$DATA_DIR/https-domain" | head -c 200)"
fi
SRC_DIR="$(cd "$(dirname "$0")" && pwd)"

if [ "$(id -u)" -ne 0 ]; then echo "root ретінде іске қосыңыз (sudo bash setup.sh)"; exit 1; fi

echo ">>> 1/6 Пакеттер орнатылуда..."
export DEBIAN_FRONTEND=noninteractive
export HOME="${HOME:-/root}"
APT="apt-get -o DPkg::Lock::Timeout=900"
# Сервер жаңа іске қосылғанда жүйелік жаңарту жүріп жатуы мүмкін — оны күтеміз
echo 'DPkg::Lock::Timeout "900";' > /etc/apt/apt.conf.d/90motoria-lock
# Алғашқы іске қосылғандағы unattended-upgrades аяқталғанша күтеміз (ең көбі 30 минут)
# (Тек нағыз жаңартуды тексереміз: unattended-upgrade-shutdown әрдайым жұмыс істеп тұрады)
for i in $(seq 1 180); do
  pgrep -f '/usr/bin/unattended-upgrade( |$)' >/dev/null || break
  [ $((i % 6)) -eq 1 ] && echo "Жүйелік жаңарту аяқталуын күтудеміз..."
  sleep 10
done
echo 'DPkg::Lock::Timeout "3600";' > /etc/apt/apt.conf.d/90motoria-lock
# apt бос болмаса (фондағы жаңарту), сәтсіз болса 30 секундтан кейін қайталаймыз
APT=apt_retry
apt_retry() {
  for n in $(seq 1 30); do
    apt-get -o DPkg::Lock::Timeout=3600 "$@" && return 0
    echo "apt бос емес, 30 секундтан кейін қайталанады ($n/30)..."; sleep 30
    dpkg --configure -a || true
  done
  return 1
}
# Бұрын үзіліп қалған орнату болса, түзетеміз
dpkg --configure -a || true
$APT update -y
$APT install -y curl ca-certificates nginx rsync

echo ">>> 2/6 Node.js 22 орнатылуда..."
NODE_MAJOR=$(node -v 2>/dev/null | sed -E 's/^v([0-9]+).*/\1/' || echo 0)
if [ "${NODE_MAJOR:-0}" -lt 22 ]; then
  for i in 1 2 3 4 5; do curl -fsSL https://deb.nodesource.com/setup_22.x -o /tmp/nodesource.sh && break; sleep 15; done
  for n in $(seq 1 10); do bash /tmp/nodesource.sh && break; echo "Қайталанады..."; sleep 30; done
  $APT install -y nodejs
fi
node -v

echo ">>> 3/6 Сайт файлдары көшірілуде..."
id motoria >/dev/null 2>&1 || useradd --system --home "$APP_DIR" --shell /usr/sbin/nologin motoria
mkdir -p "$APP_DIR" "$DATA_DIR"
rsync -a --delete --exclude node_modules --exclude data --exclude setup.sh "$SRC_DIR"/ "$APP_DIR"/
cd "$APP_DIR"
npm install --omit=dev --no-audit --no-fund
chown -R motoria:motoria "$APP_DIR" "$DATA_DIR"

SECURE=0
[ -n "$DOMAIN" ] && SECURE=1

echo ">>> 4/6 Сервис іске қосылуда..."
cat > /etc/systemd/system/motoria.service <<EOF
[Unit]
Description=MOTORIA KIDS course site
After=network.target

[Service]
User=motoria
WorkingDirectory=$APP_DIR
Environment=PORT=3000
Environment=DATA_DIR=$DATA_DIR
Environment=SECURE_COOKIES=$SECURE
EnvironmentFile=-/etc/motoria.env
ExecStart=/usr/bin/node --disable-warning=ExperimentalWarning server.js
Restart=always
RestartSec=3

[Install]
WantedBy=multi-user.target
EOF
# Әкімші паролін алдын ала беру (cloud-init арқылы орнатқанда): ADMIN_PASSWORD=... bash setup.sh
if [ -n "${ADMIN_PASSWORD:-}" ] && [ ! -f "$DATA_DIR/motoria.db" ]; then
  umask 077
  printf 'ADMIN_PASSWORD=%s\n' "$ADMIN_PASSWORD" > /etc/motoria.env
fi
systemctl daemon-reload
systemctl enable motoria >/dev/null
systemctl restart motoria
sleep 4
rm -f /etc/motoria.env

echo ">>> 5/6 nginx бапталуда..."
SERVER_NAME="${DOMAIN:-_}"
cat > /etc/nginx/sites-available/motoria <<EOF
server {
    listen 80 default_server;
    listen [::]:80 default_server;
    server_name $SERVER_NAME;

    client_max_body_size 8G;
    proxy_request_buffering off;
    proxy_read_timeout 3600s;
    proxy_send_timeout 3600s;

    location / {
        proxy_pass http://127.0.0.1:3000;
        proxy_http_version 1.1;
        proxy_set_header Host \$host;
        proxy_set_header X-Forwarded-For \$remote_addr;
        proxy_set_header X-Forwarded-Proto \$scheme;
    }
}
EOF
rm -f /etc/nginx/sites-enabled/default
ln -sf /etc/nginx/sites-available/motoria /etc/nginx/sites-enabled/motoria
nginx -t
systemctl reload nginx

if command -v ufw >/dev/null && ufw status | grep -q "Status: active"; then
  ufw allow 'Nginx Full' >/dev/null || true
fi

if [ -n "$DOMAIN" ]; then
  echo ">>> 6/6 HTTPS сертификаты алынуда ($DOMAIN)..."
  $APT install -y certbot python3-certbot-nginx
  DOMS=(-d "$DOMAIN")
  getent hosts "www.$DOMAIN" >/dev/null && DOMS+=(-d "www.$DOMAIN")
  if certbot --nginx "${DOMS[@]}" --non-interactive --agree-tos --register-unsafely-without-email --redirect --keep-until-expiring > /tmp/certbot.log 2>&1; then
    echo "ok $DOMAIN $(date -u +%F)" > "$DATA_DIR/https-status"
    URL="https://$DOMAIN"
  else
    # Сертификат алынбаса, сайт http арқылы жұмысын жалғастырады
    { echo "fail $DOMAIN $(date -u +%F)"; tail -n 5 /tmp/certbot.log; } > "$DATA_DIR/https-status"
    sed -i 's/^Environment=SECURE_COOKIES=1/Environment=SECURE_COOKIES=0/' /etc/systemd/system/motoria.service
    systemctl daemon-reload; systemctl restart motoria
    URL="http://$DOMAIN"
  fi
  chown motoria:motoria "$DATA_DIR/https-status"
  cat "$DATA_DIR/https-status"
else
  echo ">>> 6/6 HTTPS өткізіп жіберілді (домен көрсетілмеді)"
  URL="http://$(curl -fsS4 https://ifconfig.me 2>/dev/null || hostname -I | awk '{print $1}')"
fi

sleep 2
touch "$DATA_DIR/.installed"
echo
echo "=============================================="
echo " Сайт дайын:      $URL"
echo " Әкімші панелі:   $URL/admin"
# Сайт алғаш қосылғанда пароль файлы жасалады — пайда болғанша күтеміз (ең көбі 2 минут)
for i in $(seq 1 60); do [ -f "$DATA_DIR/ADMIN_PAROL.txt" ] && break; sleep 2; done
echo "----------------------------------------------"
if [ -f "$DATA_DIR/ADMIN_PAROL.txt" ]; then
  cat "$DATA_DIR/ADMIN_PAROL.txt"
else
  journalctl -u motoria --no-pager 2>/dev/null | grep -E 'Әкімші (логині|паролі)' | tail -n 2 || true
  echo "(Пароль табылмады. Сайт журналы:)"; journalctl -u motoria --no-pager -n 15 2>/dev/null || true
fi
echo "=============================================="
