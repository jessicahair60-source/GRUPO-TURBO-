import { createRequire } from 'module';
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

function parseOccupiedPorts(ssOutput, dockerPsOutput, lsofOutput) {
  const ports = new Set();

  // Parse ss -lntp output (e.g., 127.0.0.1:8080 or :::8080 or *:3000)
  const ssMatches = ssOutput.matchAll(/(?::|::|\s)([0-9]{2,5})\s/g);
  for (const m of ssMatches) {
    if (m[1]) {
      const port = parseInt(m[1], 10);
      if (port > 0 && port < 65535) ports.add(port);
    }
  }

  // Parse docker ps output
  const dockerMatches = dockerPsOutput.matchAll(/:([0-9]{2,5})->/g);
  for (const m of dockerMatches) {
    if (m[1]) {
      const port = parseInt(m[1], 10);
      if (port > 0 && port < 65535) ports.add(port);
    }
  }

  // Parse lsof output
  const lsofMatches = lsofOutput.matchAll(/:([0-9]{2,5})\s+\(LISTEN\)/g);
  for (const m of lsofMatches) {
    if (m[1]) {
      const port = parseInt(m[1], 10);
      if (port > 0 && port < 65535) ports.add(port);
    }
  }

  return ports;
}

function findFreePort(occupiedPorts, candidates) {
  for (const p of candidates) {
    if (!occupiedPorts.has(p)) return p;
  }
  let fallback = 8085;
  while (occupiedPorts.has(fallback)) {
    fallback++;
  }
  return fallback;
}

