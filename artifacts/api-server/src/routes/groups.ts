import { Router, type Request, type Response } from 'express';
import { query, queryOne, queryRun } from '../lib/db.js';
import { getGroups as getWaGroups, joinGroupByInvite, renameGroupInWhatsApp } from '../services/whatsapp.service.js';
import { requireAuth } from '../lib/auth.js';
import type { Group } from '../lib/db.js';
import { getTrialStatus, TRIAL_MAX_GROUPS } from '../lib/trial.js';

const router = Router();

async function allGroups(tid: number): Promise<Group[]> {
  return query<Group>('SELECT * FROM groups WHERE tenant_id = $1 ORDER BY created_at DESC', [tid]);
}

router.get('/groups', async (req: Request, res: Response) => {
  res.render('groups', { title: 'Grupos', groups: await allGroups(req.session.tenantId!), success: null, error: null });
});

router.post('/groups', async (req: Request, res: Response) => {
  const isAjax = req.headers['x-requested-with'] === 'XMLHttpRequest';
  const { name, whatsapp_id } = req.body as { name: string; whatsapp_id: string };
  const tid = req.session.tenantId!;

  if (!name?.trim() || !whatsapp_id?.trim()) {
    if (isAjax) { res.json({ ok: false, error: 'Nome e ID do grupo s\u00e3o obrigat\u00f3rios.' }); return; }
    res.render('groups', { title: 'Grupos', groups: await allGroups(tid), error: 'Nome e ID do grupo s\u00e3o obrigat\u00f3rios.', success: null });
    return;
  }

  const trial = await getTrialStatus(tid);
  if (trial.isTrial) {
    const countRow = await queryOne<{ c: number }>('SELECT COUNT(*)::int as c FROM groups WHERE tenant_id = $1', [tid]);
    if ((countRow?.c ?? 0) >= TRIAL_MAX_GROUPS) {
      if (isAjax) { res.json({ ok: false, error: `Per\u00edodo de teste: limite de ${TRIAL_MAX_GROUPS} grupos atingido. Assine o plano para adicionar mais.` }); return; }
      res.render('groups', { title: 'Grupos', groups: await allGroups(tid), error: `Per\u00edodo de teste: limite de ${TRIAL_MAX_GROUPS} grupos atingido. Assine o plano para adicionar mais.`, success: null });
      return;
    }
  }

  try {
    await queryRun('INSERT INTO groups (tenant_id, name, whatsapp_id) VALUES ($1, $2, $3)', [tid, name.trim(), whatsapp_id.trim()]);
    if (isAjax) { res.json({ ok: true, success: 'Grupo adicionado com sucesso!' }); return; }
    res.render('groups', { title: 'Grupos', groups: await allGroups(tid), success: 'Grupo adicionado com sucesso!', error: null });
  } catch {
    if (isAjax) { res.json({ ok: false, error: 'ID do grupo j\u00e1 cadastrado.' }); return; }
    res.render('groups', { title: 'Grupos', groups: await allGroups(tid), error: 'ID do grupo j\u00e1 cadastrado.', success: null });
  }
});

router.post('/groups/join', requireAuth, async (req: Request, res: Response) => {
  const isAjax = req.headers['x-requested-with'] === 'XMLHttpRequest';
  const { invite_link } = req.body as { invite_link: string };
  const tid = req.session.tenantId!;

  if (!invite_link?.trim()) {
    if (isAjax) { res.json({ ok: false, error: 'Informe o link de convite do grupo.' }); return; }
    res.render('groups', { title: 'Grupos', groups: await allGroups(tid), error: 'Informe o link de convite do grupo.', success: null });
    return;
  }

  const trial = await getTrialStatus(tid);
  if (trial.isTrial) {
    const countRow = await queryOne<{ c: number }>('SELECT COUNT(*)::int as c FROM groups WHERE tenant_id = $1', [tid]);
    if ((countRow?.c ?? 0) >= TRIAL_MAX_GROUPS) {
      if (isAjax) { res.json({ ok: false, error: `Período de teste: limite de ${TRIAL_MAX_GROUPS} grupos atingido. Assine o plano para adicionar mais.` }); return; }
      res.render('groups', { title: 'Grupos', groups: await allGroups(tid), error: `Período de teste: limite de ${TRIAL_MAX_GROUPS} grupos atingido. Assine o plano para adicionar mais.`, success: null });
      return;
    }
  }

  try {
    const { id, name } = await joinGroupByInvite(tid, invite_link);
    try {
      await queryRun('INSERT INTO groups (tenant_id, name, whatsapp_id) VALUES ($1, $2, $3)', [tid, name, id]);
    } catch {
      if (isAjax) { res.json({ ok: false, error: 'Esse grupo já está cadastrado.' }); return; }
      res.render('groups', { title: 'Grupos', groups: await allGroups(tid), error: 'Esse grupo já está cadastrado.', success: null });
      return;
    }
    const msg = `Entrou no grupo "${name}" e cadastrou com sucesso!`;
    if (isAjax) { res.json({ ok: true, success: msg }); return; }
    res.render('groups', { title: 'Grupos', groups: await allGroups(tid), success: msg, error: null });
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : 'Erro ao entrar no grupo.';
    if (isAjax) { res.json({ ok: false, error: errMsg }); return; }
    res.render('groups', { title: 'Grupos', groups: await allGroups(tid), error: errMsg, success: null });
  }
});

