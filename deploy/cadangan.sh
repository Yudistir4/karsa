#!/bin/sh
# Satu salinan database per hari, dibuat setelah jam 3 pagi. Yang disimpan 14 salinan terbaru.
# Memulihkan: lihat pulihkan.sh. Menyalin ke komputer lain: pnpm ambil-cadangan.
trap 'exit 0' TERM INT
export PGPASSWORD="$POSTGRES_PASSWORD"
while :; do
  hasil="/cadangan/karsa-$(date +%F).dump"
  if [ ! -s "$hasil" ] && [ "$(date +%H)" -ge 3 ]; then
    # Dihitung per jumlah, bukan umur: kalau cadangan berhari-hari gagal, yang terakhir berhasil tetap ada.
    rm -f /cadangan/*.sementara
    ls -1 /cadangan/karsa-20*.dump 2>/dev/null | sort -r | tail -n +14 | xargs -r rm -f
    if pg_dump -h karsa-db -U karsa -Fc -f "$hasil.sementara" karsa; then
      mv "$hasil.sementara" "$hasil"
      echo "$(date '+%F %T') cadangan jadi: $(du -h "$hasil" | cut -f1)"
    else
      rm -f "$hasil.sementara"
      echo "$(date '+%F %T') cadangan GAGAL, dicoba lagi nanti"
    fi
  fi
  sleep 900 &
  wait $!
done
