#!/bin/sh
# Grava segredos no .env sem eles aparecerem na tela nem no histórico do shell, e sobe de novo.
# Uso (do seu computador): ssh -t usuario@vps 'sh ~/breakthesystems/deploy/definir-segredos.sh'
# Só algumas chaves: ... definir-segredos.sh GOOGLE_CLIENT_ID GOOGLE_CLIENT_SECRET
# Deixe em branco (só Enter) o que não quiser mudar.
set -eu
cd "$(dirname "$0")/.."
[ -f .env ] || { echo "sem .env em $(pwd)" >&2; exit 1; }
keys="${*:-STRIPE_SECRET_KEY STRIPE_WEBHOOK_SECRET PUBLIC_TURNSTILE_SITEKEY TURNSTILE_SECRET GOOGLE_CLIENT_ID GOOGLE_CLIENT_SECRET SMTP_PASS TELEGRAM_BOT_TOKEN}"
for k in $keys; do
  printf '%s: ' "$k"
  stty -echo; read -r v; stty echo; echo
  [ -z "$v" ] && continue
  case "$v" in *'|'*|*' '*) echo "  valor com | ou espaço; ignorado" >&2; continue ;; esac
  if grep -q "^$k=" .env; then sed -i "s|^$k=.*|$k=$v|" .env; else echo "$k=$v" >> .env; fi
  echo "  $k gravado"
done
files="-f docker-compose.yml"
[ -n "$(grep '^PROXY_NETWORK=' .env | cut -d= -f2)" ] && files="$files -f deploy/compose.proxy.yml"
# a chave pública do Turnstile entra no build do site, por isso o --build
docker compose -p breakthesystems $files up -d --build