router.post('/groups/:id/toggle', async (req: Request, res: Response) => {
  const { id } = req.params as { id: string };
  const tid = req.session.tenantId!;
  const group = await queryOne<Group>('SELECT * FROM groups WHERE id = $1 AND tenant_id = $2', [Number(id), tid]);
  if (!group) {
    if (req.headers['x-requested-with'] === 'XMLHttpRequest') { res.json({ ok: false, error: 'Grupo não encontrado.' }); return; }
    res.redirect('/groups'); return;
  }
  await queryRun('UPDATE groups SET active = $1 WHERE id = $2 AND tenant_id = $3', [group.active ? 0 : 1, Number(id), tid]);
  const msg = group.active ? 'Grupo pausado com sucesso!' : 'Grupo ativado com sucesso!';
  if (req.headers['x-requested-with'] === 'XMLHttpRequest') { res.json({ ok: true, success: msg }); return; }
  res.redirect('/groups?msg=' + encodeURIComponent(msg));
});

router.post('/groups/:id/delete', async (req: Request, res: Response) => {
  const { id } = req.params as { id: string };
  const tid = req.session.tenantId!;
  const group = await queryOne<Group>('SELECT name FROM groups WHERE id = $1 AND tenant_id = $2', [Number(id), tid]);
  await queryRun('DELETE FROM groups WHERE id = $1 AND tenant_id = $2', [Number(id), tid]);
  const msg = 'Grupo "' + (group?.name || id) + '" excluído com sucesso!';
  if (req.headers['x-requested-with'] === 'XMLHttpRequest') { res.json({ ok: true, success: msg }); return; }
  res.redirect('/groups?msg=' + encodeURIComponent(msg));
});

router.post('/groups/:id/rename', requireAuth, async (req: Request, res: Response) => {
  const isAjax = req.headers['x-requested-with'] === 'XMLHttpRequest';
  const { id } = req.params as { id: string };
  const { new_name, rename_in_wa } = req.body as { new_name?: string; rename_in_wa?: string };
  const tid = req.session.tenantId!;

  if (!new_name?.trim()) {
    if (isAjax) { res.json({ ok: false, error: 'Informe o novo nome.' }); return; }
    res.render('groups', { title: 'Grupos', groups: await allGroups(tid), error: 'Informe o novo nome.', success: null });
    return;
  }

  const group = await queryOne<Group>('SELECT * FROM groups WHERE id = $1 AND tenant_id = $2', [Number(id), tid]);
  if (!group) {
    if (isAjax) { res.json({ ok: false, error: 'Grupo não encontrado.' }); return; }
    res.redirect('/groups'); return;
  }

  await queryRun('UPDATE groups SET name = $1 WHERE id = $2 AND tenant_id = $3', [new_name.trim(), Number(id), tid]);

  if (rename_in_wa === '1') {
    try {
      await renameGroupInWhatsApp(tid, group.whatsapp_id, new_name.trim());
      const msg = `Grupo renomeado para "${new_name.trim()}" no sistema e no WhatsApp!`;
      if (isAjax) { res.json({ ok: true, success: msg }); return; }
      res.render('groups', { title: 'Grupos', groups: await allGroups(tid), success: msg, error: null });
    } catch (err) {
      const msg = `Nome atualizado no sistema. Não foi possível renomear no WhatsApp: ${err instanceof Error ? err.message : 'erro desconhecido'}`;
      if (isAjax) { res.json({ ok: true, success: msg }); return; }
      res.render('groups', { title: 'Grupos', groups: await allGroups(tid), success: msg, error: null });
    }
  } else {
    const msg = `Grupo renomeado para "${new_name.trim()}" com sucesso!`;
    if (isAjax) { res.json({ ok: true, success: msg }); return; }
    res.render('groups', { title: 'Grupos', groups: await allGroups(tid), success: msg, error: null });
  }
});

