// Automated test runner for 100% atomic SQL queries and retry logic in delivery_locks

interface LockRow {
  id: number;
  tenant_id: number;
  group_id: number;
  message_id: number;
  execution_key: string;
  status: string;
  attempts: number;
  created_at: Date;
  updated_at: Date;
}

let autoId = 1;
const mockDb = new Map<string, LockRow>();

// In-memory simulation of PostgreSQL atomic constraints & UPDATE RETURNING
async function mockQueryRun(sql: string, params: any[]): Promise<{ rowCount: number; rows: any[] }> {
  const normSql = sql.trim().replace(/\s+/g, ' ');

  // 1. INSERT INTO delivery_locks ... ON CONFLICT DO NOTHING RETURNING id
  if (normSql.includes('INSERT INTO delivery_locks')) {
    const [tenantId, groupId, messageId, executionKey] = params;
    const pk = `${tenantId}_${groupId}_${messageId}_${executionKey}`;

    if (mockDb.has(pk)) {
      return { rowCount: 0, rows: [] }; // Unique constraint hit -> 0 rows inserted
    }

    const newRow: LockRow = {
      id: autoId++,
      tenant_id: tenantId,
      group_id: groupId,
      message_id: messageId,
      execution_key: executionKey,
      status: 'sending',
      attempts: 1,
      created_at: new Date(),
      updated_at: new Date(),
    };
    mockDb.set(pk, newRow);
    return { rowCount: 1, rows: [{ id: newRow.id }] };
  }

  // 2. UPDATE delivery_locks SET status = 'uncertain' ... WHERE status IN ('sending', 'uncertain') AND updated_at < NOW() - INTERVAL '10 minutes'
  if (normSql.includes("status = 'uncertain'")) {
    const [tenantId, groupId, messageId, executionKey] = params;
    const pk = `${tenantId}_${groupId}_${messageId}_${executionKey}`;
    const row = mockDb.get(pk);

    if (row && ['sending', 'uncertain'].includes(row.status)) {
      const ageMs = Date.now() - row.updated_at.getTime();
      if (ageMs >= 10 * 60 * 1000) { // 10 min lease expired
        row.status = 'uncertain';
        row.attempts += 1;
        row.updated_at = new Date();
        return { rowCount: 1, rows: [{ id: row.id }] };
      }
    }
    return { rowCount: 0, rows: [] };
  }

  // 3. UPDATE delivery_locks SET status = 'sending' ... WHERE status = 'failed' AND attempts < 3 AND updated_at < NOW() - INTERVAL '2 minutes'
  if (normSql.includes("status = 'sending'") && normSql.includes("status = 'failed'")) {
    const [tenantId, groupId, messageId, executionKey] = params;
    const pk = `${tenantId}_${groupId}_${messageId}_${executionKey}`;
    const row = mockDb.get(pk);

    if (row && row.status === 'failed' && row.attempts < 3) {
      const ageMs = Date.now() - row.updated_at.getTime();
      if (ageMs >= 2 * 60 * 1000) { // 2 min cool-down expired
        row.status = 'sending';
        row.attempts += 1;
        row.updated_at = new Date();
        return { rowCount: 1, rows: [{ id: row.id }] };
      }
    }
    return { rowCount: 0, rows: [] };
  }

  // 4. Release lock UPDATE (status = 'success' or 'failed')
  if (normSql.includes('UPDATE delivery_locks SET status = $1')) {
    const [status, tenantId, groupId, messageId, executionKey] = params;
    const pk = `${tenantId}_${groupId}_${messageId}_${executionKey}`;
    const row = mockDb.get(pk);
    if (row) {
      row.status = status;
      row.updated_at = new Date();
      return { rowCount: 1, rows: [] };
    }
  }

  return { rowCount: 0, rows: [] };
}

