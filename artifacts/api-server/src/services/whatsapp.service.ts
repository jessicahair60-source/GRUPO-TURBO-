import { EventEmitter } from 'events';
import fs from 'fs';
import path from 'path';
import { logger } from '../lib/logger.js';
import { restoreSession } from '../lib/session-backup.js';
import { resolveMediaPath } from '../lib/media-store.js';

const tenantStates = new Map<number, WhatsAppState>();
const tenantEvents = new Map<number, EventEmitter>();

export type ConnectionStatus = 'disconnected' | 'initializing' | 'qr_ready' | 'code_ready' | 'authenticated' | 'ready' | 'auth_failure';
export type AuthMethod = 'qr' | 'phone';

interface WhatsAppState {
  status: ConnectionStatus;
  instanceId: string | null;
  instanceCreatedAt: string | null;
  qrCode: string | null;
  qrCodeDataUrl: string | null;
  pairingCode: string | null;
  authMethod: AuthMethod | null;
  pairingPhone: string | null;
  lastError: string | null;
  phoneNumber: string | null;
  userName: string | null;
  client: null;
  initializingAt: Date | null;
  manualDisconnect: boolean;
  wasAuthenticated: boolean;
  reconnecting: boolean;
  healthFailures: number;
  reconnectAttempts: number;
  reconnectTimeout: NodeJS.Timeout | null;
  lastConnectedAt: Date | null;
  lastDisconnectedAt: Date | null;
  dropTimeout: NodeJS.Timeout | null;
  resetAt: number;
}

function defaultState(): WhatsAppState {
  return {
    status: 'disconnected',
    instanceId: null,
    instanceCreatedAt: null,
    qrCode: null,
    qrCodeDataUrl: null,
    pairingCode: null,
    authMethod: null,
    pairingPhone: null,
    lastError: null,
    phoneNumber: null,
    userName: null,
    client: null,
    initializingAt: null,
    manualDisconnect: false,
    wasAuthenticated: false,
    reconnecting: false,
    healthFailures: 0,
    reconnectAttempts: 0,
    reconnectTimeout: null,
    lastConnectedAt: null,
    lastDisconnectedAt: null,
    dropTimeout: null,
    resetAt: 0,
  };
}

function getState(tenantId: number): WhatsAppState {
  if (!tenantStates.has(tenantId)) {
    tenantStates.set(tenantId, defaultState());
  }
  return tenantStates.get(tenantId)!;
}

export function cancelPendingReconnect(tenantId: number): void {
  const state = getState(tenantId);
  if (state.reconnectTimeout) {
    clearTimeout(state.reconnectTimeout);
    state.reconnectTimeout = null;
  }
  state.reconnecting = false;
}

// A Evolution API já se reconecta sozinha. Estes intervalos só servem para conferir
// se ela conseguiu; nunca abrimos uma segunda conexão enquanto ela está tentando.
const backoffDelays = [15000, 30000, 60000, 120000, 300000];
const DROP_GRACE_MS = 25_000;
const RESET_EVENT_WINDOW_MS = 15_000;
const PAIRING_POLL_MS = 3_000;
const PAIRING_CODE_TIMEOUT_MS = 60_000;
const PAIRING_TOTAL_TIMEOUT_MS = 5 * 60_000;
const MAX_MISSING_INSTANCE_ATTEMPTS = 4;
const CODE_ERROR_MESSAGE = 'Não foi possível gerar o código agora. Tente novamente em instantes.';

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

function isPairing(state: WhatsAppState): boolean {
  return !state.wasAuthenticated &&
    (state.status === 'initializing' || state.status === 'qr_ready' || state.status === 'code_ready');
}

function clearDropTimeout(state: WhatsAppState): void {
  if (state.dropTimeout) {
    clearTimeout(state.dropTimeout);
    state.dropTimeout = null;
  }
}

async function markReady(tenantId: number, wuid?: unknown): Promise<void> {
  const state = getState(tenantId);
  const events = getEventsForTenant(tenantId);
  state.status = 'ready';
  state.phoneNumber = wuid ? String(wuid).split('@')[0] ?? state.phoneNumber : state.phoneNumber;
  state.lastError = null;
  state.qrCode = null;
  state.qrCodeDataUrl = null;
  state.pairingCode = null;
  state.wasAuthenticated = true;
  state.healthFailures = 0;
  state.reconnectAttempts = 0;
  state.lastConnectedAt = new Date();
  clearDropTimeout(state);
  cancelPendingReconnect(tenantId);
  events.emit('ready');
  events.emit('status', state.status);
  const { backupSession } = await import('../lib/session-backup.js');
  await backupSession(tenantId);
}

/**
 * Oscilação curta: a Evolution costuma voltar sozinha em segundos. Só mostramos
 * "desconectado" se ela continuar fora depois da tolerância.
 */
function handleConnectionDrop(tenantId: number): void {
  const state = getState(tenantId);
  if (state.status !== 'ready' || state.manualDisconnect || state.dropTimeout) return;
  state.lastDisconnectedAt = new Date();
  state.dropTimeout = setTimeout(async () => {
    state.dropTimeout = null;
    if (state.status !== 'ready' || state.manualDisconnect) return;
    try {
      const conn = await evolutionRequest('GET', `/instance/connectionState/tenant_${tenantId}`);
      if (conn?.instance?.state === 'open') return;
    } catch (err) {
      logger.warn({ tenantId, err: String(err) }, '[RECONNECT] Falha ao conferir queda de conexão');
    }
    if (state.status !== 'ready' || state.manualDisconnect) return;
    state.status = 'disconnected';
    getEventsForTenant(tenantId).emit('status', state.status);
    void scheduleAutoReconnect(tenantId);
  }, DROP_GRACE_MS);
}

