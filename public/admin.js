/* ==============================================
   VoiceNest – 管理后台 admin.js
   登录 / 房间管理 / IP 命名与拉黑
   ============================================== */

(function () {
  'use strict';

  const TOKEN_KEY = 'voicenest_admin_token';
  let token = sessionStorage.getItem(TOKEN_KEY) || '';
  let roomsCache = [];   // 供 IP 绑定班级的下拉框使用

  const $ = id => document.getElementById(id);

  const loginScreen   = $('login-screen');
  const panelScreen   = $('panel-screen');
  const loginError    = $('login-error');
  const serverInfo    = $('server-info');

  // ══════════════════════════════════════════
  //  API 封装
  // ══════════════════════════════════════════

  async function api(method, url, body) {
    const opts = {
      method,
      headers: { 'Content-Type': 'application/json' }
    };
    if (token) opts.headers['Authorization'] = 'Bearer ' + token;
    if (body !== undefined) opts.body = JSON.stringify(body);

    const res = await fetch(url, opts);
    const data = await res.json().catch(() => ({}));
    if (res.status === 401 && url !== '/api/admin/login') {
      // token 失效 → 回到登录页
      token = '';
      sessionStorage.removeItem(TOKEN_KEY);
      showLogin();
      throw new Error(data.error || '登录已失效');
    }
    if (!res.ok) throw new Error(data.error || `请求失败 (${res.status})`);
    return data;
  }

  // ══════════════════════════════════════════
  //  屏幕切换
  // ══════════════════════════════════════════

  function showLogin() {
    panelScreen.classList.remove('active');
    loginScreen.classList.add('active');
  }

  function showPanel() {
    loginScreen.classList.remove('active');
    panelScreen.classList.add('active');
    loadAll();
  }

  // ══════════════════════════════════════════
  //  登录 / 退出
  // ══════════════════════════════════════════

  async function doLogin() {
    loginError.classList.add('hidden');
    try {
      const data = await api('POST', '/api/admin/login', {
        username: $('admin-user').value.trim(),
        password: $('admin-pass').value
      });
      token = data.token;
      sessionStorage.setItem(TOKEN_KEY, token);
      showPanel();
    } catch (e) {
      loginError.textContent = e.message;
      loginError.classList.remove('hidden');
    }
  }

  $('login-btn').addEventListener('click', doLogin);
  $('admin-pass').addEventListener('keydown', e => { if (e.key === 'Enter') doLogin(); });

  $('logout-btn').addEventListener('click', () => {
    token = '';
    sessionStorage.removeItem(TOKEN_KEY);
    showLogin();
  });

  // ══════════════════════════════════════════
  //  Tabs
  // ══════════════════════════════════════════

  document.querySelectorAll('.admin-tab').forEach(tab => {
    tab.addEventListener('click', () => {
      document.querySelectorAll('.admin-tab').forEach(t => t.classList.remove('active'));
      document.querySelectorAll('.admin-tab-body').forEach(b => b.classList.remove('active'));
      tab.classList.add('active');
      $('tab-' + tab.dataset.tab).classList.add('active');
    });
  });

  // ══════════════════════════════════════════
  //  房间管理
  // ══════════════════════════════════════════

  async function loadRooms() {
    try {
      const data = await api('GET', '/api/rooms');
      roomsCache = data.rooms || [];
      renderRooms(roomsCache);
    } catch (e) {
      showToast('❌ ' + e.message);
    }
  }

  function renderRooms(rooms) {
    $('rooms-count').textContent = rooms.length;
    const list = $('rooms-list');
    list.innerHTML = '';

    if (rooms.length === 0) {
      list.innerHTML = '<div class="admin-empty">暂无房间，请在上方创建</div>';
      return;
    }

    rooms.forEach(room => {
      const item = document.createElement('div');
      item.className = 'admin-item';
      item.innerHTML = `
        <div class="admin-item-main">
          <div>
            <div class="admin-item-name">🏫 ${escHtml(room.name)}</div>
            <div class="admin-item-meta">房间号 ${escHtml(room.id)} · ${room.participants} 人在线</div>
          </div>
        </div>
        <div class="admin-item-actions">
          <button class="btn-xs del">删除</button>
        </div>`;

      item.querySelector('.del').addEventListener('click', async () => {
        if (!confirm(`确定删除房间「${room.name}」？房间内的用户将被移出。`)) return;
        try {
          const r = await api('DELETE', '/api/admin/room/' + encodeURIComponent(room.id));
          showToast(r.unbound ? `✅ 房间已删除，${r.unbound} 台设备已自动解除绑定` : '✅ 房间已删除');
          loadRooms();
          loadIps();
        } catch (e) {
          showToast('❌ ' + e.message);
        }
      });

      list.appendChild(item);
    });
  }

  async function createRoom() {
    const name = $('new-room-name').value.trim();
    if (!name) return showToast('❌ 请输入房间名称');
    try {
      await api('POST', '/api/admin/room', { name });
      $('new-room-name').value = '';
      showToast(`✅ 房间「${name}」已创建`);
      loadRooms();
    } catch (e) {
      showToast('❌ ' + e.message);
    }
  }

  $('create-room-btn').addEventListener('click', createRoom);
  $('new-room-name').addEventListener('keydown', e => { if (e.key === 'Enter') createRoom(); });

  // ══════════════════════════════════════════
  //  IP 管理
  // ══════════════════════════════════════════

  async function loadIps() {
    try {
      const data = await api('GET', '/api/admin/ips');
      renderIps(data.ips || []);
    } catch (e) {
      showToast('❌ ' + e.message);
    }
  }

  function renderIps(ips) {
    $('ips-count').textContent = ips.length;
    const list = $('ips-list');
    list.innerHTML = '';

    if (ips.length === 0) {
      list.innerHTML = '<div class="admin-empty">暂无 IP 记录，设备访问系统后会自动出现在这里</div>';
      return;
    }

    ips.forEach(entry => {
      const item = document.createElement('div');
      item.className = 'admin-item';

      const boundRoom = roomsCache.find(r => r.id === entry.roomId);
      const roomOptions = ['<option value="">不自动进班</option>']
        .concat(roomsCache.map(r =>
          `<option value="${escHtml(r.id)}" ${r.id === entry.roomId ? 'selected' : ''}>${escHtml(r.name)}</option>`))
        .join('');

      item.innerHTML = `
        <div class="admin-item-main">
          <div>
            <div class="admin-item-name">${escHtml(entry.ip)} ${entry.online ? '<span class="badge-online on">在线</span>' : '<span class="badge-online off">离线</span>'}${entry.blocked ? ' <span class="badge-blocked">已拉黑</span>' : ''}</div>
            <div class="admin-item-meta">${entry.name ? '命名：' + escHtml(entry.name) : '未命名'}${boundRoom ? ' · 自动进「' + escHtml(boundRoom.name) + '」' : ''}</div>
          </div>
        </div>
        <div class="admin-item-actions">
          <input class="admin-name-input" type="text" placeholder="命名，如：七1班讲台" maxlength="30" value="${escHtml(entry.name)}" />
          <select class="admin-room-select">${roomOptions}</select>
          <label class="block-toggle"><input type="checkbox" ${entry.blocked ? 'checked' : ''}/>拉黑</label>
          <button class="btn-xs save">保存</button>
        </div>`;

      const nameInput = item.querySelector('.admin-name-input');
      const roomSelect = item.querySelector('.admin-room-select');
      const blockCheck = item.querySelector('.block-toggle input');

      roomSelect.addEventListener('change', async () => {
        try {
          await api('POST', '/api/admin/ip', {
            ip: entry.ip,
            name: nameInput.value.trim(),
            blocked: blockCheck.checked,
            roomId: roomSelect.value
          });
          const picked = roomsCache.find(r => r.id === roomSelect.value);
          showToast(picked
            ? `✅ 已绑定：该设备开机自动进「${picked.name}」`
            : '✅ 已取消自动进班');
          loadIps();
        } catch (e) {
          showToast('❌ ' + e.message);
        }
      });

      item.querySelector('.save').addEventListener('click', async () => {
        try {
          await api('POST', '/api/admin/ip', {
            ip: entry.ip,
            name: nameInput.value.trim(),
            blocked: blockCheck.checked,
            roomId: roomSelect.value
          });
          showToast(blockCheck.checked ? `⛔ ${entry.ip} 已拉黑` : `✅ ${entry.ip} 已保存`);
          loadIps();
        } catch (e) {
          showToast('❌ ' + e.message);
        }
      });

      list.appendChild(item);
    });
  }

  async function addIp() {
    const ip = $('new-ip').value.trim();
    if (!ip) return showToast('❌ 请输入 IP 地址');
    try {
      await api('POST', '/api/admin/ip', {
        ip,
        name: $('new-ip-name').value.trim(),
        blocked: false
      });
      $('new-ip').value = '';
      $('new-ip-name').value = '';
      showToast(`✅ ${ip} 已添加`);
      loadIps();
    } catch (e) {
      showToast('❌ ' + e.message);
    }
  }

  $('add-ip-btn').addEventListener('click', addIp);
  $('new-ip').addEventListener('keydown', e => { if (e.key === 'Enter') addIp(); });

  // ══════════════════════════════════════════
  //  Helpers
  // ══════════════════════════════════════════

  function escHtml(str) {
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  let toastTimer = null;
  function showToast(text) {
    const el = $('toast');
    if (!el) return;
    el.textContent = text;
    el.classList.remove('hidden');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.add('hidden'), 2800);
  }

  async function loadAll() {
    // 服务器地址展示
    try {
      const info = await api('GET', '/api/info');
      const ips = info.ips.length ? info.ips : ['localhost'];
      serverInfo.textContent = ips.map(ip => `https://${ip}:${info.port}`).join('\n');
    } catch { /* 忽略 */ }

    await loadRooms();   // 先拿房间列表，IP 行里的"绑定班级"下拉框才有选项
    loadIps();
  }

  // 在线状态自动刷新（只挂一次）
  setInterval(() => {
    if (token && panelScreen.classList.contains('active')) loadIps();
  }, 10000);

  // ── Init ──
  if (token) {
    // 尝试复用已有 token
    api('GET', '/api/rooms').then(() => showPanel()).catch(() => {});
  }

})();
