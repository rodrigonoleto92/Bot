const { Client, LocalAuth } = require('whatsapp-web.js');
const QRCode = require('qrcode');
const express = require('express');
const cron = require('node-cron');
const fs = require('fs');
const path = require('path');

// ---------- Ambiente ----------
const PORT = process.env.PORT || 3000;
const TZ = process.env.TZ || 'America/Sao_Paulo';
const ADMIN_TOKEN = process.env.ADMIN_TOKEN || '';
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');

fs.mkdirSync(DATA_DIR, { recursive: true });
const CONFIG_FILE = path.join(DATA_DIR, 'config.json');

// ---------- Configuração editável pelo painel ----------
const DEFAULTS = {
  groupName: process.env.GROUP_NAME || '',
  templates: '🔥 Oferta do dia!\n{titulo}\n👉 {link}',
  items: '',
  times: process.env.TIMES || '09:00,12:00,15:00,18:00,20:00',
  mode: 'sequence',
  jitterMin: 3,
  active: true,
  next: 0,
};

let cfg = { ...DEFAULTS };
try { cfg = { ...DEFAULTS, ...JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8')) }; } catch {}
const saveCfg = () => fs.writeFileSync(CONFIG_FILE, JSON.stringify(cfg, null, 2));

// "Título | https://link" ou só "https://link"
function parseItems(text) {
  return String(text || '')
    .split('\n').map((l) => l.trim()).filter(Boolean)
    .map((l) => {
      if (l.includes('|')) {
        const i = l.lastIndexOf('|');
        return { titulo: l.slice(0, i).trim(), link: l.slice(i + 1).trim() };
      }
      return { titulo: '', link: l };
    })
    .filter((it) => it.link);
}

function buildMessage(item) {
  const modelos = cfg.templates.split(/^\s*---\s*$/m).map((t) => t.trim()).filter(Boolean);
  const modelo = modelos.length ? modelos[Math.floor(Math.random() * modelos.length)] : '{link}';
  return modelo.split('\n')
    .filter((l) => !(l.includes('{titulo}') && !item.titulo))
    .join('\n')
    .replaceAll('{titulo}', item.titulo)
    .replaceAll('{link}', item.link)
    .trim();
}

function pickItem(advance = true) {
  const items = parseItems(cfg.items);
  if (!items.length) return null;
  if (cfg.mode === 'random') return items[Math.floor(Math.random() * items.length)];
  const i = cfg.next % items.length;
  if (advance) { cfg.next = i + 1; saveCfg(); }
  return items[i];
}

// ---------- WhatsApp ----------
let status = 'iniciando...';
let lastQr = null;
let group = null;
let groupNames = [];

const client = new Client({
  authStrategy: new LocalAuth({ dataPath: path.join(DATA_DIR, 'session') }),
  puppeteer: {
    executablePath: process.env.PUPPETEER_EXECUTABLE_PATH || undefined,
    headless: true,
    args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage', '--disable-gpu'],
  },
});

async function refreshGroup() {
  const chats = await client.getChats();
  const groups = chats.filter((c) => c.isGroup);
  groupNames = groups.map((g) => g.name);
  group = groups.find((g) => g.name === cfg.groupName.trim()) || null;
  status = group
    ? `conectado ao grupo "${group.name}"`
    : `conectado, mas o grupo "${cfg.groupName}" não foi encontrado`;
}

async function enviar(advance = true) {
  if (!group) return 'Grupo não encontrado. Confira o nome do grupo.';
  const item = pickItem(advance);
  if (!item) return 'Nenhum link cadastrado.';
  try {
    await client.sendMessage(group.id._serialized, buildMessage(item), { linkPreview: true });
    console.log(new Date().toISOString(), '- enviado:', item.link);
    return 'Mensagem enviada!';
  } catch (e) {
    console.error('Erro ao enviar:', e.message);
    return 'Erro ao enviar: ' + e.message;
  }
}

// ---------- Agendamento ----------
let tasks = [];
function schedule() {
  tasks.forEach((t) => t.stop());
  tasks = [];
  cfg.times.split(',').map((t) => t.trim()).forEach((t) => {
    const m = t.match(/^(\d{1,2}):(\d{2})$/);
    if (!m || +m[1] > 23 || +m[2] > 59) return;
    tasks.push(cron.schedule(`${+m[2]} ${+m[1]} * * *`, () => {
      if (!cfg.active) return;
      const atraso = Math.floor(Math.random() * cfg.jitterMin * 60 * 1000);
      setTimeout(() => enviar(true), atraso);
    }, { timezone: TZ }));
  });
  console.log(`Agendados ${tasks.length} horários (${TZ})`);
}

client.on('qr', (qr) => { lastQr = qr; status = 'aguardando leitura do QR code'; });
client.on('authenticated', () => { status = 'autenticado, carregando...'; });
client.on('auth_failure', (m) => { status = 'falha na autenticação: ' + m; });
client.on('ready', async () => { lastQr = null; await refreshGroup(); });
client.on('disconnected', (reason) => { console.log('Desconectado:', reason); process.exit(1); });

client.initialize();
schedule();

// ---------- Painel web ----------
const app = express();
app.use(express.urlencoded({ extended: true, limit: '2mb' }));

const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

function auth(req, res, next) {
  if (!ADMIN_TOKEN) return res.status(503).send('Defina a variável ADMIN_TOKEN no servidor.');
  const token = req.query.token || (req.body && req.body.token);
  if (token !== ADMIN_TOKEN) return res.status(401).send('Não autorizado. Use ?token=SUA_SENHA na URL.');
  req.token = token;
  next();
}

app.get('/health', (_, res) => res.send('ok'));

app.get('/', auth, async (req, res) => {
  const total = parseItems(cfg.items).length;
  const proximo = total ? (cfg.next % total) + 1 : 0;
  const qr = lastQr ? await QRCode.toDataURL(lastQr, { width: 300 }) : '';
  const t = esc(req.token);
  res.send(`<!doctype html><html lang="pt-BR"><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
${lastQr ? '<meta http-equiv="refresh" content="8">' : ''}
<title>Bot WhatsApp</title>
<style>
 body{font-family:system-ui,sans-serif;max-width:720px;margin:0 auto;padding:16px;background:#f5f5f5;color:#222}
 .card{background:#fff;border-radius:10px;padding:16px;margin-bottom:14px;box-shadow:0 1px 3px #0002}
 label{display:block;font-weight:600;margin:12px 0 4px}
 input[type=text],input[type=number],select,textarea{width:100%;box-sizing:border-box;padding:9px;border:1px solid #ccc;border-radius:6px;font:inherit}
 textarea{font-family:ui-monospace,monospace;font-size:13px}
 small{color:#666} button{padding:10px 18px;border:0;border-radius:6px;background:#128c7e;color:#fff;font:inherit;cursor:pointer;margin:6px 6px 0 0}
 button.sec{background:#666}
 .msg{background:#e7f6ec;border:1px solid #9fd5b0;padding:10px;border-radius:6px;margin-bottom:14px}
</style>
<body>
<h2>Bot WhatsApp</h2>
${req.query.msg ? `<div class="msg">${esc(req.query.msg)}</div>` : ''}
<div class="card">
  <b>Status:</b> ${esc(status)}<br>
  <b>Links cadastrados:</b> ${total} &nbsp; <b>Próximo da fila:</b> #${proximo}
  ${qr ? `<p>Abra o WhatsApp &gt; Aparelhos conectados &gt; Conectar aparelho e escaneie:</p><img src="${qr}" alt="QR code">` : ''}
</div>

<form method="post" action="/save" class="card">
  <input type="hidden" name="token" value="${t}">
  <label>Nome exato do grupo</label>
  <input type="text" name="groupName" value="${esc(cfg.groupName)}">
  <small>Grupos encontrados: ${groupNames.length ? esc(groupNames.join(' • ')) : '(aparecem depois de conectar)'}</small>

  <label>Modelo da mensagem</label>
  <textarea name="templates" rows="6">${esc(cfg.templates)}</textarea>
  <small>Use {titulo} e {link}. Para variar o texto, escreva vários modelos separados por uma linha com apenas ---. O bot sorteia um a cada envio.</small>

  <label>Links (um por linha)</label>
  <textarea name="items" rows="14" placeholder="Massageador de pescoço | https://s.shopee.com.br/xxxx&#10;https://s.shopee.com.br/yyyy">${esc(cfg.items)}</textarea>
  <small>Formato: "Título do produto | link" ou só o link. Sem título, a linha com {titulo} é ignorada.</small>

  <label>Horários de envio (separados por vírgula)</label>
  <input type="text" name="times" value="${esc(cfg.times)}">
  <small>Exemplo: 09:00,12:30,18:00,21:00</small>

  <label>Ordem dos links</label>
  <select name="mode">
    <option value="sequence" ${cfg.mode === 'sequence' ? 'selected' : ''}>Em sequência (volta ao início quando acabar)</option>
    <option value="random" ${cfg.mode === 'random' ? 'selected' : ''}>Aleatória</option>
  </select>

  <label>Atraso aleatório máximo (minutos)</label>
  <input type="number" name="jitterMin" min="0" max="30" value="${esc(cfg.jitterMin)}">

  <label><input type="checkbox" name="active" ${cfg.active ? 'checked' : ''}> Envio automático ativo</label>
  <button type="submit">Salvar</button>
</form>

<div class="card">
  <form method="post" action="/test" style="display:inline"><input type="hidden" name="token" value="${t}"><button class="sec">Enviar próximo link agora (teste)</button></form>
  <form method="post" action="/reset" style="display:inline"><input type="hidden" name="token" value="${t}"><button class="sec">Reiniciar fila do início</button></form>
</div>
</body></html>`);
});

const back = (req, res, msg) =>
  res.redirect(`/?token=${encodeURIComponent(req.token)}&msg=${encodeURIComponent(msg)}`);

app.post('/save', auth, async (req, res) => {
  const b = req.body;
  cfg.groupName = String(b.groupName || '').trim();
  cfg.templates = String(b.templates || '{link}');
  cfg.items = String(b.items || '');
  cfg.times = String(b.times || '').trim();
  cfg.mode = b.mode === 'random' ? 'random' : 'sequence';
  cfg.jitterMin = Math.min(30, Math.max(0, Number(b.jitterMin) || 0));
  cfg.active = b.active === 'on';
  saveCfg();
  schedule();
  try { if (client.info) await refreshGroup(); } catch {}
  back(req, res, 'Configurações salvas!');
});

app.post('/test', auth, async (req, res) => back(req, res, await enviar(false)));
app.post('/reset', auth, (req, res) => { cfg.next = 0; saveCfg(); back(req, res, 'Fila reiniciada.'); });

app.listen(PORT, () => console.log('Painel na porta', PORT));
