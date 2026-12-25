#!/bin/sh
# Kembalikan isi database dari sebuah cadangan. Dijalankan di server:
#   cd /opt/karsa && sh app/deploy/pulihkan.sh cadangan/karsa-2026-12-25.dump
# Database yang sekarang tidak dihapus, hanya diganti namanya. Lampiran (folder berkas/ atau R2) tidak ikut berubah.
set -eu
berkas=${1:?Sebutkan berkas cadangannya, misalnya cadangan/karsa-2026-12-25.dump}
cd /opt/karsa
sql() { docker exec karsa-db psql -qU karsa -d postgres -v ON_ERROR_STOP=1 "$@"; }

docker exec -i karsa-db pg_restore -l < "$berkas" > /dev/null || { echo "Berkasnya rusak atau bukan cadangan."; exit 1; }
lama="karsa_lama_$(date +%Y%m%d%H%M%S)"
docker compose stop karsa karsa-cadangan
sql -c "alter database karsa rename to $lama" -c "create database karsa"
if docker exec -i karsa-db pg_restore -U karsa -d karsa --single-transaction < "$berkas"; then
  docker compose up -d --wait
  echo "Selesai. Data sebelumnya masih ada di database $lama. Kalau sudah yakin, hapus dengan:"
  echo "  docker exec karsa-db dropdb -U karsa $lama"
else
  sql -c "drop database karsa" -c "alter database $lama rename to karsa"
  docker compose up -d --wait
  echo "Gagal dipulihkan. Data yang tadi sudah dikembalikan seperti semula."
  exit 1
fi