/** Aplica o QR ou o código de 8 dígitos, conforme o método escolhido. Devolve true se há algo para mostrar. */
async function applyPairingData(tenantId: number, raw: any): Promise<boolean> {
  const state = getState(tenantId);
  const events = getEventsForTenant(tenantId);
  const qr = raw?.qrcode && typeof raw.qrcode === 'object' ? raw.qrcode : raw;
  if (!qr) return false;

  if (state.authMethod === 'phone') {
    const code = qr.pairingCode;
    if (!code) return false;
    if (state.status === 'code_ready' && state.pairingCode === code) return true;
    state.status = 'code_ready';
    state.pairingCode = String(code);
    state.qrCode = null;
    state.qrCodeDataUrl = null;
    events.emit('code', state.pairingCode);
    events.emit('status', state.status);
    logger.info({ tenantId }, '[PAIRING] Código de pareamento pronto');
    return true;
  }

  const text = typeof qr.code === 'string' ? qr.code : typeof raw?.qrcode === 'string' ? raw.qrcode : '';
  let dataUrl: string | null = null;
  if (qr.base64) {
    const b64 = String(qr.base64);
    dataUrl = b64.startsWith('data:image') ? b64 : `data:image/png;base64,${b64}`;
  } else if (text) {
    const { default: QRCode } = await import('qrcode');
    dataUrl = await QRCode.toDataURL(text);
  }
  if (!dataUrl) return false;
  if (state.status === 'qr_ready' && state.qrCodeDataUrl === dataUrl) return true;
  state.status = 'qr_ready';
  state.qrCodeDataUrl = dataUrl;
  state.qrCode = text;
  events.emit('qr', state.qrCode);
  events.emit('status', state.status);
  logger.info({ tenantId }, '[PAIRING] QR Code pronto');
  return true;
}

/**
 * Acompanha o pareamento direto na Evolution, sem depender do webhook: busca o
 * código quando fica pronto, renova quando expira e percebe a conexão na hora.
 */
async function watchPairing(tenantId: number, attemptId: string): Promise<void> {
  const state = getState(tenantId);
  const instanceName = `tenant_${tenantId}`;
  const startedAt = Date.now();
  const active = () => state.instanceId === attemptId && !state.manualDisconnect && isPairing(state);

  while (active()) {
    await sleep(PAIRING_POLL_MS);
    if (!active()) return;
    try {
      const conn = await evolutionRequest('GET', `/instance/connectionState/${instanceName}`);
      if (!active()) return;
      const waState = conn?.instance?.state;
      if (waState === 'open') {
        await markReady(tenantId, conn?.instance?.wuid);
        startTrial(tenantId);
        return;
      }
      // Em 'connecting' o /connect apenas devolve o código atual (não abre outra conexão).
      if (waState === 'connecting') {
        const res = await evolutionRequest('GET', `/instance/connect/${instanceName}`);
        if (!active()) return;
        await applyPairingData(tenantId, res);
      }
    } catch (err) {
      logger.warn({ tenantId, err: String(err) }, '[PAIRING] Falha ao consultar pareamento');
    }
    if (!active()) return;

    const elapsed = Date.now() - startedAt;
    const noCode = state.status === 'initializing' && elapsed > PAIRING_CODE_TIMEOUT_MS;
    if (noCode || elapsed > PAIRING_TOTAL_TIMEOUT_MS) {
      logger.warn({ tenantId, noCode }, '[PAIRING] Pareamento encerrado sem conexão');
      await removeInstance(tenantId);
      if (!active()) return;
      state.status = 'disconnected';
      state.qrCode = null;
      state.qrCodeDataUrl = null;
      state.pairingCode = null;
      state.lastError = noCode ? CODE_ERROR_MESSAGE : 'O código expirou. Gere um novo para conectar.';
      getEventsForTenant(tenantId).emit('status', state.status);
      return;
    }
  }
}

function startTrial(tenantId: number): void {
  void import('../lib/trial.js')
    .then(({ startTrialClock }) => startTrialClock(tenantId))
    .catch((err) => logger.warn({ err, tenantId }, 'Falha ao iniciar cronômetro de teste gratuito'));
}

/** Remove a instância. A Evolution v1 recusa apagar uma instância aberta, então faz logout antes. */
async function removeInstance(tenantId: number): Promise<void> {
  const instanceName = `tenant_${tenantId}`;
  const state = getState(tenantId);
  state.resetAt = Date.now();
  try {
    const conn = await evolutionRequest('GET', `/instance/connectionState/${instanceName}`);
    if (conn?.instance?.state === 'open') {
      await evolutionRequest('DELETE', `/instance/logout/${instanceName}`);
      await sleep(2000);
    }
    await evolutionRequest('DELETE', `/instance/delete/${instanceName}`);
  } catch (err) {
    if (err instanceof EvolutionApiError && err.status === 404) return;
    logger.error({ err: String(err), tenantId }, 'Erro ao remover instância na Evolution API');
  }
  state.resetAt = Date.now();
}

