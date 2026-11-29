const express = require('express');
const { WebSocketServer } = require('ws');
const { v4: uuidv4 } = require('uuid');
const path = require('path');
const https = require('https');
const http = require('http');
const os = require('os');
const fs = require('fs');
const crypto = require('crypto');
const forge = require('node-forge');
const { exec } = require('child_process');

const app = express();
app.use(express.json());

const PORT = process.env.PORT || 3443;
const VERSION = '3.0.0';

// ── 路径（支持 pkg 打包成 exe 运行）──
const isPkg = typeof process.pkg !== 'undefined';
const baseDir = isPkg ? path.dirname(process.execPath) : __dirname;
const staticRoot = path.join(baseDir, 'public');
const DATA_FILE   = path.join(baseDir, 'rooms.json');
const ADMIN_FILE  = path.join(baseDir, 'admin.json');
const IPCONF_FILE = path.join(baseDir, 'ip_config.json');

// ══════════════════════════════════════════
//  JSON 持久化：rooms / admin / ip_config
// ══════════════════════════════════════════

// ── 房间 ──
const rooms = new Map(); // id -> { name, clients: Map }

function loadRooms() {
  try {
    if (!fs.existsSync(DATA_FILE)) return;
    const raw = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return;
    for (const [id, r] of Object.entries(raw)) {
      rooms.set(id, { name: (r && r.name) || id, clients: new Map() });
    }
    console.log(`📂 已加载 ${rooms.size} 个房间 (rooms.json)`);
  } catch (e) {
    console.error('❌ 读取 rooms.json 失败:', e.message);
  }
}

function saveRooms() {
  try {
    const data = {};
    for (const [id, room] of rooms) data[id] = { name: room.name };
    fs.writeFileSync(DATA_FILE, JSON.stringify(data, null, 2), 'utf8');
  } catch (e) {
    console.error('❌ 写入 rooms.json 失败:', e.message);
  }
}

// ── 管理员账号 ──
// 优先级：环境变量 ADMIN_USER / ADMIN_PASSWORD > admin.json > 内置默认值
// 每次登录都会重新读取，因此修改 admin.json 会立即生效，无需重启服务。
const DEFAULT_ADMIN = { username: 'admin', password: 'admin123' };

function loadAdmin() {
  const envUser = process.env.ADMIN_USER;
  const envPass = process.env.ADMIN_PASSWORD;
  if (envUser && envPass) return { username: envUser, password: envPass };

  try {
    if (!fs.existsSync(ADMIN_FILE)) {
      fs.writeFileSync(ADMIN_FILE, JSON.stringify(DEFAULT_ADMIN, null, 2), 'utf8');
      console.log('📌 已生成默认管理员账号 admin.json（admin / admin123），请尽快修改！');
      return DEFAULT_ADMIN;
    }
    const conf = JSON.parse(fs.readFileSync(ADMIN_FILE, 'utf8'));
    if (!conf || !conf.username || !conf.password) throw new Error('缺少 username 或 password');
    return conf;
  } catch (e) {
    console.error('❌ 读取 admin.json 失败:', e.message, '— 已回退到默认账号');
    return DEFAULT_ADMIN;
  }
}

// ── IP 配置（命名 + 拉黑 + 绑定的班级）──
const ipConfig = new Map(); // ip -> { name: '', blocked: false, roomId: '' }

function loadIpConfig() {
  try {
    if (fs.existsSync(IPCONF_FILE)) {
      const raw = JSON.parse(fs.readFileSync(IPCONF_FILE, 'utf8'));
      for (const [ip, v] of Object.entries(raw || {})) {
        ipConfig.set(ip, { name: v.name || '', blocked: !!v.blocked, roomId: v.roomId || '' });
      }
      console.log(`📂 已加载 ${ipConfig.size} 条 IP 配置 (ip_config.json)`);
    }
  } catch (e) {
    console.error('❌ 读取 ip_config.json 失败:', e.message);
  }
}

