import { initSchema, queryRun, getPool } from './lib/db.js';
import { acquireDeliveryLock, releaseDeliveryLock } from './services/scheduler.service.js';

async function runTests() {
  console.log('--- INICIANDO BATERIA DE TESTES DE IDEMPOTÊNCIA E CONCORRÊNCIA ---');
  await initSchema();

  const testTenant = 999;
  const testGroup = 888;
  const testMessage = 777;

  // Limpeza de testes anteriores
  await queryRun('DELETE FROM delivery_locks WHERE tenant_id = $1', [testTenant]);

  // TESTE 1: Concorrência Simultânea (20 chamadas simultâneas da mesma entrega)
  console.log('\n[TESTE 1] Disparando 20 aquisições concorrentes simultâneas...');
  const key1 = '2026-08-20_09:00';
  const results = await Promise.all(
    Array.from({ length: 20 }, () => acquireDeliveryLock(testTenant, testGroup, testMessage, key1))
  );

  const successCount = results.filter((r) => r === true).length;
  const failCount = results.filter((r) => r === false).length;

  console.log(`Resultados Teste 1: Adquiridos = ${successCount}, Bloqueados = ${failCount}`);
  if (successCount !== 1) {
    throw new Error(`[FALHA] Esperava exatamente 1 sucesso na concorrência, mas obteve ${successCount}`);
  }
  console.log('✅ TESTE 1 PASSOU: Exatamente 1 chamada adquiriu a entrega e 19 foram bloqueadas!');

  // TESTE 2: Múltiplos Horários da Mesma Mensagem no Mesmo Dia
  console.log('\n[TESTE 2] Testando execuções em horários diferentes no mesmo dia...');
  const key2 = '2026-08-20_18:00';
  const lockKey2 = await acquireDeliveryLock(testTenant, testGroup, testMessage, key2);
  console.log(`Resultado horários diferentes (18:00): ${lockKey2}`);

  if (!lockKey2) {
    throw new Error('[FALHA] Não permitiu agendamento em horário diferente do mesmo dia!');
  }
  console.log('✅ TESTE 2 PASSOU: Entregas em horários diferentes (09:00 e 18:00) foram ambas permitidas!');

  // TESTE 3: Re-tentativa Controlada de Failed
  console.log('\n[TESTE 3] Testando retry de status failed com cool-down e limite de tentativas...');
  const key3 = '2026-08-20_failed_test';
  
  // 1. Criar lock inicial e marcar como failed
  await acquireDeliveryLock(testTenant, testGroup, testMessage, key3);
  await releaseDeliveryLock(testTenant, testGroup, testMessage, key3, 'failed');

  // Tentar re-adquirir imediatamente (deve falhar por conta do cool-down de 2 min)
  const immediateRetry = await acquireDeliveryLock(testTenant, testGroup, testMessage, key3);
  console.log(`Immediate retry (esperado false): ${immediateRetry}`);
  if (immediateRetry) throw new Error('[FALHA] Permitiu retry sem respeitar o cool-down de 2 min!');

  // Forçar updated_at para 3 minutos atrás
  await queryRun(
    `UPDATE delivery_locks SET updated_at = NOW() - INTERVAL '3 minutes' WHERE tenant_id = $1 AND execution_key = $2`,
    [testTenant, key3]
  );

  // Tentar re-adquirir após cool-down (deve funcionar, attempt 2)
  const cooldownRetry = await acquireDeliveryLock(testTenant, testGroup, testMessage, key3);
  console.log(`Retry após cool-down (esperado true): ${cooldownRetry}`);
  if (!cooldownRetry) throw new Error('[FALHA] Bloqueou retry legítimo após o cool-down!');

  // Marcar como failed novamente e forçar updated_at + attempts = 3
  await releaseDeliveryLock(testTenant, testGroup, testMessage, key3, 'failed');
  await queryRun(
    `UPDATE delivery_locks SET attempts = 3, updated_at = NOW() - INTERVAL '3 minutes' WHERE tenant_id = $1 AND execution_key = $2`,
    [testTenant, key3]
  );

  // Tentar re-adquirir com attempts = 3 (deve ser bloqueado pelo limite de 3)
  const maxAttemptsRetry = await acquireDeliveryLock(testTenant, testGroup, testMessage, key3);
  console.log(`Retry após atingir max attempts (esperado false): ${maxAttemptsRetry}`);
  if (maxAttemptsRetry) throw new Error('[FALHA] Permitiu retry após exceder o limite de 3 tentativas!');

  console.log('✅ TESTE 3 PASSOU: Cool-down e limite de retentativas validados com sucesso!');

  // Limpeza final de teste
  await queryRun('DELETE FROM delivery_locks WHERE tenant_id = $1', [testTenant]);

  console.log('\n==================================================');
  console.log('🎉 TODOS OS TESTES DE IDEMPOTÊNCIA PASSARAM COM SUCESSO!');
  console.log('==================================================');

  await getPool().end();
}

runTests().catch((err) => {
  console.error('❌ Erro no teste de idempotência:', err);
  process.exit(1);
});
