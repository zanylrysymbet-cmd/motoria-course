#!/usr/bin/env bash
# Бір жолдық орнату:  curl -fsSL https://raw.githubusercontent.com/zanylrysymbet-cmd/motoria-course/main/install.sh | bash
# Доменмен:           curl -fsSL https://raw.githubusercontent.com/zanylrysymbet-cmd/motoria-course/main/install.sh | bash -s motoria.kz
set -euo pipefail
DOMAIN="${1:-}"
TMP=$(mktemp -d)
echo ">>> Сайт файлдары GitHub-тан жүктелуде..."
for i in 1 2 3 4 5 6 7 8 9 10; do
  curl -fsSL https://github.com/zanylrysymbet-cmd/motoria-course/archive/refs/heads/main.tar.gz | tar -xz -C "$TMP" && break
  echo "Жүктеу сәтсіз, 15 секундтан кейін қайталанады..."; sleep 15
done
bash "$TMP"/motoria-course-main/setup.sh "$DOMAIN"
rm -rf "$TMP"
