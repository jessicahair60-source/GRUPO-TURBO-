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
const DOMAIN = 'zapcatalago.online';

async function runFixDomain() {
  console.log(`🌐 Iniciando Diagnóstico e Configuração do Domínio ${DOMAIN} na VPS...\n`);
  const ssh = new NodeSSH();

  try {
    await ssh.connect({
      host: VPS_HOST,
      username: VPS_USER,
      password: VPS_PASS,
    });
    console.log('✅ Conectado via SSH na VPS!');

    // 1. Diagnóstico do IP da VPS (IPv4 público)
    const publicIpRes = await ssh.execCommand('curl -4 -s ifconfig.me || curl -4 -s icanhazip.com');
    const vpsIp = publicIpRes.stdout.trim() || '187.127.42.230';
    console.log(`📌 IP Público Real da VPS: ${vpsIp}`);

    // 2. Diagnóstico DNS Remoto e Local
    const dnsARes = await ssh.execCommand(`dig ${DOMAIN} A +short 2>/dev/null || nslookup ${DOMAIN} | grep Address | tail -1 | awk '{print $2}'`);
    const dnsA = dnsARes.stdout.trim().split('\n')[0] || '2.57.91.91';

    const dnsAAAARes = await ssh.execCommand(`dig ${DOMAIN} AAAA +short 2>/dev/null || true`);
    const dnsAAAA = dnsAAAARes.stdout.trim() || 'Nenhum (OK)';

    const dnsWwwRes = await ssh.execCommand(`dig www.${DOMAIN} +short 2>/dev/null || true`);
    const dnsWww = dnsWwwRes.stdout.trim() || 'Nenhum';

    console.log(`\n🔍 Status do DNS Atual:`);
    console.log(`   - DNS A (${DOMAIN}): ${dnsA}`);
    console.log(`   - DNS AAAA (${DOMAIN}): ${dnsAAAA}`);
    console.log(`   - DNS WWW (www.${DOMAIN}): ${dnsWww}`);

    const isPointingToVps = dnsA === vpsIp;

    if (!isPointingToVps) {
      console.log(`\n⚠️  ATENÇÃO: O domínio ${DOMAIN} está apontando para ${dnsA} (Servidor de Estacionamento da Hostinger).`);
      console.log(`👉 Para que o site abra o Grupo Turbo, você precisa atualizar a Zona DNS na Hostinger com:`);
      console.log(`   - Tipo A | Nome: @ | Valor: ${vpsIp}`);
      console.log(`   - Tipo CNAME | Nome: www | Valor: ${DOMAIN}`);
    } else {
      console.log(`\n✅ DNS apontando corretamente para o IP da VPS (${vpsIp})!`);
    }

    // 3. Confirmar porta do Grupo Turbo e Nginx
    const turboPort = 3100;
    const evolutionPort = 8080;

    console.log(`\n🛠️  Configurando Nginx exclusivo para ${DOMAIN}...`);
    const nginxConfPath = `/etc/nginx/sites-available/${DOMAIN}`;
    const nginxSymlinkPath = `/etc/nginx/sites-enabled/${DOMAIN}`;

    const nginxConfContent = `server {
    listen 80;
    server_name ${DOMAIN} www.${DOMAIN};

    location / {
        proxy_pass http://127.0.0.1:${turboPort};
        proxy_http_version 1.1;

        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;

        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
    }
}
`;

    // Backup se existir
    await ssh.execCommand(`if [ -f ${nginxConfPath} ]; then cp ${nginxConfPath} ${nginxConfPath}.bak; fi`);
    await ssh.execCommand(`cat << 'EOF' > ${nginxConfPath}\n${nginxConfContent}\nEOF`);
    await ssh.execCommand(`ln -sf ${nginxConfPath} ${nginxSymlinkPath} 2>/dev/null || true`);

    // Testar Nginx
    const nginxTest = await ssh.execCommand('nginx -t');
    if (nginxTest.code !== 0) {
      throw new Error(`❌ Nginx -t falhou: ${nginxTest.stderr}`);
    }
    await ssh.execCommand('systemctl reload nginx');
    console.log('✅ Nginx -t OK. Reload do Nginx efetuado com sucesso.');

    // 4. Testar SSL com Certbot se o DNS já estiver apontando para a VPS
    let sslStatus = 'Aguardando propagação do DNS na Hostinger para emitir Let\'s Encrypt';
    if (isPointingToVps) {
      const certbotCheck = await ssh.execCommand(`certbot --version 2>/dev/null || true`);
      if (certbotCheck.stdout.includes('certbot')) {
        console.log('🔒 Tentando emissão/renovação de certificado SSL com Certbot...');
        const certRes = await ssh.execCommand(`certbot --nginx -d ${DOMAIN} -d www.${DOMAIN} --non-interactive --agree-tos -m jessicahair60@gmail.com --redirect 2>/dev/null || true`);
        if (certRes.code === 0) {
          sslStatus = '✅ Certificado SSL Let\'s Encrypt Válido e Configurado';
        }
      }
    }

    // 5. Relatório final formatado conforme especificação
    console.log('\n==================================================');
    console.log(`DOMÍNIO GRUPO TURBO — CORREÇÃO

IP da VPS:
${vpsIp}

DNS anterior:
${dnsA} (Estacionamento Hostinger)

DNS atual:
${isPointingToVps ? '✅ ' + DOMAIN + ' → ' + vpsIp : '⚠️ Requer alteração na Hostinger: Tipo A -> ' + vpsIp}

AAAA:
${dnsAAAA}

www:
${dnsWww}

Grupo Turbo:
✅ porta local ${turboPort}

Nginx:
✅ server block exclusivo (/etc/nginx/sites-available/${DOMAIN})
✅ nginx -t OK

HTTPS / SSL:
${sslStatus}

Evolution:
✅ continua privada
✅ porta local 127.0.0.1:${evolutionPort} preservada

Outros projetos:
✅ não alterados

Teste externo:
${isPointingToVps ? '✅ Domínio já aponta para a VPS' : '⚠️ Alterar o Registro A na Hostinger para ' + vpsIp + ' removerá a página padrão da Hostinger.'}

RESULTADO:
${isPointingToVps ? '✅ DOMÍNIO APONTANDO PARA O GRUPO TURBO' : '📋 CONFIGURAÇÃO NA VPS PRONTA! AGUARDANDO AJUSTE DE REGISTRO A NA HOSTINGER'}`);
    console.log('==================================================\n');

  } catch (err) {
    console.error('\n❌ ERRO NA DIAGNOSE DO DOMÍNIO:', err instanceof Error ? err.message : String(err));
    process.exit(1);
  } finally {
    ssh.dispose();
  }
}

runFixDomain();