export async function scheduleAutoReconnect(tenantId: number): Promise<void> {
  const state = getState(tenantId);
  const events = getEventsForTenant(tenantId);

  if (state.manualDisconnect || state.status === 'ready' || state.status === 'auth_failure') {
    return;
  }

  if (state.status === 'initializing') {
    if (!isInitializingStale(state)) {
      return;
    }
    logger.warn({ tenantId, initializingAt: state.initializingAt }, '[RECONNECT] Estado initializing expirado — liberando para nova tentativa');
    state.status = 'disconnected';
  }

  if (state.reconnectTimeout) {
    logger.info({ tenantId }, '[RECONNECT] Tentativa de reconexão já agendada para este tenant. Ignorando.');
    return;
  }

  const attemptIdx = Math.min(state.reconnectAttempts, backoffDelays.length - 1);
  const delay = backoffDelays[attemptIdx]!;
  state.reconnectAttempts++;
  state.reconnecting = true;
  events.emit('reconnecting');
  events.emit('status', state.status);

  logger.info({ tenantId, attempt: state.reconnectAttempts, delayMs: delay }, '[RECONNECT] Agendando reconexão automática por tenant');

  state.reconnectTimeout = setTimeout(async () => {
    state.reconnectTimeout = null;
    state.reconnecting = false;
    try {
      await initializeClient(tenantId);
    } catch (err) {
      logger.error({ tenantId, err: String(err) }, '[RECONNECT] Falha na tentativa de reconexão');
      if (!state.manualDisconnect && state.status !== 'ready') {
        void scheduleAutoReconnect(tenantId);
      }
    }
  }, delay);
}

export function getEventsForTenant(tenantId: number): EventEmitter {
  if (!tenantEvents.has(tenantId)) {
    tenantEvents.set(tenantId, new EventEmitter());
  }
  return tenantEvents.get(tenantId)!;
}

/** @deprecated Use getEventsForTenant(tenantId) instead */
export const whatsappEvents = new EventEmitter();

export function supportsPairingCode(): boolean {
  // Evolution API naturally supports phone pairing codes
  return true;
}

function sanitizePhone(raw: string): string {
  const digits = (raw || '').replace(/\D/g, '').replace(/^0+/, '');
  // Número brasileiro digitado só com DDD: completa com o 55
  if (digits.length === 10 || (digits.length === 11 && digits[2] === '9')) return `55${digits}`;
  return digits;
}

function getMimeType(filePath: string): string {
  const ext = path.extname(filePath).toLowerCase();
  const mimes: Record<string, string> = {
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.png': 'image/png',
    '.gif': 'image/gif',
    '.webp': 'image/webp',
    '.mp4': 'video/mp4',
    '.mov': 'video/quicktime',
    '.avi': 'video/x-msvideo',
    '.mp3': 'audio/mpeg',
    '.wav': 'audio/wav',
    '.ogg': 'audio/ogg',
    '.m4a': 'audio/mp4',
    '.pdf': 'application/pdf',
    '.doc': 'application/msword',
    '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    '.xls': 'application/vnd.ms-excel',
    '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    '.zip': 'application/zip',
    '.rar': 'application/x-rar-compressed',
    '.txt': 'text/plain',
  };
  return mimes[ext] || 'application/octet-stream';
}

function getHeaders(): Record<string, string> {
  const token = process.env.EVOLUTION_API_TOKEN;
  if (!token) {
    throw new Error('Chave de API da Evolution API (EVOLUTION_API_TOKEN) não configurada.');
  }
  return {
    'Content-Type': 'application/json',
    'apikey': token
  };
}

class EvolutionApiError extends Error {
  readonly status: number;
  readonly body: string;

  constructor(status: number, body: string) {
    super(`Evolution API request failed (${status}): ${body}`);
    this.name = 'EvolutionApiError';
    this.status = status;
    this.body = body;
  }
}

const EVOLUTION_TIMEOUT_MS = 20_000;
const INITIALIZING_TIMEOUT_MS = 2 * 60 * 1000;

function isInitializingStale(state: WhatsAppState): boolean {
  if (state.status !== 'initializing') return false;
  if (!state.initializingAt) return true;
  return Date.now() - state.initializingAt.getTime() > INITIALIZING_TIMEOUT_MS;
}

function isEvolutionV2(): boolean {
  return (process.env.EVOLUTION_API_VERSION || 'v1').trim().toLowerCase().startsWith('v2');
}

function getWebhookUrl(): string | null {
  const rawBase =
    process.env.WEBHOOK_BASE_URL ||
    process.env.SERVER_URL ||
    (process.env.REPLIT_DEV_DOMAIN ? `https://${process.env.REPLIT_DEV_DOMAIN}` : '');
  const baseUrl = rawBase.trim().replace(/\/+$/, '');
  if (!baseUrl) return null;

  const secret = process.env.EVOLUTION_WEBHOOK_SECRET;
  const query = secret ? `?token=${encodeURIComponent(secret)}` : '';
  return `${baseUrl}/api/whatsapp/webhook${query}`;
}

function isLogoutStatusReason(reason: unknown): boolean {
  if (reason === 401 || reason === '401') return true;
  if (typeof reason === 'string' && reason.toLowerCase().includes('logout')) return true;
  return false;
}

