# Isinya tinggal disalin: web dan server sudah dibangun di komputer pengirim (deploy/kirim.mjs).
FROM node:24-alpine
ENV NODE_ENV=production KARSA_ROOT=/app HOST=0.0.0.0 PORT=8080 FILES_DIR=/berkas
LABEL karsa=1
WORKDIR /app
COPY apps/web/dist apps/web/dist
COPY apps/api/drizzle drizzle
COPY apps/api/dist server
USER node
EXPOSE 8080
CMD ["node", "server/main.mjs"]