router.post('/groups/bulk', requireAuth, async (req: Request, res: Response) => {
  const isAjax = req.headers['x-requested-with'] === 'XMLHttpRequest';
  const { action, ids } = req.body as { action?: string; ids?: string | string[] };
  const tid = req.session.tenantId!;

  const idList = (Array.isArray(ids) ? ids : ids ? [ids] : []).map(Number).filter(Boolean);
  if (idList.length === 0) {
    if (isAjax) { res.json({ ok: false, error: 'Nenhum grupo selecionado.' }); return; }
    res.render('groups', { title: 'Grupos', groups: await allGroups(tid), error: 'Nenhum grupo selecionado.', success: null });
    return;
  }

  let msg: string;
  if (action === 'activate') {
    await Promise.all(idList.map(gid => queryRun('UPDATE groups SET active = 1 WHERE id = $1 AND tenant_id = $2', [gid, tid])));
    msg = `${idList.length} grupo(s) ativado(s).`;
  } else if (action === 'deactivate') {
    await Promise.all(idList.map(gid => queryRun('UPDATE groups SET active = 0 WHERE id = $1 AND tenant_id = $2', [gid, tid])));
    msg = `${idList.length} grupo(s) desativado(s).`;
  } else if (action === 'delete') {
    await Promise.all(idList.map(gid => queryRun('DELETE FROM groups WHERE id = $1 AND tenant_id = $2', [gid, tid])));
    msg = `${idList.length} grupo(s) excluído(s).`;
  } else {
    if (isAjax) { res.json({ ok: false, error: 'Ação inválida.' }); return; }
    res.redirect('/groups'); return;
  }
  if (isAjax) { res.json({ ok: true, success: msg }); return; }
  res.render('groups', { title: 'Grupos', groups: await allGroups(tid), success: msg, error: null });
});

router.post('/groups/sync', requireAuth, async (req: Request, res: Response) => {
  const isAjax = req.headers['x-requested-with'] === 'XMLHttpRequest';
  const tid = req.session.tenantId!;
  try {
    const waGroups = await getWaGroups(tid);
    if (waGroups.length === 0) {
      if (isAjax) { res.json({ ok: false, error: 'Nenhum grupo encontrado. WhatsApp está conectado?' }); return; }
      res.render('groups', { title: 'Grupos', groups: await allGroups(tid), error: 'Nenhum grupo encontrado. WhatsApp está conectado?', success: null });
      return;
    }

    const trial = await getTrialStatus(tid);
    let added = 0, skipped = 0, blocked = 0;
    for (const g of waGroups) {
      if (trial.isTrial) {
        const countRow = await queryOne<{ c: number }>('SELECT COUNT(*)::int as c FROM groups WHERE tenant_id = $1', [tid]);
        if ((countRow?.c ?? 0) >= TRIAL_MAX_GROUPS) {
          blocked++;
          continue;
        }
      }
      const result = await queryRun(
        'INSERT INTO groups (tenant_id, name, whatsapp_id) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING',
        [tid, g.name, g.id]
      );
      if (result.rowCount > 0) added++; else skipped++;
    }
    let msg = added > 0
      ? `${added} grupo(s) importado(s) com sucesso!${skipped > 0 ? ` (${skipped} já existiam)` : ''}`
      : `Todos os ${skipped} grupo(s) já estavam cadastrados.`;
    if (blocked > 0) {
      msg += ` ${blocked} grupo(s) bloqueado(s): limite de ${TRIAL_MAX_GROUPS} do período de teste atingido.`;
    }
    if (isAjax) { res.json({ ok: true, success: msg }); return; }
    res.render('groups', { title: 'Grupos', groups: await allGroups(tid), success: msg, error: null });
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : 'Erro ao sincronizar grupos.';
    if (isAjax) { res.json({ ok: false, error: errMsg }); return; }
    res.render('groups', { title: 'Grupos', groups: await allGroups(tid), error: errMsg, success: null });
  }
});

router.get('/api/groups/whatsapp', requireAuth, async (req: Request, res: Response) => {
  const tid = req.session.tenantId!;
  try {
    const groups = await getWaGroups(tid);
    res.json({ groups });
  } catch (err) {
    res.json({ groups: [], error: String(err) });
  }
});

export default router;