async function configureWebhook(tenantId: number, instanceName: string, bestEffort = false): Promise<void> {
  const webhookUrl = getWebhookUrl();
  if (!webhookUrl) {
    logger.warn(
      { tenantId },
      'WEBHOOK_BASE_URL / SERVER_URL não configurado nas variáveis de ambiente. Webhook de atualização do WhatsApp pode não funcionar.'
    );
    return;
  }

  const v2 = isEvolutionV2();
  const secret = process.env.EVOLUTION_WEBHOOK_SECRET;
  const events = ['CONNECTION_UPDATE', 'QRCODE_UPDATED'];
  const payload = v2
    ? {
        webhook: {
          enabled: true,
          url: webhookUrl,
          webhookByEvents: false,
          events,
          ...(secret ? { headers: { 'x-webhook-secret': secret } } : {}),
        },
      }
    : {
        enabled: true,
        url: webhookUrl,
        webhook_by_events: false,
        events,
      };

  try {
    logger.info({ tenantId, apiVersion: v2 ? 'v2' : 'v1', webhookUrl: webhookUrl.split('?')[0] }, 'Configurando Webhook na Evolution API');
    await evolutionRequest('POST', `/webhook/set/${instanceName}`, payload);
  } catch (err) {
    if (bestEffort) {
      logger.warn({ tenantId, err: String(err) }, '[WEBHOOK] Falha ao atualizar webhook da instância (continuando)');
      return;
    }
    throw err;
  }
}

async function evolutionRequest<T = any>(
  method: string,
  endpoint: string,
  body?: any,
  timeoutMs: number = EVOLUTION_TIMEOUT_MS,
): Promise<T> {
  const baseUrl = process.env.EVOLUTION_API_URL;
  if (!baseUrl) {
    throw new Error('Endereço da Evolution API (EVOLUTION_API_URL) não configurado.');
  }

  const cleanUrl = baseUrl.endsWith('/') ? baseUrl.slice(0, -1) : baseUrl;
  const url = `${cleanUrl}${endpoint}`;

  logger.info({ method, url }, `Evolution API Request`);
  const response = await fetch(url, {
    method,
    headers: getHeaders(),
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(timeoutMs),
  });

  if (!response.ok) {
    const errorText = await response.text();
    logger.error({ status: response.status, errorText, url }, 'Evolution API Error Response');
    throw new EvolutionApiError(response.status, errorText);
  }

  const text = await response.text();
  if (!text) return undefined as T;
  return JSON.parse(text) as T;
}

export interface InitializeOptions {
  method?: AuthMethod;
  phoneNumber?: string;
  /** true = a pessoa pediu um código novo; false = restaurar/reconectar a sessão salva */
  fresh?: boolean;
}

export async function initializeClient(tenantId: number, options: InitializeOptions = {}): Promise<void> {
  const state = getState(tenantId);
  const events = getEventsForTenant(tenantId);
  const method: AuthMethod = options.method ?? 'qr';
  const fresh = options.fresh === true;

  if (state.status === 'initializing' && isInitializingStale(state)) {
    logger.warn({ tenantId, initializingAt: state.initializingAt }, '[INSTANCE] Estado initializing expirado — resetando para permitir nova conexão');
    state.status = 'disconnected';
  }

  if (state.status === 'initializing' || state.status === 'ready' || state.status === 'qr_ready' || state.status === 'code_ready') {
    logger.info({ status: state.status, tenantId }, '[INSTANCE] initializeClient: instância já ativa ou inicializando');
    return;
  }

  cancelPendingReconnect(tenantId);
  clearDropTimeout(state);
  logger.info({ method, fresh, tenantId }, '[PASSO 1] Inicializando cliente WhatsApp via Evolution API');

  try {
    state.status = 'initializing';
    state.initializingAt = new Date();
    state.lastError = null;
    state.manualDisconnect = false;
    state.authMethod = method;
    state.pairingCode = null;
    state.pairingPhone = method === 'phone' ? sanitizePhone(options.phoneNumber ?? '') : null;
    state.wasAuthenticated = !fresh;
    if (fresh) state.reconnectAttempts = 0;
    state.qrCode = null;
    state.qrCodeDataUrl = null;

    const { randomUUID } = await import('crypto');
    const attemptId = randomUUID();
    state.instanceId = attemptId;
    state.instanceCreatedAt = new Date().toISOString();

    events.emit('status', state.status);

    if (fresh && method === 'phone' && state.pairingPhone!.length < 10) {
      state.status = 'disconnected';
      state.lastError = 'Informe o número com DDD para gerar o código.';
      events.emit('status', state.status);
      return;
    }

    const instanceName = `tenant_${tenantId}`;

    // 1. Check if the instance already exists (only treat 404 as "does not exist")
    let exists = false;
    let waState: string | undefined;
    let connWuid: string | null = null;
    try {
      const conn = await evolutionRequest('GET', `/instance/connectionState/${instanceName}`);
      exists = true;
      waState = conn?.instance?.state;
      connWuid = conn?.instance?.wuid ? String(conn.instance.wuid).split('@')[0] ?? null : null;
    } catch (err) {
      if (err instanceof EvolutionApiError && err.status === 404) {
        exists = false;
      } else {
        throw err;
      }
    }

    // Cancelado ou substituído por outra tentativa enquanto consultava
    const superseded = () => state.instanceId !== attemptId || state.manualDisconnect;
    if (superseded()) return;

    if (exists && waState === 'open') {
      // Mantém o webhook configurado (best-effort) em instâncias que já estavam abertas
      await configureWebhook(tenantId, instanceName, true);
      if (superseded()) return;
      await markReady(tenantId, connWuid);
      logger.info({ tenantId }, 'Instância já estava aberta na Evolution API');
      return;
    }

    // ── Restaurar/reconectar sessão salva ─────────────────────────────────
    if (!fresh) {
      if (!exists && state.reconnectAttempts >= MAX_MISSING_INSTANCE_ATTEMPTS) {
        logger.warn({ tenantId }, '[RECONNECT] Sessão não existe mais na Evolution — é preciso parear de novo');
        state.status = 'disconnected';
        state.wasAuthenticated = false;
        state.lastError = 'Sessão encerrada. Gere um novo código para conectar.';
        events.emit('status', state.status);
        return;
      }
      if (exists) {
        await configureWebhook(tenantId, instanceName, true);
        // Só 'close' precisa de ajuda. Em 'connecting' a Evolution já está tentando,
        // e abrir outra conexão faria uma derrubar a outra.
        if (waState === 'close') await evolutionRequest('GET', `/instance/connect/${instanceName}`);
      }
      // O webhook pode ter avisado 'open' ou um QR novo enquanto esperávamos
      if (superseded() || state.status !== 'initializing') return;
      state.status = 'disconnected';
      void scheduleAutoReconnect(tenantId);
      return;
    }

    // ── Pareamento novo: começa de uma instância limpa ────────────────────
    // Uma instância antiga guarda credenciais vencidas ou o método anterior, e aí
    // o QR/código nunca aparece.
    if (exists) {
      await removeInstance(tenantId);
      await sleep(2500);
      if (superseded()) return;
    }

    logger.info({ tenantId, method, apiVersion: isEvolutionV2() ? 'v2' : 'v1' }, 'Criando nova instância na Evolution API');
    const created = await evolutionRequest('POST', '/instance/create', {
      instanceName,
      qrcode: true,
      // O número precisa ir já na criação; depois dela a Evolution só gera QR
      ...(method === 'phone' ? { number: state.pairingPhone } : {}),
      ...(isEvolutionV2() ? { integration: 'WHATSAPP-BAILEYS' } : {}),
    }, 45_000);
    if (superseded()) return;
    await configureWebhook(tenantId, instanceName, true);
    if (superseded()) return;
    if (isPairing(state)) await applyPairingData(tenantId, created);
    void watchPairing(tenantId, attemptId);

  } catch (err) {
    const errMsg = err instanceof Error ? err.message : String(err);
    logger.error({ err: errMsg, tenantId }, 'Falha ao inicializar cliente WhatsApp via Evolution API');
    if (state.manualDisconnect) return;
    state.status = 'disconnected';
    state.lastError = fresh ? CODE_ERROR_MESSAGE : null;
    events.emit('status', state.status);
    if (!fresh) void scheduleAutoReconnect(tenantId);
  }
}

