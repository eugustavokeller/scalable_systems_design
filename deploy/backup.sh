#!/bin/sh
# Backup diário do Postgres para FORA da VPS (docs/PUBLICACAO.md, seção Backup).
# Requer o rclone com um remoto S3/B2/R2 e, por cima dele, um remoto do tipo `crypt` (a política de
# privacidade promete backups criptografados): BACKUP_REMOTE aponta para o crypt, ex.: sqe-crypt:
# Na crontab da VPS:
#   15 3 * * * cd /caminho/do/projeto && BACKUP_REMOTE=sqe-crypt: sh deploy/backup.sh >> backup.log 2>&1
set -eu
: "${BACKUP_REMOTE:?defina BACKUP_REMOTE (ex.: sqe-crypt:)}"
# o dump tem e-mails e perfis: só sai da VPS criptografado
remote_name="${BACKUP_REMOTE%%:*}"
rclone listremotes --long | grep -Eq "^${remote_name}:[[:space:]]+crypt\b" || {
  echo "backup: $remote_name não é um remoto crypt do rclone; veja docs/PUBLICACAO.md (Backup)" >&2
  exit 1
}
KEEP_DAYS="${KEEP_DAYS:-30}"
dir="$(mktemp -d)"
trap 'rm -rf "$dir"' EXIT
file="$dir/sqe-$(date +%F-%H%M).dump"
docker compose exec -T postgres pg_dump -U sqe -Fc sqe > "$file"
# um dump vazio ou truncado não pode substituir os bons
[ "$(wc -c < "$file")" -gt 1024 ] || { echo "backup: dump pequeno demais, abortando" >&2; exit 1; }
rclone copy "$file" "$BACKUP_REMOTE/"
rclone delete --min-age "${KEEP_DAYS}d" "$BACKUP_REMOTE/"
echo "backup: $(basename "$file") enviado para $BACKUP_REMOTE"
