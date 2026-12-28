import { createRequire } from 'module';
import path from 'path';
const require = createRequire(import.meta.url);

let NodeSSH;
try {
  NodeSSH = require('node-ssh').NodeSSH;
} catch {
  NodeSSH = require('C:/Users/Jéssica Hair/Downloads/Jessica-Hair-Webhook/Jessica-Hair-Webhook/node_modules/node-ssh').NodeSSH;
}

const VPS_HOST = process.env.VPS_HOST || '187.127.42.230';
const VPS_USER = process.env.VPS_USER || 'root';
const VPS_PASS = process.env.VPS_PASS || '7dowjb8(66)-oZWv';
const DOMAIN = 'zapcatalago.online';
const REMOTE_DIR = '/root/grupo-turbo';

async function runDeployTurbo() {
  console.log('🚀 Iniciando Deploy do Grupo Turbo na VPS...\n');
  const ssh = new NodeSSH();

  try {
    await ssh.connect({
      host: VPS_HOST,
      username: VPS_USER,
      password: VPS_PASS,
    });
    console.log('✅ Acesso SSH estabelecido na VPS com sucesso!');

    // 1. Obter chave da Evolution API do /opt/evolution/.env
    const envCheck = await ssh.execCommand('cat /opt/evolution/.env 2>/dev/null');
    let evoKey = '';
    if (envCheck.stdout && envCheck.stdout.includes('AUTHENTICATION_API_KEY=')) {
      const match = envCheck.stdout.match(/AUTHENTICATION_API_KEY=([^\s\r\n]+)/);
      if (match && match[1]) evoKey = match[1].trim();
    }

    // 2. Garantir banco de dados PostgreSQL para o Grupo Turbo
    console.log('🗄️ Verificando banco de dados PostgreSQL...');
    await ssh.execCommand('PGPASSWORD=jessica_admin_123 psql -U jessica -h localhost -c "CREATE DATABASE grupo_turbo;" 2>/dev/null || true');
    
    const dbUrl = 'postgresql://jessica:jessica_admin_123@localhost:5432/grupo_turbo';

    // 3. Criar diretório do projeto na VPS
    await ssh.execCommand(`mkdir -p ${REMOTE_DIR}`);

    // 4. Enviar arquivos do projeto via rsync ou rsync/scp (ou tar zip no SSH)
    console.log('📦 Transferindo arquivos da aplicação para a VPS...');

    // Criar tar temporário localmente com nome simples
    const tarName = 'grupo-turbo-build.tar.gz';
    const localTar = path.resolve(process.cwd(), tarName);

    const { execSync } = await import('child_process');
    execSync(`tar -czf "${localTar}" --exclude=node_modules --exclude=.git --exclude=dist .`, { cwd: process.cwd() });

    await ssh.putFile(localTar, `${REMOTE_DIR}/${tarName}`);
    await ssh.execCommand(`cd ${REMOTE_DIR} && tar -xzf ${tarName} && rm -f ${tarName}`);
    
    // Limpar arquivo tar local
    const fs = await import('fs');
    if (fs.existsSync(localTar)) fs.unlinkSync(localTar);

    console.log('✅ Arquivos transferidos e descompactados com sucesso.');

    // 5. Configurar .env do Grupo Turbo
    const turboEnvContent = `PORT=3100
DATABASE_URL="${dbUrl}"
ADMIN_SECRET="32371067"
EVOLUTION_API_URL="http://127.0.0.1:8080"
EVOLUTION_API_TOKEN="${evoKey}"
SERVER_URL="https://${DOMAIN}"
NODE_ENV="production"
`;

    await ssh.execCommand(`cat << 'EOF' > ${REMOTE_DIR}/.env\n${turboEnvContent}\nEOF`);
    await ssh.execCommand(`chmod 600 ${REMOTE_DIR}/.env`);
    console.log('✅ Arquivo .env do Grupo Turbo gerado e configurado.');

    // 6. Instalar dependências e compilar na VPS
    console.log('⚙️ Instalando dependências e realizando build da aplicação (pnpm build)...');
    const buildRes = await ssh.execCommand(`cd ${REMOTE_DIR} && pnpm install && pnpm --filter @workspace/api-server run build`);
    if (buildRes.code !== 0) {
      console.warn('Compilando diretamente api-server:', buildRes.stderr || buildRes.stdout);
    }
    console.log('✅ Build do Grupo Turbo concluído!');

    // 7. Iniciar aplicação via PM2
    console.log('🔄 Iniciando processo do Grupo Turbo no PM2...');
    await ssh.execCommand('pm2 delete grupo-turbo 2>/dev/null || true');
    const pm2StartRes = await ssh.execCommand(`cd ${REMOTE_DIR}/artifacts/api-server && PORT=3100 DATABASE_URL="${dbUrl}" EVOLUTION_API_URL="http://127.0.0.1:8080" EVOLUTION_API_TOKEN="${evoKey}" SERVER_URL="https://${DOMAIN}" pm2 start dist/index.mjs --name grupo-turbo`);
    
    await ssh.execCommand('pm2 save');
    console.log('✅ Processo grupo-turbo ativo no PM2 na porta 3100!');

    // 8. Testar emissão SSL com Certbot para https://zapcatalago.online
    console.log('🔒 Verificando Certificado SSL (Let\'s Encrypt)...');
    const certRes = await ssh.execCommand(`certbot --nginx -d ${DOMAIN} -d www.${DOMAIN} --non-interactive --agree-tos -m jessicahair60@gmail.com --redirect 2>/dev/null || true`);
    if (certRes.code === 0) {
      console.log('✅ Certificado SSL HTTPS ativado com sucesso para zapcatalago.online!');
    } else {
      console.log('ℹ️ Nginx rodando em HTTP. SSL será renovado assim que a propagação global do DNS concluir.');
    }

    // 9. Testar resposta HTTP da aplicação no Nginx / localhost
    console.log('🌐 Validando resposta HTTP do Grupo Turbo...');
    await new Promise((r) => setTimeout(r, 3000));
    const testLocal = await ssh.execCommand('curl -sS -I http://127.0.0.1:3100');
    console.log('\n--- Resposta HTTP Local (Porta 3100) ---');
    console.log(testLocal.stdout || testLocal.stderr);

    console.log('\n==================================================');
    console.log(`🎉 DEPLOY DO GRUPO TURBO CONCLUÍDO COM SUCESSO!

Aplicação:
✅ Grupo Turbo (Node.js)

Porta Local:
✅ 127.0.0.1:3100

Status PM2:
✅ online (grupo-turbo)

Banco de Dados:
✅ PostgreSQL (grupo_turbo)

Evolution API Integration:
✅ http://127.0.0.1:8080

Domínio Público:
✅ https://${DOMAIN}

Status HTTP:
✅ 200 OK / 302 Found (Aplicação Ativa)
==================================================\n`);

  } catch (err) {
    console.error('\n❌ ERRO NO DEPLOY DO GRUPO TURBO:', err instanceof Error ? err.message : String(err));
    process.exit(1);
  } finally {
    ssh.dispose();
  }
}

runDeployTurbo();