function saveIpConfig() {
  try {
    const data = {};
    for (const [ip, v] of ipConfig) data[ip] = { name: v.name, blocked: v.blocked, roomId: v.roomId || '' };
    fs.writeFileSync(IPCONF_FILE, JSON.stringify(data, null, 2), 'utf8');
  } catch (e) {
    console.error('❌ 写入 ip_config.json 失败:', e.message);
  }
}

function ensureIpEntry(ip) {
  if (!ipConfig.has(ip)) {
    ipConfig.set(ip, { name: '', blocked: false, roomId: '' });
    saveIpConfig();
  }
  return ipConfig.get(ip);
}

// ══════════════════════════════════════════
//  自签名 HTTPS 证书
// ══════════════════════════════════════════

function getLocalIPs() {
  const interfaces = os.networkInterfaces();
  const ips = [];
  for (const iface of Object.values(interfaces)) {
    for (const alias of iface) {
      if (alias.family === 'IPv4' && !alias.internal) ips.push(alias.address);
    }
  }
  return ips;
}

function generateCert(ips) {
  const keys = forge.pki.rsa.generateKeyPair(2048);
  const cert = forge.pki.createCertificate();
  cert.publicKey = keys.publicKey;
  cert.serialNumber = '01';
  cert.validity.notBefore = new Date();
  cert.validity.notAfter = new Date();
  cert.validity.notAfter.setFullYear(cert.validity.notBefore.getFullYear() + 1);
  const attrs = [
    { name: 'commonName', value: 'voicenest.local' },
    { name: 'organizationName', value: 'VoiceNest' },
    { name: 'countryName', value: 'CN' },
  ];
  cert.setSubject(attrs);
  cert.setIssuer(attrs);
  cert.setExtensions([
    { name: 'basicConstraints', cA: true },
    { name: 'keyUsage', keyCertSign: true, digitalSignature: true, keyEncipherment: true },
    { name: 'extKeyUsage', serverAuth: true },
    { name: 'subjectAltName', altNames: [
      { type: 2, value: 'localhost' },
      { type: 7, ip: '127.0.0.1' },
      ...ips.map(ip => ({ type: 7, ip }))
    ] }
  ]);
  cert.sign(keys.privateKey, forge.md.sha256.create());
  return { key: forge.pki.privateKeyToPem(keys.privateKey), cert: forge.pki.certificateToPem(cert) };
}

console.log('🔐 正在生成 TLS 证书…');
const pems = generateCert(getLocalIPs());
const server = https.createServer({ key: pems.key, cert: pems.cert }, app);
const wss = new WebSocketServer({ server });

// HTTP 80 → HTTPS 重定向
http.createServer((req, res) => {
  const host = (req.headers.host || '').split(':')[0];
  res.writeHead(301, { Location: `https://${host}:${PORT}${req.url}` });
  res.end();
}).listen(80, '0.0.0.0').on('error', () => { /* 80 端口不可用也无妨 */ });

// ══════════════════════════════════════════
//  HTTP 路由
// ══════════════════════════════════════════

// 静态文件：禁用缓存，避免浏览器沿用旧的 app.js / admin.js
app.use(express.static(staticRoot, {
  etag: false,
  lastModified: false,
  setHeaders(res) { res.setHeader('Cache-Control', 'no-store'); }
}));

// /admin 直接返回管理页（无需 .html 后缀）
app.get('/admin', (req, res) => {
  res.sendFile(path.join(staticRoot, 'admin.html'));
});

app.get('/api/info', (req, res) => {
  res.json({ ips: getLocalIPs(), port: PORT, version: VERSION });
});

// 版本探针：访问 /api/version 可确认跑的是不是新程序
app.get('/api/version', (req, res) => {
  res.json({ version: VERSION, features: ['admin', 'rooms', 'ip-config', 'ptt'] });
});