export async function destroyClient(tenantId: number, forceDelete = false): Promise<void> {
  const state = getState(tenantId);
  const events = getEventsForTenant(tenantId);
  state.manualDisconnect = true;
  cancelPendingReconnect(tenantId);
  clearDropTimeout(state);

  if (forceDelete) {
    try {
      logger.info({ tenantId }, 'Destruindo/desconectando instância na Evolution API');
      await removeInstance(tenantId);
      const { deleteSessionBackup } = await import('../lib/session-backup.js');
      await deleteSessionBackup(tenantId);
    } catch (err) {
      logger.error({ err, tenantId }, 'Erro ao deletar instância na Evolution API');
    }
    state.wasAuthenticated = false;
  } else {
    logger.info({ tenantId }, 'Backend desligando — mantendo instância da Evolution API ativa');
  }

  state.status = 'disconnected';
  state.qrCode = null;
  state.qrCodeDataUrl = null;
  state.pairingCode = null;
  state.phoneNumber = null;
  state.userName = null;
  state.lastError = null;
  events.emit('status', state.status);
}

export async function restartClient(tenantId: number): Promise<void> {
  await destroyClient(tenantId, true);
  await new Promise<void>((resolve) => setTimeout(resolve, 2000));
  await initializeClient(tenantId, { method: 'qr', fresh: true });
}

export async function sendMessage(tenantId: number, chatId: string, message: string): Promise<void> {
  const instanceName = `tenant_${tenantId}`;
  try {
    await evolutionRequest('POST', `/message/sendText/${instanceName}`, {
      number: chatId,
      text: message,
      linkPreview: true,
    });
  } catch (err) {
    void checkTenantHealth(tenantId);
    throw err;
  }
}

export async function sendMediaMessage(
  tenantId: number,
  chatId: string,
  mediaPaths: string[],
  caption: string,
): Promise<void> {
  const instanceName = `tenant_${tenantId}`;

  const resolvedPaths: string[] = [];
  for (const p of mediaPaths) {
    const rp = await resolveMediaPath(p);
    if (rp) resolvedPaths.push(rp);
  }

  for (let i = 0; i < resolvedPaths.length; i++) {
    const filePath = resolvedPaths[i]!;
    const base64Data = fs.readFileSync(filePath).toString('base64');
    const mimeType = getMimeType(filePath);
    const filename = path.basename(filePath);

    let mediaType: 'image' | 'video' | 'document' | 'audio' = 'document';
    if (mimeType.startsWith('image/')) mediaType = 'image';
    else if (mimeType.startsWith('video/')) mediaType = 'video';
    else if (mimeType.startsWith('audio/')) mediaType = 'audio';

    try {
      await evolutionRequest(
        'POST',
        `/message/sendMedia/${instanceName}`,
        {
          number: chatId,
          mediatype: mediaType,
          mimetype: mimeType,
          caption: i === 0 ? caption : '',
          media: base64Data,
          fileName: filename,
        },
        60_000,
      );
    } catch (err) {
      void checkTenantHealth(tenantId);
      throw err;
    }

    if (i < resolvedPaths.length - 1) {
      await new Promise((resolve) => setTimeout(resolve, 800));
    }
  }

  if (resolvedPaths.length === 0 && caption) {
    await sendMessage(tenantId, chatId, caption);
  }
}