// Atomic lock acquisition function matching scheduler.service.ts implementation
async function acquireDeliveryLockAtomic(
  tenantId: number,
  groupId: number,
  messageId: number,
  executionKey: string,
  queryRunner = mockQueryRun
): Promise<boolean> {
  // Passo 1: Reserva atômica inicial para novo envio
  const insRes = await queryRunner(
    `INSERT INTO delivery_locks (tenant_id, group_id, message_id, execution_key, status, attempts, created_at, updated_at)
     VALUES ($1, $2, $3, $4, 'sending', 1, NOW(), NOW())
     ON CONFLICT (tenant_id, group_id, message_id, execution_key) DO NOTHING
     RETURNING id`,
    [tenantId, groupId, messageId, executionKey]
  );

  if (insRes.rowCount > 0) return true;

  // Passo 2: Recuperação atômica de lease expirado (sending/uncertain > 10 min baseado em updated_at)
  const recRes = await queryRunner(
    `UPDATE delivery_locks 
     SET status = 'uncertain', attempts = attempts + 1, updated_at = NOW()
     WHERE tenant_id = $1 AND group_id = $2 AND message_id = $3 AND execution_key = $4
       AND status IN ('sending', 'uncertain')
       AND updated_at < NOW() - INTERVAL '10 minutes'
     RETURNING id`,
    [tenantId, groupId, messageId, executionKey]
  );

  if (recRes.rowCount > 0) return true;

  // Passo 3: Re-tentativa atômica controlada de falha (failed com cool-down de 2 min e limite de 3 tentativas)
  const retryRes = await queryRunner(
    `UPDATE delivery_locks 
     SET status = 'sending', attempts = attempts + 1, updated_at = NOW()
     WHERE tenant_id = $1 AND group_id = $2 AND message_id = $3 AND execution_key = $4
       AND status = 'failed'
       AND attempts < 3
       AND updated_at < NOW() - INTERVAL '2 minutes'
     RETURNING id`,
    [tenantId, groupId, messageId, executionKey]
  );

  if (retryRes.rowCount > 0) return true;

  return false;
}

async function releaseDeliveryLockAtomic(
  tenantId: number,
  groupId: number,
  messageId: number,
  executionKey: string,
  status: 'success' | 'failed',
  queryRunner = mockQueryRun
): Promise<void> {
  await queryRunner(
    `UPDATE delivery_locks SET status = $1, updated_at = NOW()
     WHERE tenant_id = $2 AND group_id = $3 AND message_id = $4 AND execution_key = $5`,
    [status, tenantId, groupId, messageId, executionKey]
  );
}