// ── 管理员鉴权（简单 token，存内存）──
const adminTokens = new Set();

function requireAdmin(req, res, next) {
  const auth = req.headers.authorization || '';
  const token = auth.startsWith('Bearer ') ? auth.slice(7) : '';
  if (adminTokens.has(token)) return next();
  res.status(401).json({ error: '未登录或登录已失效' });
}

// 管理员登录（每次都重新读 admin.json → 改密码即时生效）
app.post('/api/admin/login', (req, res) => {
  const { username, password } = req.body || {};
  const conf = loadAdmin();
  if (username === conf.username && password === conf.password) {
    const token = crypto.randomBytes(24).toString('hex');
    adminTokens.add(token);
    return res.json({ ok: true, token });
  }
  res.status(401).json({ error: '账号或密码错误' });
});

// 获取所有 IP 配置（含在线状态）
app.get('/api/admin/ips', requireAdmin, (req, res) => {
  const online = new Set();
  for (const [, room] of rooms) for (const [, c] of room.clients) online.add(c.ip);
  for (const c of lobbyClients) if (c.ip) online.add(c.ip);

  const list = [...ipConfig.entries()].map(([ip, v]) => ({
    ip, name: v.name, blocked: v.blocked, roomId: v.roomId || '', online: online.has(ip)
  }));
  res.json({ ips: list });
});

// 更新指定 IP 的命名 / 拉黑状态 / 绑定班级
app.post('/api/admin/ip', requireAdmin, (req, res) => {
  const { ip, name, blocked, roomId } = req.body || {};
  if (!ip || !/^[\d.:a-fA-F]+$/.test(ip)) return res.status(400).json({ error: '无效的 IP 地址' });

  const entry = ensureIpEntry(ip);
  if (typeof name === 'string') entry.name = name.slice(0, 30);
  if (typeof blocked === 'boolean') entry.blocked = blocked;
  if (typeof roomId === 'string') {
    // 只接受真实存在的房间，空字符串表示解除绑定
    entry.roomId = roomId && rooms.has(roomId) ? roomId : '';
  }
  saveIpConfig();

  // 若刚刚拉黑 → 立即踢掉该 IP 的所有连接
  if (entry.blocked) kickIp(ip);

  res.json({ ok: true, roomId: entry.roomId });
});

// 房间列表（公开接口，供大厅使用；WS 里也会推送）
app.get('/api/rooms', (req, res) => {
  res.json({ rooms: getRoomList() });
});

// 创建房间
app.post('/api/admin/room', requireAdmin, (req, res) => {
  const name = (req.body && req.body.name || '').trim().slice(0, 40);
  if (!name) return res.status(400).json({ error: '房间名称不能为空' });

  // 避免重名
  for (const [, room] of rooms) {
    if (room.name === name) return res.status(400).json({ error: '已存在同名房间' });
  }

  let id = crypto.randomBytes(3).toString('hex'); // 6 位房间号
  while (rooms.has(id)) { id = crypto.randomBytes(3).toString('hex'); }
  rooms.set(id, { name, clients: new Map() });
  saveRooms();
  broadcastRoomList();
  res.json({ ok: true, id, name });
});

// 删除房间
app.delete('/api/admin/room/:id', requireAdmin, (req, res) => {
  const id = req.params.id;
  if (!rooms.has(id)) return res.status(404).json({ error: '房间不存在' });

  const room = rooms.get(id);
  // 通知并移除房间内所有成员
  for (const [, client] of room.clients) {
    if (client.ws.readyState === 1) client.ws.send(JSON.stringify({ type: 'kicked', reason: '房间已被管理员删除' }));
  }
  rooms.delete(id);
  saveRooms();

  // 解绑所有指向该房间的 IP
  let unbound = 0;
  for (const [, v] of ipConfig) {
    if (v.roomId === id) { v.roomId = ''; unbound++; }
  }
  if (unbound > 0) saveIpConfig();

  broadcastRoomList();
  res.json({ ok: true, unbound });
});