export async function sendPttMessage(
  tenantId: number,
  chatId: string,
  audioPath: string,
): Promise<void> {
  const instanceName = `tenant_${tenantId}`;
  const base64Data = fs.readFileSync(audioPath).toString('base64');

  try {
    await evolutionRequest(
      'POST',
      `/message/sendWhatsAppAudio/${instanceName}`,
      {
        number: chatId,
        audio: base64Data,
      },
      60_000,
    );
  } catch (err) {
    void checkTenantHealth(tenantId);
    throw err;
  }
}

export interface MessageBlock {
  id: string;
  position: number;
  delay_seconds: number;
  type: 'text' | 'image' | 'video' | 'audio' | 'document';
  content: string;
  media_path: string | null;
  media_filename: string | null;
}

export async function sendBlocks(
  tenantId: number,
  chatId: string,
  blocks: MessageBlock[],
): Promise<void> {
  const sorted = [...blocks].sort((a, b) => a.position - b.position);
  for (let i = 0; i < sorted.length; i++) {
    const block = sorted[i]!;

    if (i > 0 && block.delay_seconds > 0) {
      await new Promise((r) => setTimeout(r, block.delay_seconds * 1000));
    }

    if (block.type === 'text') {
      if (block.content?.trim()) {
        await sendMessage(tenantId, chatId, block.content.trim());
      }
      continue;
    }

    if (!block.media_path) {
      if (block.content?.trim()) await sendMessage(tenantId, chatId, block.content.trim());
      continue;
    }

    const resolvedPath = await resolveMediaPath(block.media_path);
    if (!resolvedPath) {
      if (block.content?.trim()) await sendMessage(tenantId, chatId, block.content.trim());
      continue;
    }

    const absPath = resolvedPath;
    
    if (block.type === 'audio') {
      await sendPttMessage(tenantId, chatId, absPath);
      if (block.content?.trim()) {
        await new Promise((r) => setTimeout(r, 800));
        await sendMessage(tenantId, chatId, block.content.trim());
      }
    } else if (block.type === 'document') {
      const base64Data = fs.readFileSync(absPath).toString('base64');
      const mimeType = getMimeType(absPath);
      const filename = block.media_filename || path.basename(absPath);
      const instanceName = `tenant_${tenantId}`;
      
      try {
        await evolutionRequest(
          'POST',
          `/message/sendMedia/${instanceName}`,
          {
            number: chatId,
            mediatype: 'document',
            mimetype: mimeType,
            caption: block.content?.trim() || '',
            media: base64Data,
            fileName: filename,
          },
          60_000,
        );
      } catch (err) {
        void checkTenantHealth(tenantId);
        throw err;
      }
    } else {
      await sendMediaMessage(tenantId, chatId, [absPath], block.content?.trim() || '');
    }
  }
}

function extractInviteCode(link: string): string | null {
  const trimmed = link.trim();
  if (/^[0-9A-Za-z]{15,30}$/.test(trimmed)) return trimmed;
  try {
    const url = new URL(trimmed.startsWith('http') ? trimmed : `https://${trimmed}`);
    const host = url.hostname.toLowerCase();
    if (host !== 'chat.whatsapp.com' && host !== 'www.chat.whatsapp.com') return null;
    const code = url.pathname.replace(/^\/+/, '').split('/')[0] ?? '';
    return /^[0-9A-Za-z]+$/.test(code) && code.length > 0 ? code : null;
  } catch {
    return null;
  }
}

export async function joinGroupByInvite(
  tenantId: number,
  link: string,
): Promise<{ id: string; name: string }> {
  const instanceName = `tenant_${tenantId}`;
  const code = extractInviteCode(link);
  if (!code) {
    throw new Error('Link de convite inválido. Use o formato https://chat.whatsapp.com/XXXX');
  }

  try {
    const res = isEvolutionV2()
      ? await evolutionRequest('GET', `/group/acceptInviteCode/${instanceName}?inviteCode=${encodeURIComponent(code)}`)
      : await evolutionRequest('POST', `/group/acceptInviteCode/${instanceName}`, { inviteCode: code });

    const groupId = res?.groupJid || res?.jid || res?.id || '';

    let groupName = '';
    try {
      const info = await evolutionRequest('GET', `/group/findGroupInfos/${instanceName}?groupJid=${encodeURIComponent(groupId)}`);
      groupName = info?.subject || info?.name || '';
    } catch { /* ignore metadata fetch failure */ }

    return { id: groupId, name: groupName || 'Grupo WhatsApp' };
  } catch (err) {
    throw new Error('Não foi possível entrar no grupo. Verifique se o link está correto e válido.');
  }
}

export async function deleteRecentBotMessages(tenantId: number, chatId: string): Promise<number> {
  // Returns 0 for safety and stateless reliability in production
  logger.info({ tenantId, chatId }, 'deleteRecentBotMessages: no-op implemented');
  return 0;
}