async function runMockTests() {
  console.log('--- INICIANDO BATERIA DE TESTES DE LOGICA ATÔMICA E RETRY ---');

  const testTenant = 1;
  const testGroup = 10;
  const testMessage = 100;
  const execKey1 = '2026-08-20_09:00';

  // TESTE 1: Concorrência Simultânea Atômica (20 chamadas paralelas simultâneas)
  console.log('\n[TESTE 1] Disparando 20 aquisições simultâneas para a mesma chave de entrega...');
  const results = await Promise.all(
    Array.from({ length: 20 }, () => acquireDeliveryLockAtomic(testTenant, testGroup, testMessage, execKey1))
  );

  const successCount = results.filter((r) => r === true).length;
  const failCount = results.filter((r) => r === false).length;

  console.log(`Resultados Teste 1: Adquiridos = ${successCount}, Bloqueados = ${failCount}`);
  if (successCount !== 1) {
    throw new Error(`[FALHA] Esperava 1 sucesso na concorrência, mas obteve ${successCount}`);
  }
  console.log('✅ TESTE 1 PASSOU: Exatamente 1 chamada adquiriu a entrega e 19 foram bloqueadas!');

  // TESTE 2: Múltiplos Horários da Mesma Mensagem no Mesmo Dia
  console.log('\n[TESTE 2] Testando execuções em horários diferentes no mesmo dia...');
  const execKey2 = '2026-08-20_18:00';
  const lockKey2 = await acquireDeliveryLockAtomic(testTenant, testGroup, testMessage, execKey2);
  console.log(`Resultado horário 18:00: ${lockKey2}`);

  if (!lockKey2) {
    throw new Error('[FALHA] Não permitiu agendamento em horário diferente do mesmo dia!');
  }
  console.log('✅ TESTE 2 PASSOU: Entregas em horários diferentes (09:00 e 18:00) foram ambas permitidas!');

  // TESTE 3: Retry Controlado de status = 'failed' (Cool-down e Max Attempts)
  console.log('\n[TESTE 3] Testando retry de status = failed com cool-down de 2 min e limite de 3 tentativas...');
  const execKey3 = '2026-08-20_failed_test';
  
  // Adquire e marca como failed
  await acquireDeliveryLockAtomic(testTenant, testGroup, testMessage, execKey3);
  await releaseDeliveryLockAtomic(testTenant, testGroup, testMessage, execKey3, 'failed');

  // Retry imediato (deve falhar por causa do cool-down de 2 min)
  const immediateRetry = await acquireDeliveryLockAtomic(testTenant, testGroup, testMessage, execKey3);
  console.log(`Retry imediato durante cool-down (esperado false): ${immediateRetry}`);
  if (immediateRetry) throw new Error('[FALHA] Permitiu retry sem respeitar o cool-down de 2 minutos!');

  // Simular expiração do cool-down (3 minutos no passado)
  const pk3 = `${testTenant}_${testGroup}_${testMessage}_${execKey3}`;
  const row3 = mockDb.get(pk3)!;
  row3.updated_at = new Date(Date.now() - 3 * 60 * 1000);

  // Retry após cool-down (deve funcionar, attempt 2)
  const cooldownRetry = await acquireDeliveryLockAtomic(testTenant, testGroup, testMessage, execKey3);
  console.log(`Retry após 3 minutos de cool-down (esperado true): ${cooldownRetry}`);
  if (!cooldownRetry) throw new Error('[FALHA] Bloqueou retry legítimo após o cool-down!');

  // Marcar como failed novamente e simular 3 tentativas efetuadas
  await releaseDeliveryLockAtomic(testTenant, testGroup, testMessage, execKey3, 'failed');
  row3.attempts = 3;
  row3.updated_at = new Date(Date.now() - 3 * 60 * 1000);

  // Retry após atingir limite de 3 tentativas (deve falhar)
  const maxAttemptsRetry = await acquireDeliveryLockAtomic(testTenant, testGroup, testMessage, execKey3);
  console.log(`Retry com 3 tentativas efetuadas (esperado false): ${maxAttemptsRetry}`);
  if (maxAttemptsRetry) throw new Error('[FALHA] Permitiu retry após exceder o limite de 3 tentativas!');

  console.log('✅ TESTE 3 PASSOU: Cool-down de 2 min e limite de 3 tentativas funcionaram com perfeição!');

  // TESTE 4: Recuperação Atômica de Lock Abandonado (> 10 min baseado em updated_at)
  console.log('\n[TESTE 4] Testando recuperação atômica de lock abandonado (> 10 min em updated_at)...');
  const execKey4 = '2026-08-20_crash_test';
  await acquireDeliveryLockAtomic(testTenant, testGroup, testMessage, execKey4);
  const pk4 = `${testTenant}_${testGroup}_${testMessage}_${execKey4}`;
  const row4 = mockDb.get(pk4)!;
  row4.updated_at = new Date(Date.now() - 11 * 60 * 1000); // 11 minutos no passado

  const crashRecovery = await acquireDeliveryLockAtomic(testTenant, testGroup, testMessage, execKey4);
  console.log(`Recuperação de crash > 10 min (esperado true): ${crashRecovery}`);
  if (!crashRecovery) throw new Error('[FALHA] Não recuperou o lock abandonado após 10 minutos!');
  console.log('✅ TESTE 4 PASSOU: Recuperação de crash atômica com status uncertain concluída!');

  console.log('\n==================================================');
  console.log('🎉 TODOS OS TESTES UNITÁRIOS DE IDEMPOTÊNCIA E RETRY PASSARAM!');
  console.log('==================================================');
}

runMockTests().catch((err) => {
  console.error('❌ Erro no teste unitário:', err);
  process.exit(1);
});