// ══════════════════════════════════════════
//  WebSocket 信令
// ══════════════════════════════════════════

const lobbyClients = new Set();

// 解析真实局域网 IP（去掉 IPv6 映射前缀）
function getRemoteIp(req) {
  let ip = (req.socket && req.socket.remoteAddress) || '';
  if (ip.startsWith('::ffff:')) ip = ip.slice(7);
  return ip;
}

function getRoomList() {
  return [...rooms.entries()].map(([id, room]) => ({
    id, name: room.name, participants: room.clients.size
  }));
}

function broadcastRoomList() {
  const list = getRoomList();
  const data = JSON.stringify({ type: 'room_list', rooms: list });
  for (const client of lobbyClients) {
    if (client.readyState === 1) client.send(data);
  }
  // 房间内客户端也同步（例如房间被删、人数变化）
  for (const [, room] of rooms) {
    for (const [, client] of room.clients) {
      if (client.ws.readyState === 1) client.ws.send(data);
    }
  }
}

function broadcast(roomId, message, excludeId = null) {
  const room = rooms.get(roomId);
  if (!room) return;
  const data = JSON.stringify(message);
  for (const [id, client] of room.clients) {
    if (id !== excludeId && client.ws.readyState === 1) client.ws.send(data);
  }
}

function kickIp(ip) {
  for (const [roomId, room] of rooms) {
    for (const [id, client] of room.clients) {
      if (client.ip === ip && client.ws.readyState === 1) {
        client.ws.send(JSON.stringify({ type: 'blocked', message: '你的 IP 已被管理员限制访问' }));
        client.ws.close();
      }
    }
  }
  for (const client of lobbyClients) {
    if (client.ip === ip && client.readyState === 1) {
      client.send(JSON.stringify({ type: 'blocked', message: '你的 IP 已被管理员限制访问' }));
      client.close();
    }
  }
}