export async function removeAllParticipantsAndLeave(tenantId: number, chatId: string): Promise<{ removed: number }> {
  const instanceName = `tenant_${tenantId}`;
  const encodedJid = encodeURIComponent(chatId);

  let members: any[] = [];
  try {
    const res = await evolutionRequest('GET', `/group/participants/${instanceName}?groupJid=${encodedJid}`);
    if (Array.isArray(res)) {
      members = res;
    } else if (Array.isArray(res?.participants)) {
      members = res.participants;
    }
  } catch (err) {
    logger.warn({ err, tenantId, chatId }, 'Erro ao buscar participantes para remoção');
  }

  const state = getState(tenantId);
  const myJid = state.phoneNumber ? `${state.phoneNumber}@s.whatsapp.net` : '';
  const others = members
    .map((m) => m.id || m.jid || '')
    .filter((jid) => jid && jid !== myJid);

  if (others.length > 0) {
    try {
      const v2 = isEvolutionV2();
      await evolutionRequest(
        v2 ? 'POST' : 'PUT',
        `/group/updateParticipant/${instanceName}?groupJid=${encodedJid}`,
        v2
          ? { groupJid: chatId, action: 'remove', participants: others }
          : { action: 'remove', participants: others },
      );
    } catch (err) {
      logger.warn({ err, tenantId, chatId }, 'Erro ao remover participantes do grupo');
    }
  }

  try {
    await evolutionRequest('DELETE', `/group/leaveGroup/${instanceName}?groupJid=${encodedJid}`);
  } catch (err) {
    logger.warn({ err, tenantId, chatId }, 'Erro ao sair do grupo');
  }

  return { removed: others.length };
}

export async function leaveGroup(tenantId: number, chatId: string): Promise<void> {
  const instanceName = `tenant_${tenantId}`;
  await evolutionRequest('DELETE', `/group/leaveGroup/${instanceName}?groupJid=${encodeURIComponent(chatId)}`);
}

export async function renameGroupInWhatsApp(tenantId: number, chatId: string, newName: string): Promise<void> {
  const instanceName = `tenant_${tenantId}`;
  if (isEvolutionV2()) {
    await evolutionRequest(
      'POST',
      `/group/updateGroupSubject/${instanceName}?groupJid=${encodeURIComponent(chatId)}`,
      { groupJid: chatId, subject: newName },
    );
    return;
  }
  await evolutionRequest('POST', `/group/updateSubject/${instanceName}`, {
    groupJid: chatId,
    subject: newName,
  });
}

export async function getGroups(tenantId: number): Promise<Array<{ id: string; name: string }>> {
  const instanceName = `tenant_${tenantId}`;
  const endpoint = isEvolutionV2()
    ? `/group/fetchAllGroups/${instanceName}?getParticipants=false`
    : `/group/fetchAllGroups/${instanceName}`;
  try {
    const groups = await evolutionRequest<any[]>('GET', endpoint);
    if (!Array.isArray(groups)) return [];

    return groups.map((g) => ({
      id: g.id || g.jid || '',
      name: g.subject || g.name || g.id || g.jid || 'Grupo WhatsApp',
    })).filter((g) => g.id);
  } catch (err) {
    logger.warn({ err: String(err), tenantId }, 'getGroups: falhou ao buscar grupos da Evolution API');
    return [];
  }
}

export function getStatus(tenantId: number): {
  status: ConnectionStatus;
  instanceId: string | null;
  instanceCreatedAt: string | null;
  qrCodeDataUrl: string | null;
  pairingCode: string | null;
  authMethod: AuthMethod | null;
  pairingPhone: string | null;
  phoneNumber: string | null;
  userName: string | null;
  lastError: string | null;
  initializingAt: Date | null;
  pairingSupported: boolean;
  reconnecting: boolean;
} {
  const state = getState(tenantId);
  return {
    status: state.status,
    instanceId: state.instanceId,
    instanceCreatedAt: state.instanceCreatedAt,
    qrCodeDataUrl: state.qrCodeDataUrl,
    pairingCode: state.pairingCode,
    authMethod: state.authMethod,
    pairingPhone: state.pairingPhone,
    phoneNumber: state.phoneNumber,
    userName: state.userName,
    lastError: state.lastError,
    initializingAt: state.initializingAt,
    pairingSupported: true,
    reconnecting: state.reconnecting,
  };
}

export function getAuthenticatedTenantIds(): number[] {
  // In memory check for ready states
  const ids: number[] = [];
  for (const [tenantId, state] of tenantStates.entries()) {
    if (state.status === 'ready') {
      ids.push(tenantId);
    }
  }
  return ids;
}

export function getActiveTenantIds(): number[] {
  const ids: number[] = [];
  for (const [tenantId, state] of tenantStates.entries()) {
    if (state.status !== 'disconnected') {
      ids.push(tenantId);
    }
  }
  return ids;
}

export function getBackupEligibleTenantIds(): number[] {
  const ids: number[] = [];
  for (const [tenantId, state] of tenantStates.entries()) {
    if (state.wasAuthenticated || state.status === 'ready') {
      ids.push(tenantId);
    }
  }
  return ids;
}