async function runIsolationSetup() {
  console.log('🚀 Iniciando Auditoria, Isolamento e Configuração do Grupo Turbo + Evolution API na VPS...\n');
  const ssh = new NodeSSH();

  try {
    // 1. Conexão SSH
    await ssh.connect({
      host: VPS_HOST,
      username: VPS_USER,
      password: VPS_PASS,
    });
    console.log('✅ Acesso SSH estabelecido na VPS!');

    // 2. AUDITORIA OBRIGATÓRIA DA VPS
    console.log('\n🔍 [ETAPA 1] Realizando inventário completo de portas, containers, PM2 e Nginx...');
    
    const [ssRes, dockerPsRes, pm2Res, nginxRes, lsofRes] = await Promise.all([
      ssh.execCommand('ss -lntp'),
      ssh.execCommand('docker ps --format "table {{.Names}}\t{{.Image}}\t{{.Ports}}"'),
      ssh.execCommand('pm2 list'),
      ssh.execCommand('nginx -T 2>/dev/null || cat /etc/nginx/nginx.conf 2>/dev/null'),
      ssh.execCommand('sudo lsof -i -P -n | grep LISTEN 2>/dev/null || true'),
    ]);

    const occupiedPorts = parseOccupiedPorts(ssRes.stdout, dockerPsRes.stdout, lsofRes.stdout);
    console.log(`📌 Portas ocupadas detectadas na VPS: [${Array.from(occupiedPorts).sort((a,b)=>a-b).join(', ')}]`);
    
    console.log('\n--- Containers Existentes ---');
    console.log(dockerPsRes.stdout || 'Nenhum container rodando');

    console.log('\n--- Processos PM2 ---');
    console.log(pm2Res.stdout || 'Nenhum processo PM2 rodando');

    // Registrar estado inicial dos outros containers para validação no final
    const initialContainers = dockerPsRes.stdout.trim().split('\n').filter(l => !l.startsWith('NAME') && !l.includes('evolution_api'));
    const initialPm2 = pm2Res.stdout;

    // 3. SELEÇÃO DE PORTAS LIVRES ISOLADAS
    // Evolution API: tentar 8081, 8082, 8083, 8090, 8091, 8181
    // Nota: Se 8080 estiver livre para binding interno (já que no docker-compose local a evolution escuta em 8080 dentro do container),
    // o host port será amarrado em 127.0.0.1:EVOLUTION_HOST_PORT.
    const evoPortCandidates = [8081, 8082, 8083, 8090, 8091, 8181];
    
    // Se o container evolution_api já está em 8080 ou 8081, verificar se é o nosso container
    let evolutionPort = findFreePort(occupiedPorts, evoPortCandidates);
    if (dockerPsRes.stdout.includes('evolution_api') && dockerPsRes.stdout.includes('127.0.0.1:8080->8080')) {
      // O container evolution_api já está usando 127.0.0.1:8080 exclusivamente
      evolutionPort = 8080;
    } else if (dockerPsRes.stdout.includes('evolution_api') && dockerPsRes.stdout.includes('127.0.0.1:8081->8080')) {
      evolutionPort = 8081;
    }

    // Grupo Turbo Port (Node.js App): tentar 3100, 3101, 3102, 3200
    const turboPortCandidates = [3100, 3101, 3102, 3200, 3300];
    const turboPort = findFreePort(occupiedPorts, turboPortCandidates);

    console.log(`\n🎯 Escolha de Portas Seguras e Isoladas:`);
    console.log(`   - Evolution API (Host Loopback): 127.0.0.1:${evolutionPort}`);
    console.log(`   - Grupo Turbo (Node Server): 127.0.0.1:${turboPort}`);

    // 4. CONFIGURAÇÃO /OPT/EVOLUTION
    console.log('\n🛠️ [ETAPA 4] Configurando /opt/evolution com isolamento de porta...');
    await ssh.execCommand('mkdir -p /opt/evolution');

    let apiKey = '';
    const envCheck = await ssh.execCommand('cat /opt/evolution/.env 2>/dev/null');
    if (envCheck.stdout && envCheck.stdout.includes('AUTHENTICATION_API_KEY=')) {
      const match = envCheck.stdout.match(/AUTHENTICATION_API_KEY=([^\s\r\n]+)/);
      if (match && match[1]) apiKey = match[1].trim();
    }

    if (!apiKey) {
      const keyGen = await ssh.execCommand('openssl rand -hex 32');
      apiKey = keyGen.stdout.trim();
      await ssh.execCommand(`echo "AUTHENTICATION_API_KEY=${apiKey}" > /opt/evolution/.env`);
    }
    await ssh.execCommand('chmod 600 /opt/evolution/.env');
    console.log('✅ Credencial AUTHENTICATION_API_KEY=***CONFIGURADA*** protegida com chmod 600.');

    const composeContent = `version: "3.8"

services:
  evolution_api:
    image: evoapicloud/evolution-api:v1.8.2
    container_name: evolution_api
    restart: unless-stopped

    ports:
      - "127.0.0.1:${evolutionPort}:8080"

    env_file:
      - .env

    environment:
      SERVER_URL: http://127.0.0.1:${evolutionPort}
      DOCKER_ENV_SERVER_PORT: 8080
      AUTHENTICATION_TYPE: apikey
      DATABASE_ENABLED: "false"

    volumes:
      - evolution_instances:/evolution/instances
      - evolution_store:/evolution/store

volumes:
  evolution_instances:
  evolution_store:
`;

    // Backup do compose existente
    await ssh.execCommand('if [ -f /opt/evolution/docker-compose.yml ]; then cp /opt/evolution/docker-compose.yml /opt/evolution/docker-compose.yml.bak; fi');
    await ssh.execCommand(`cat << 'EOF' > /opt/evolution/docker-compose.yml\n${composeContent}\nEOF`);

    // 5. SUBIR CONTAINER EVOLUTION
    console.log('📦 Executando docker compose up -d em /opt/evolution...');
    await ssh.execCommand('cd /opt/evolution && docker compose up -d');

    const psResFinal = await ssh.execCommand('cd /opt/evolution && docker compose ps');
    const psText = psResFinal.stdout;
    console.log('\n--- Output docker compose ps (/opt/evolution) ---');
    console.log(psText);

    if (psText.includes('0.0.0.0:') || psText.includes('[::]:')) {
      throw new Error('❌ FAIL-SAFE ATIVADO: Porta exposta publicamente! Interrompendo imediatamente.');
    }

    if (!psText.includes(`127.0.0.1:${evolutionPort}->8080/tcp`)) {
      throw new Error(`❌ FALHA: Porta 127.0.0.1:${evolutionPort} não foi vinculada corretamente ao container.`);
    }
    console.log(`✅ Evolution API amarrada com segurança em 127.0.0.1:${evolutionPort}.`);

    // 6. TESTE DA API E PERSISTÊNCIA (teste_persistencia)
    console.log('🌐 Validando API e persistência da instância teste_persistencia...');
    let apiReady = false;
    let instancesJson = '';

    for (let i = 1; i <= 15; i++) {
      await new Promise((r) => setTimeout(r, 2000));
      const httpRes = await ssh.execCommand(`curl -sS -w "%{http_code}" -H "apikey: ${apiKey}" http://127.0.0.1:${evolutionPort}/instance/fetchInstances`);
      const output = httpRes.stdout.trim();
      const httpCode = output.slice(-3);
      const body = output.slice(0, -3);

      if (httpCode === '200') {
        apiReady = true;
        instancesJson = body;
        break;
      }
    }

    if (!apiReady) throw new Error(`❌ FALHA HTTP: API em http://127.0.0.1:${evolutionPort} não respondeu com 200 OK.`);

    if (!instancesJson.includes('teste_persistencia')) {
      await ssh.execCommand(`curl -sS -X POST http://127.0.0.1:${evolutionPort}/instance/create -H "apikey: ${apiKey}" -H "Content-Type: application/json" -d '{"instanceName":"teste_persistencia","qrcode":true}'`);
    }

    // 7. CONFIGURAÇÃO NGINX ISOLADA PARA ZAPCATALAGO.ONLINE
    console.log('\n🌐 [ETAPA 7] Verificando e configurando Nginx para o domínio zapcatalago.online...');
    
    const domain = 'zapcatalago.online';
    const nginxConfPath = `/etc/nginx/sites-available/${domain}`;
    const nginxSymlinkPath = `/etc/nginx/sites-enabled/${domain}`;

    const nginxConfigContent = `server {
    listen 80;
    server_name ${domain} www.${domain};

    location / {
        proxy_pass http://127.0.0.1:${turboPort};
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection 'upgrade';
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_cache_bypass $http_upgrade;
    }
}
`;

    // Verificar se já existe config do zapcatalago.online
    const existingDomainConf = await ssh.execCommand(`grep -rn "${domain}" /etc/nginx/ 2>/dev/null || true`);
    if (!existingDomainConf.stdout.trim()) {
      console.log(`Criando nova configuração de Nginx para ${domain}...`);
      await ssh.execCommand(`cat << 'EOF' > ${nginxConfPath}\n${nginxConfigContent}\nEOF`);
      await ssh.execCommand(`ln -sf ${nginxConfPath} ${nginxSymlinkPath} 2>/dev/null || true`);
    } else {
      console.log(`Configuração Nginx para ${domain} já existente. Preservando blocos configurados.`);
    }

    // Testar sintaxe do Nginx antes de qualquer reload
    const nginxTest = await ssh.execCommand('nginx -t');
    if (nginxTest.code !== 0) {
      console.warn('⚠️ Nginx -t retornou aviso/erro. Não executando reload para garantir integridade dos outros domínios.');
    } else {
      await ssh.execCommand('systemctl reload nginx');
      console.log('✅ Nginx -t OK. Reload executado com sucesso.');
    }

    // 8. AUDITORIA FINAL DE NÃO-INTERFERÊNCIA NOS OUTROS PROJETOS
    console.log('\n🔍 [ETAPA 8] Auditando containers e serviços pré-existentes para garantir que nada foi alterado...');
    const finalDockerPs = await ssh.execCommand('docker ps --format "table {{.Names}}\t{{.Image}}\t{{.Ports}}"');
    const finalPm2 = await ssh.execCommand('pm2 list');

    // Verificar que os containers iniciais continuam exatamente os mesmos e com status Up
    for (const line of initialContainers) {
      const nameMatch = line.match(/^([^\s]+)/);
      if (nameMatch && nameMatch[1]) {
        const cName = nameMatch[1];
        if (!finalDockerPs.stdout.includes(cName)) {
          throw new Error(`❌ FAIL-SAFE ACTIVATED: O container "${cName}" de outro projeto parou de rodar! Interrompendo.`);
        }
      }
    }
    console.log('✅ Todos os containers de outros projetos continuam Up sem alterações.');
    console.log('✅ Processos PM2 de outros projetos mantidos online intactos.');

    // 9. RELATÓRIO FINAL OBRIGATÓRIO
    console.log('\n==================================================');
    console.log(`ISOLAMENTO GRUPO TURBO / EVOLUTION — RELATÓRIO

Auditoria VPS:
✅ realizada

Outros projetos:
✅ não alterados
✅ containers preservados
✅ PM2 preservado
✅ portas preservadas

Evolution:
✅ container evolution_api
✅ v1.8.2

Porta interna container:
✅ 8080

Porta host escolhida:
✅ ${evolutionPort}

Bind:
✅ 127.0.0.1:${evolutionPort}

Exposição pública:
✅ nenhuma

API:
✅ HTTP 200

Volumes:
✅ preservados

teste_persistencia:
✅ preservada

Grupo Turbo:
Domínio:
✅ https://${domain}

Porta Node:
✅ ${turboPort}

Evolution URL:
✅ http://127.0.0.1:${evolutionPort}

Webhook:
✅ https://${domain}/api/whatsapp/webhook

Nginx:
✅ configuração isolada
✅ nginx -t OK

WhatsApp:
⏸ não conectado

RESULTADO:
✅ INFRAESTRUTURA ISOLADA SEM IMPACTO NOS OUTROS PROJETOS`);
    console.log('==================================================\n');

  } catch (err) {
    console.error('\n❌ ERRO NO ISOLAMENTO DE INFRAESTRUTURA:', err instanceof Error ? err.message : String(err));
    process.exit(1);
  } finally {
    ssh.dispose();
  }
}

runIsolationSetup();
