const { Client, LocalAuth, MessageMedia } = require('whatsapp-web.js');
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
const CACHE_FILE = path.join(DATA_DIR, 'meta-cache.json');

// ---------- Configuração editável pelo painel ----------
const DEFAULTS = {
  groupName: process.env.GROUP_NAME || '',
  templates: '🔥 Oferta do dia!\n{titulo}\n💰 {preco}\n👉 {link}',
  items: '',
  times: process.env.TIMES || '09:00,12:00,15:00,18:00',
  mode: 'sequence',
  jitterMin: 3,
  active: true,
  autoMeta: true,   // buscar título/imagem/preço a partir do link
  sendImage: true,  // enviar com imagem quando houver
  next: 0,
};

let cfg = { ...DEFAULTS };
try { cfg = { ...DEFAULTS, ...JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8')) }; } catch {}
const saveCfg = () => fs.writeFileSync(CONFIG_FILE, JSON.stringify(cfg, null, 2));

let metaCache = {};
try { metaCache = JSON.parse(fs.readFileSync(CACHE_FILE, 'utf8')); } catch {}
const saveCache = () => { try { fs.writeFileSync(CACHE_FILE, JSON.stringify(metaCache)); } catch {} };

// Linha aceita (qualquer ordem dos pedaços separados por |):
//   link
//   Título | link
//   Título | R$ 29,90 | link
//   Título | R$ 29,90 | link | link-da-imagem
function parseItems(text) {
  return String(text || '')
    .split('\n').map((l) => l.trim()).filter(Boolean)
    .map((l) => {
      const parts = l.split('|').map((p) => p.trim()).filter(Boolean);
      const isUrl = (p) => /^https?:\/\//i.test(p);
      const urls = parts.filter(isUrl);
      const rest = parts.filter((p) => !isUrl(p));
      return { titulo: rest[0] || '', preco: rest[1] || '', link: urls[0] || '', imagem: urls[1] || '' };
    })
    .filter((it) => it.link);
}

// ---------- Busca de título, imagem e preço no link ----------
const decode = (s) => String(s || '').replace(/&amp;/g, '&').replace(/&quot;/g, '"')
  .replace(/&#39;/g, "'").replace(/&#x27;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>');

function metaTag(html, prop) {
  const a = new RegExp(`<meta[^>]+(?:property|name)=["']${prop}["'][^>]*content=["']([^"']*)["']`, 'i');
  const b = new RegExp(`<meta[^>]+content=["']([^"']*)["'][^>]*(?:property|name)=["']${prop}["']`, 'i');
  const m = html.match(a) || html.match(b);
  return m ? decode(m[1]).trim() : '';
}

async function fetchMeta(link) {
  if (metaCache[link]) return metaCache[link];
  const vazio = { titulo: '', imagem: '', preco: '' };
  try {
    const r = await fetch(link, {
      redirect: 'follow',
      signal: AbortSignal.timeout(12000),
      headers: {
        'user-agent': 'facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)',
        accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.8',
        'accept-language': 'pt-BR,pt;q=0.9',
      },
    });
    const html = (await r.text()).slice(0, 600000);
    let titulo = metaTag(html, 'og:title') || decode((html.match(/<title[^>]*>([^<]*)<\/title>/i) || [])[1] || '').trim();
    titulo = titulo.replace(/\s*[|\-–]\s*Shopee.*$/i, '').trim();
    if (/^shopee/i.test(titulo) && titulo.length < 40) titulo = ''; // página genérica (bloqueio)
    const imagem = metaTag(html, 'og:image');
    let preco = metaTag(html, 'product:price:amount') || metaTag(html, 'og:price:amount');
    if (/^\d+(\.\d+)?$/.test(preco)) preco = 'R$ ' + Number(preco).toFixed(2).replace('.', ',');
    const meta = { titulo, imagem, preco };
    if (titulo || imagem) { metaCache[link] = meta; saveCache(); }
    return meta;
  } catch (e) {
    console.log('Não consegui ler o link:', e.message);
    return vazio;
  }
}

async function completarItem(item) {
  if (!cfg.autoMeta || (item.titulo && item.imagem && item.preco)) return item;
  const m = await fetchMeta(item.link);
  return {
    ...item,
    titulo: item.titulo || m.titulo,
    imagem: item.imagem || m.imagem,
    preco: item.preco || m.preco,
  };
}

// ---------- Montagem da mensagem ----------
function buildMessage(item) {
  const modelos = cfg.templates.split(/^\s*---\s*$/m).map((t) => t.trim()).filter(Boolean);
  const modelo = modelos.length ? modelos[Math.floor(Math.random() * modelos.length)] : '{link}';
  return modelo.split('\n')
    .filter((l) => !(l.includes('{titulo}') && !item.titulo))
    .filter((l) => !(l.includes('{preco}') && !item.preco))
    .join('\n')
    .replaceAll('{titulo}', item.titulo)
    .replaceAll('{preco}', item.preco)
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
  let item = pickItem(advance);
  if (!item) return 'Nenhum link cadastrado.';
  item = await completarItem(item);
  const texto = buildMessage(item);
  const id = group.id._serialized;
  try {
    if (cfg.sendImage && item.imagem) {
      try {
        const media = await MessageMedia.fromUrl(item.imagem, { unsafeMime: true });
        await client.sendMessage(id, media, { caption: texto });
        console.log(new Date().toISOString(), '- enviado com imagem:', item.link);
        return 'Mensagem enviada com imagem!';
      } catch (e) {
        console.log('Imagem falhou, enviando só texto:', e.message);
      }
    }
    await client.sendMessage(id, texto, { linkPreview: true });
    console.log(new Date().toISOString(), '- enviado:', item.link);
    return 'Mensagem enviada!' + (cfg.sendImage && !item.imagem ? ' (sem imagem: não encontrei nenhuma para este link)' : '');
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
 label.chk{font-weight:400;display:flex;gap:8px;align-items:center}
 input[type=text],input[type=number],select,textarea{width:100%;box-sizing:border-box;padding:9px;border:1px solid #ccc;border-radius:6px;font:inherit}
 textarea{font-family:ui-monospace,monospace;font-size:13px}
 small{color:#666} button{padding:10px 18px;border:0;border-radius:6px;background:#128c7e;color:#fff;font:inherit;cursor:pointer;margin:6px 6px 0 0}
 button.sec{background:#666}
 .msg{background:#e7f6ec;border:1px solid #9fd5b0;padding:10px;border-radius:6px;margin-bottom:14px;white-space:pre-wrap}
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
  <small>Use {titulo}, {preco} e {link}. Linhas com {titulo} ou {preco} somem se esse dado não existir. Para variar o texto, escreva vários modelos separados por uma linha com apenas ---. O bot sorteia um a cada envio.</small>

  <label>Links (um por linha)</label>
  <textarea name="items" rows="14" placeholder="https://s.shopee.com.br/xxxx&#10;Massageador de pescoço | R$ 29,90 | https://s.shopee.com.br/yyyy&#10;Título | R$ 49,90 | https://s.shopee.com.br/zzzz | https://link-da-imagem.jpg">${esc(cfg.items)}</textarea>
  <small>Formatos: só o link; ou "Título | link"; ou "Título | preço | link"; ou com o link de uma imagem no final. O que você escrever tem prioridade sobre o que o bot encontrar sozinho.</small>

  <label class="chk"><input type="checkbox" name="autoMeta" ${cfg.autoMeta ? 'checked' : ''}> Buscar título, imagem e preço automaticamente a partir do link</label>
  <label class="chk"><input type="checkbox" name="sendImage" ${cfg.sendImage ? 'checked' : ''}> Enviar com a imagem do produto (quando houver)</label>

  <label>Horários de envio (separados por vírgula)</label>
  <input type="text" name="times" value="${esc(cfg.times)}">
  <small>Exemplo: 08:00,10:00,12:30,15:00,18:30</small>

  <label>Ordem dos links</label>
  <select name="mode">
    <option value="sequence" ${cfg.mode === 'sequence' ? 'selected' : ''}>Em sequência (volta ao início quando acabar)</option>
    <option value="random" ${cfg.mode === 'random' ? 'selected' : ''}>Aleatória</option>
  </select>

  <label>Atraso aleatório máximo (minutos)</label>
  <input type="number" name="jitterMin" min="0" max="30" value="${esc(cfg.jitterMin)}">

  <label class="chk"><input type="checkbox" name="active" ${cfg.active ? 'checked' : ''}> Envio automático ativo</label>
  <button type="submit">Salvar</button>
</form>

<div class="card">
  <form method="post" action="/preview" style="display:inline"><input type="hidden" name="token" value="${t}"><button class="sec">Ver o que o bot encontra no próximo link</button></form>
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
  cfg.autoMeta = b.autoMeta === 'on';
  cfg.sendImage = b.sendImage === 'on';
  saveCfg();
  schedule();
  try { if (client.info) await refreshGroup(); } catch {}
  back(req, res, 'Configurações salvas!');
});

app.post('/preview', auth, async (req, res) => {
  let item = pickItem(false);
  if (!item) return back(req, res, 'Nenhum link cadastrado.');
  item = await completarItem(item);
  back(req, res,
    `Link: ${item.link}\n` +
    `Título: ${item.titulo || '(não encontrado)'}\n` +
    `Preço: ${item.preco || '(não encontrado)'}\n` +
    `Imagem: ${item.imagem ? 'encontrada' : '(não encontrada)'}\n\n` +
    `Mensagem:\n${buildMessage(item)}`);
});

app.post('/test', auth, async (req, res) => back(req, res, await enviar(false)));
app.post('/reset', auth, (req, res) => { cfg.next = 0; saveCfg(); back(req, res, 'Fila reiniciada.'); });

app.listen(PORT, () => console.log('Painel na porta', PORT));
