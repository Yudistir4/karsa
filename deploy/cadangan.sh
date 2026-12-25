#!/bin/sh
# Satu salinan database per hari, dibuat setelah jam 3 pagi. Yang lebih tua dari 14 hari dihapus.
# Memulihkan: docker exec -i karsa-db pg_restore -U karsa -d karsa --clean --if-exists < cadangan/karsa-2026-12-25.dump
export PGPASSWORD="$POSTGRES_PASSWORD"
while :; do
  hasil="/cadangan/karsa-$(date +%F).dump"
  if [ ! -s "$hasil" ] && [ "$(date +%H)" -ge 3 ]; then
    if pg_dump -h karsa-db -U karsa -Fc -f "$hasil.sementara" karsa; then
      mv "$hasil.sementara" "$hasil"
      echo "$(date '+%F %T') cadangan jadi: $(du -h "$hasil" | cut -f1)"
      find /cadangan -name 'karsa-*.dump' -mtime +14 -delete
    else
      echo "$(date '+%F %T') cadangan GAGAL, dicoba lagi nanti"
    fi
  fi
  sleep 900 &
  wait $!
done