async function checkTenantHealth(tenantId: number): Promise<void> {
  const state = getState(tenantId);
  if (state.manualDisconnect || state.status === 'auth_failure') return;

  if (state.status === 'initializing' && !isPairing(state) && isInitializingStale(state)) {
    logger.warn({ tenantId, initializingAt: state.initializingAt }, '[WATCHDOG] Estado initializing expirado — resetando para disconnected');
    state.status = 'disconnected';
  }

  try {
    const instanceName = `tenant_${tenantId}`;
    const conn = await evolutionRequest('GET', `/instance/connectionState/${instanceName}`);
    const waState = conn?.instance?.state;
    state.healthFailures = 0;

    if (waState === 'open') {
      if (state.status !== 'ready') {
        await markReady(tenantId, conn?.instance?.wuid);
        logger.info({ tenantId }, '[WATCHDOG] Estado da instância sincronizado para ready');
      }
    } else if (waState === 'close' || waState === 'disconnected') {
      if (state.status === 'ready') {
        logger.info({ tenantId }, '[WATCHDOG] Queda de conexão detectada');
        handleConnectionDrop(tenantId);
      } else if (
        state.status === 'disconnected' &&
        state.wasAuthenticated &&
        !state.manualDisconnect &&
        !state.reconnecting &&
        !state.reconnectTimeout
      ) {
        logger.info({ tenantId }, '[WATCHDOG] Instância desconectada sem reconexão pendente. Retomando reconexão automática');
        void scheduleAutoReconnect(tenantId);
      }
    }
  } catch (err) {
    state.healthFailures++;
    logger.warn({ tenantId, healthFailures: state.healthFailures, err: String(err) }, '[WATCHDOG] Erro ao consultar estado da instância');
  }
}

let healthInterval: NodeJS.Timeout | null = null;

export function startHealthMonitor(): void {
  logger.info('[HEALTH] Iniciando monitor de saúde (Watchdog) da Evolution API (intervalo: 60s)');
  if (healthInterval) clearInterval(healthInterval);

  healthInterval = setInterval(async () => {
    const monitoredIds = new Set<number>(tenantStates.keys());

    // Also include backed-up tenants not currently loaded in memory
    try {
      const { query } = await import('../lib/db.js');
      const rows = await query<{ tenant_id: number }>('SELECT tenant_id FROM whatsapp_session_backups');
      for (const row of rows) {
        if (!monitoredIds.has(row.tenant_id)) {
          const st = getState(row.tenant_id);
          st.wasAuthenticated = true;
          monitoredIds.add(row.tenant_id);
        }
      }
    } catch (err) {
      logger.warn({ err: String(err) }, '[WATCHDOG] Não foi possível consultar whatsapp_session_backups');
    }

    for (const tenantId of monitoredIds) {
      await checkTenantHealth(tenantId);
    }
  }, 60_000);
}

export async function handleWebhookEvent(payload: any): Promise<void> {
  const { event, instance, data } = payload || {};
  if (!instance || typeof instance !== 'string') return;

  const match = instance.match(/^tenant_(\d+)$/);
  if (!match) return;
  const tenantId = Number(match[1]);

  const normalizedEvent = String(event || '').toLowerCase().replace(/_/g, '.');
  const state = getState(tenantId);
  const events = getEventsForTenant(tenantId);

  logger.info(
    { tenantId, event: normalizedEvent, dataState: data?.state, dataStatusReason: data?.statusReason },
    '[WEBHOOK] Recebido evento da Evolution API'
  );

  if (normalizedEvent === 'connection.update') {
    const waState = data?.state;
    if (waState === 'open') {
      if (state.manualDisconnect) return;
      await markReady(tenantId, data?.wuid);
      logger.info({ tenantId }, '[WEBHOOK] Conexão com o WhatsApp estabelecida!');
      startTrial(tenantId);
    } else if (waState === 'connecting') {
      // Etapa normal da Evolution (pareamento ou retomada). Não apaga o código da tela
      // nem derruba o status; se não voltar a 'open', a tolerância trata como queda.
      handleConnectionDrop(tenantId);
    } else if (waState === 'refused') {
      if (!isPairing(state)) return;
      state.status = 'disconnected';
      state.qrCode = null;
      state.qrCodeDataUrl = null;
      state.pairingCode = null;
      state.lastError = 'O código expirou. Gere um novo para conectar.';
      events.emit('status', state.status);
    } else if (waState === 'close' || waState === 'disconnected') {
      const reason = data?.statusReason;

      if (isLogoutStatusReason(reason)) {
        // Eco da limpeza que nós mesmos fizemos antes de gerar um código novo
        if (state.manualDisconnect || Date.now() - state.resetAt < RESET_EVENT_WINDOW_MS) return;
        state.status = 'auth_failure';
        state.wasAuthenticated = false;
        state.phoneNumber = null;
        state.userName = null;
        state.qrCode = null;
        state.qrCodeDataUrl = null;
        state.pairingCode = null;
        state.lastDisconnectedAt = new Date();
        state.lastError = 'Sessão desconectada no celular (401). Escaneie o QR Code novamente.';
        clearDropTimeout(state);
        cancelPendingReconnect(tenantId);
        events.emit('status', state.status);
        const { deleteSessionBackup } = await import('../lib/session-backup.js');
        await deleteSessionBackup(tenantId);
        logger.warn({ tenantId, statusReason: reason }, '[WEBHOOK] Logout explícito detectado (401) — reconexão automática desativada');
        return;
      }

      logger.info({ tenantId, statusReason: reason, status: state.status }, '[WEBHOOK] Conexão oscilou — aguardando a Evolution retomar');
      handleConnectionDrop(tenantId);
    }
  } else if (normalizedEvent === 'qrcode.updated') {
    if (state.manualDisconnect || state.status === 'ready' || !data?.qrcode) return;
    if (!isPairing(state)) {
      // QR novo fora de um pareamento: a sessão salva não vale mais. Para de tentar reconectar.
      state.wasAuthenticated = false;
      state.authMethod = 'qr';
      cancelPendingReconnect(tenantId);
    }
    await applyPairingData(tenantId, data);
  }
}
