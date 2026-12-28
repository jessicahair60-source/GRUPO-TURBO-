import { queryOne } from './db.js';

export const TRIAL_HOURS         = 24;
export const TRIAL_MAX_DISPATCHES = 5;
export const TRIAL_MAX_GROUPS     = 5;
export const TRIAL_MAX_WA         = 1;   // max WhatsApp numbers during trial

export interface TrialStatus {
  isTrial:        boolean;
  started:        boolean;   // clock has started (trial_started_at is set)
  active:         boolean;
  expired:        boolean;
  limitReached:   boolean;
  hoursLeft:      number;
  minutesLeft:    number;
  secondsLeft:    number;
  dispatchesUsed: number;
  dispatchesLeft: number;
  groupsUsed:     number;
  groupsLeft:     number;
  trialStartedAt: string | null;
  trialExpiresAt: string | null;
}

export async function getTrialStatus(tenantId: number): Promise<TrialStatus> {
  const tenant = await queryOne<{
    subscription_status: string;
    trial_started_at: string | null;
    trial_dispatches: number;
  }>(
    'SELECT subscription_status, trial_started_at, trial_dispatches FROM tenants WHERE id = $1',
    [tenantId]
  );

  if (!tenant || tenant.subscription_status !== 'trial') {
    return {
      isTrial: false, started: false, active: false, expired: false, limitReached: false,
      hoursLeft: 0, minutesLeft: 0, secondsLeft: 0,
      dispatchesUsed: 0, dispatchesLeft: 0,
      groupsUsed: 0, groupsLeft: 0,
      trialStartedAt: null, trialExpiresAt: null,
    };
  }

  const dispatchesUsed = tenant.trial_dispatches ?? 0;
  const limitReached   = dispatchesUsed >= TRIAL_MAX_DISPATCHES;

  // If trial clock has not started yet, the user still has full trial ahead
  if (!tenant.trial_started_at) {
    const groupRow = await queryOne<{ c: number }>(
      'SELECT COUNT(*)::int as c FROM groups WHERE tenant_id = $1', [tenantId]
    );
    const groupsUsed = groupRow?.c ?? 0;
    return {
      isTrial: true, started: false, active: true, expired: false, limitReached,
      hoursLeft: TRIAL_HOURS, minutesLeft: TRIAL_HOURS * 60, secondsLeft: TRIAL_HOURS * 3600,
      dispatchesUsed, dispatchesLeft: Math.max(0, TRIAL_MAX_DISPATCHES - dispatchesUsed),
      groupsUsed, groupsLeft: Math.max(0, TRIAL_MAX_GROUPS - groupsUsed),
      trialStartedAt: null, trialExpiresAt: null,
    };
  }

  const started       = new Date(tenant.trial_started_at).getTime();
  const now           = Date.now();
  const trialMs       = TRIAL_HOURS * 3_600_000;
  const elapsedMs     = now - started;
  const expired       = elapsedMs >= trialMs;
  const remaining     = Math.max(0, trialMs - elapsedMs);
  const hoursLeft     = Math.floor(remaining / 3_600_000);
  const minutesLeft   = Math.floor(remaining / 60_000);
  const secondsLeft   = Math.floor(remaining / 1_000);
  const expiresAt     = new Date(started + trialMs).toISOString();

  const groupRow = await queryOne<{ c: number }>(
    'SELECT COUNT(*)::int as c FROM groups WHERE tenant_id = $1', [tenantId]
  );
  const groupsUsed = groupRow?.c ?? 0;
  const groupsLeft = Math.max(0, TRIAL_MAX_GROUPS - groupsUsed);

  return {
    isTrial: true,
    started: true,
    active: !expired && !limitReached,
    expired,
    limitReached,
    hoursLeft,
    minutesLeft,
    secondsLeft,
    dispatchesUsed,
    dispatchesLeft: Math.max(0, TRIAL_MAX_DISPATCHES - dispatchesUsed),
    groupsUsed,
    groupsLeft,
    trialStartedAt: tenant.trial_started_at,
    trialExpiresAt: expiresAt,
  };
}

export async function startTrialClock(tenantId: number): Promise<void> {
  const { queryRun } = await import('./db.js');
  await queryRun(
    `UPDATE tenants SET trial_started_at = NOW()
     WHERE id = $1 AND subscription_status = 'trial' AND trial_started_at IS NULL`,
    [tenantId]
  );
}

export async function incrementTrialDispatches(tenantId: number, count = 1): Promise<void> {
  const { queryRun } = await import('./db.js');
  await queryRun(
    'UPDATE tenants SET trial_dispatches = trial_dispatches + $1 WHERE id = $2',
    [count, tenantId]
  );
}
