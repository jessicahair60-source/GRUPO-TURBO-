# Migração da Evolution API v1.8.2 → v2.3.7 com PostgreSQL

O código do Grupo Turbo já suporta **v1** e **v2** via variável `EVOLUTION_API_VERSION` (padrão: `v1` para não quebrar a produção atual até o container da Evolution ser trocado).

A imagem está fixada em **`evoapicloud/evolution-api:v2.3.7`** (não use `latest`: a partir da `2.4.0` a Evolution API exige ativação de licença e retorna `503 LICENSE_REQUIRED`).

## Passo a passo na VPS / Dokploy

1. **Verifique se não há PM2 + Dokploy disputando a porta `3100`:**
   ```bash
   pm2 list
   crontab -l | grep watchdog
   ```
   Se estiver rodando no **Dokploy**, pare/remova o `grupo-turbo` do PM2 e desative o cron do `watchdog.sh`.

2. **Configure o `.env` da Evolution v2** (no mesmo diretório do `docker-compose.evolution-v2.yml`):
   ```env
   EVOLUTION_PORT=8080
   EVOLUTION_API_TOKEN=<mesmo token atual do Grupo Turbo>
   EVOLUTION_POSTGRES_DB=evolution_db
   EVOLUTION_POSTGRES_USER=evolution
   EVOLUTION_POSTGRES_PASSWORD=<senha forte para o banco da Evolution>
   ```

3. **Pare o container v1.8.2 antigo (mantendo o backup do volume):**
   ```bash
   docker stop evolution_api
   docker rename evolution_api evolution_api_v1_backup
   ```

4. **Suba o stack v2.3.7 + PostgreSQL 15:**
   ```bash
   docker compose -f docker-compose.evolution-v2.yml up -d
   docker compose -f docker-compose.evolution-v2.yml ps
   ```
   Aguarde `evolution_postgres` ficar `healthy` e teste:
   ```bash
   curl -s -H "apikey: $EVOLUTION_API_TOKEN" http://127.0.0.1:8080/instance/fetchInstances
   ```

5. **Atualize as variáveis do Grupo Turbo (Dokploy ou `.env`):**
   ```env
   EVOLUTION_API_VERSION=v2
   WEBHOOK_BASE_URL=https://zapcatalago.online
   EVOLUTION_WEBHOOK_SECRET=<opcional, mas recomendado>
   ```
   Faça redeploy/restart do `grupo-turbo`.

6. **Reconecte a sessão do WhatsApp (QR Code):**
   Ao migrar da v1 (arquivos) para v2 (PostgreSQL), será necessário escanear o QR Code uma única vez. Depois disso, a sessão fica persistida no PostgreSQL da Evolution.

## Rollback rápido (se precisar voltar para v1.8.2)
```bash
docker compose -f docker-compose.evolution-v2.yml down
docker rename evolution_api_v1_backup evolution_api
docker start evolution_api
```
E volte `EVOLUTION_API_VERSION=v1` no Grupo Turbo.