wss.on('connection', (ws, req) => {
  const clientId = uuidv4();
  const ip = getRemoteIp(req);
  let currentRoom = null;
  let username = '匿名';

  ensureIpEntry(ip);
  const ipEntry = ipConfig.get(ip);

  // ── 拉黑检查：直接拦截，无法进入选择界面 ──
  if (ipEntry.blocked) {
    ws.send(JSON.stringify({ type: 'blocked', message: '你的 IP 已被管理员限制访问' }));
    ws.close();
    return;
  }

  ws.isLobby = true;
  ws.ip = ip;
  lobbyClients.add(ws);

  ws.send(JSON.stringify({
    type: 'hello',
    id: clientId,
    ip,
    ipName: ipEntry.name || null,
    autoRoom: ipEntry.roomId && rooms.has(ipEntry.roomId) ? ipEntry.roomId : null,
    rooms: getRoomList()
  }));

  ws.on('message', (raw) => {
    let msg;
    try { msg = JSON.parse(raw); } catch { return; }

    switch (msg.type) {
      case 'join_room': {
        if (ipConfig.get(ip).blocked) { ws.close(); return; }
        const roomId = (msg.roomId || '').trim();
        const room = rooms.get(roomId);
        if (!room) {
          ws.send(JSON.stringify({ type: 'error', message: '房间不存在或已被删除' }));
          return;
        }

        // IP 命名优先：管理员命名过的 IP，昵称强制使用命名，忽略用户输入
        const conf = ipConfig.get(ip);
        username = conf.name ? conf.name : (msg.username || '匿名').slice(0, 30);

        lobbyClients.delete(ws);
        room.clients.set(clientId, { ws, username, muted: true, speaking: false, ip });
        currentRoom = roomId;

        const participants = [...room.clients.entries()].map(([id, c]) => ({
          id, username: c.username, muted: c.muted, speaking: c.speaking
        }));

        ws.send(JSON.stringify({
          type: 'joined_room',
          roomId,
          roomName: room.name,
          clientId,
          displayName: username,
          ip,
          participants
        }));

        broadcast(roomId, {
          type: 'participant_joined',
          id: clientId,
          username,
          muted: true,
          speaking: false
        }, clientId);

        broadcastRoomList();
        break;
      }

      case 'leave_room': {
        handleLeave();
        break;
      }

      case 'offer':
      case 'answer':
      case 'ice_candidate': {
        if (!currentRoom || !rooms.has(currentRoom)) return;
        const target = rooms.get(currentRoom).clients.get(msg.to);
        if (target && target.ws.readyState === 1) {
          target.ws.send(JSON.stringify({ ...msg, from: clientId }));
        }
        break;
      }

      // ── 按住说话状态广播（信令级，即时）──
      case 'ptt_start': {
        if (!currentRoom || !rooms.has(currentRoom)) return;
        const client = rooms.get(currentRoom).clients.get(clientId);
        if (client) { client.speaking = true; client.muted = false; }
        broadcast(currentRoom, { type: 'ptt_start', id: clientId });
        break;
      }

      case 'ptt_end': {
        if (!currentRoom || !rooms.has(currentRoom)) return;
        const client = rooms.get(currentRoom).clients.get(clientId);
        if (client) { client.speaking = false; client.muted = true; }
        broadcast(currentRoom, { type: 'ptt_end', id: clientId });
        break;
      }

      case 'chat_message': {
        if (!currentRoom) return;
        broadcast(currentRoom, {
          type: 'chat_message',
          from: clientId,
          username,
          text: (msg.text || '').slice(0, 500)
        }, clientId);
        break;
      }
    }
  });

  function handleLeave() {
    if (currentRoom && rooms.has(currentRoom)) {
      const room = rooms.get(currentRoom);
      room.clients.delete(clientId);
      broadcast(currentRoom, { type: 'participant_left', id: clientId });
      broadcastRoomList();
      currentRoom = null;
    }
    lobbyClients.add(ws);
  }

  ws.on('close', () => {
    lobbyClients.delete(ws);
    if (currentRoom && rooms.has(currentRoom)) {
      const room = rooms.get(currentRoom);
      room.clients.delete(clientId);
      broadcast(currentRoom, { type: 'participant_left', id: clientId });
      broadcastRoomList();
    }
  });
});

// ══════════════════════════════════════════
//  启动
// ══════════════════════════════════════════

loadRooms();
loadIpConfig();

server.listen(PORT, '0.0.0.0', () => {
  const ips = getLocalIPs();
  console.log(`\n🎙️  VoiceNest v${VERSION} 已启动 (HTTPS)\n`);
  console.log(`   用户端:  https://localhost:${PORT}`);
  console.log(`   管理后台: https://localhost:${PORT}/admin`);
  ips.forEach(ip => {
    console.log(`   局域网:   https://${ip}:${PORT}   |   管理后台 https://${ip}:${PORT}/admin`);
  });
  console.log('');
  console.log('   ⚠️  浏览器首次打开需信任自签名证书');
  console.log('   ⚠️  默认管理员账号 admin / admin123（见 admin.json，修改后即时生效）');
  console.log('   ⚠️  可用环境变量 ADMIN_USER / ADMIN_PASSWORD 覆盖账号密码');
  console.log('\n   [请保持此窗口开启 —— 服务器运行期间请勿关闭]\n');

  if (process.env.NO_OPEN) return;
  const openCmd = process.platform === 'win32' ? `start https://localhost:${PORT}/admin` :
                  process.platform === 'darwin' ? `open https://localhost:${PORT}/admin` :
                  `xdg-open https://localhost:${PORT}/admin`;
  exec(openCmd, (err) => { if (err) console.log('   (无法自动打开浏览器)'); });
});
