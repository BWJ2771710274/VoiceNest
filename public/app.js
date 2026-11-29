/* ==============================================
   VoiceNest – app.js
   班级选择大厅 → 点击进房 → 按住说话 (PTT)
   ============================================== */

(function () {
  'use strict';

  // ── State ──
  let ws = null;
  let myId = null;
  let myIp = '';
  let myUsername = '';
  let ipNamed = false;          // IP 已被管理员命名 → 输入框禁用
  let currentRoomId = null;
  let currentRoomName = '';
  let localStream = null;
  let isPttActive = false;
  let masterVolume = 1.0;
  let unreadChat = 0;
  let chatOpen = false;
  let settingsOpen = false;
  let blockedForever = false;   // 被拉黑后不再自动重连
  let joinRequestedRoom = null; // 等麦克风权限期间记住要进的房间

  // ── 应用模式（教室机开机自启）：?auto=1 免点击直接进房 ──
  const QS = new URLSearchParams(location.search);
  let autoMode = ['1', 'true', 'yes'].includes((QS.get('auto') || '').toLowerCase());
  const QS_ROOM = QS.get('room') || '';       // 可指定房间号
  const QS_NAME = QS.get('name') || '';       // 可指定昵称
  let autoRoomId = null;                      // 自动进房的房间
  let autoJoinTried = false;

  let selectedMicId = null;
  let selectedOutId = null;

  const peers = new Map();          // peerId -> { pc, audioEl }
  const participants = new Map();   // id -> { username, muted, speaking }

  const RTC_CONFIG = { iceServers: [{ urls: 'stun:stun.l.google.com:19302' }] };

  // ── DOM refs ──
  const $ = id => document.getElementById(id);

  const blockedScreen      = $('blocked-screen');
  const blockedMessage     = $('blocked-message');
  const lobbyScreen        = $('lobby-screen');
  const roomScreen         = $('room-screen');
  const usernameInput      = $('username-input');
  const ipNamedTip         = $('ip-named-tip');
  const roomList           = $('room-list');
  const roomCount          = $('room-count');
  const displayRoomName    = $('display-room-name');
  const displayRoomCode    = $('display-room-code');
  const participantsList   = $('participants-list');
  const voiceGrid          = $('voice-grid');
  const pttBtn             = $('ptt-btn');
  const leaveBtn           = $('leave-btn');
  const chatToggleBtn      = $('chat-toggle-btn');
  const chatPanel          = $('chat-panel');
  const chatCloseBtn       = $('chat-close-btn');
  const chatMessages       = $('chat-messages');
  const chatInput          = $('chat-input');
  const chatSendBtn        = $('chat-send-btn');
  const chatBadge          = $('chat-badge');
  const connectingOverlay  = $('connecting-overlay');
  const settingsToggleBtn  = $('settings-toggle-btn');
  const settingsPanel      = $('settings-panel');
  const settingsCloseBtn   = $('settings-close-btn');
  const micSelectRoom      = $('mic-select-room');
  const outSelectRoom      = $('out-select-room');
  const autoStartOverlay   = $('autostart-overlay');
  const autoStartText      = $('autostart-text');
  const autoStartBtn       = $('autostart-btn');
  const autoStartSkip      = $('autostart-skip');

  // ══════════════════════════════════════════
  //  屏幕切换
  // ══════════════════════════════════════════

  function showBlocked(message) {
    blockedForever = true;
    if (blockedMessage) blockedMessage.textContent = message || '你的 IP 已被管理员限制访问';
    if (blockedScreen) blockedScreen.classList.remove('hidden');
    if (lobbyScreen) lobbyScreen.classList.remove('active');
    if (roomScreen) roomScreen.classList.remove('active');
  }

  function showLobby() {
    if (roomScreen) roomScreen.classList.remove('active');
    if (lobbyScreen) lobbyScreen.classList.add('active');
  }

  function showRoom() {
    if (lobbyScreen) lobbyScreen.classList.remove('active');
    if (roomScreen) roomScreen.classList.add('active');
  }

  // ══════════════════════════════════════════
  //  按住说话 (PTT)
  // ══════════════════════════════════════════

  function setPttActive(active) {
    if (active === isPttActive) return;
    isPttActive = active;

    if (active) {
      if (localStream) localStream.getAudioTracks().forEach(t => (t.enabled = true));
      send({ type: 'ptt_start' });
      pttBtn.classList.add('active');
      pttBtn.textContent = '🔊 正在说话…';
    } else {
      if (localStream) localStream.getAudioTracks().forEach(t => (t.enabled = false));
      send({ type: 'ptt_end' });
      pttBtn.classList.remove('active');
      pttBtn.textContent = '🎤 按住说话';
      updateSpeakingUI(myId, false);
    }
  }

  pttBtn.addEventListener('mousedown',   e => { e.preventDefault(); setPttActive(true); });
  pttBtn.addEventListener('mouseup',     e => { e.preventDefault(); setPttActive(false); });
  pttBtn.addEventListener('mouseleave',  () => { if (isPttActive) setPttActive(false); });
  pttBtn.addEventListener('touchstart',  e => { e.preventDefault(); setPttActive(true); }, { passive: false });
  pttBtn.addEventListener('touchend',    e => { e.preventDefault(); setPttActive(false); }, { passive: false });
  pttBtn.addEventListener('touchcancel', () => { if (isPttActive) setPttActive(false); });
  // 防止拖拽选中
  pttBtn.addEventListener('contextmenu', e => e.preventDefault());

  // ══════════════════════════════════════════
  //  WebSocket
  // ══════════════════════════════════════════

  function connectWS() {
    const protocol = location.protocol === 'https:' ? 'wss' : 'ws';
    ws = new WebSocket(`${protocol}://${location.host}`);

    ws.onopen = () => console.log('[WS] 已连接');

    ws.onmessage = (event) => {
      let msg;
      try { msg = JSON.parse(event.data); } catch { return; }
      handleServerMessage(msg);
    };

    ws.onclose = () => {
      console.log('[WS] 已断开');
      if (blockedForever) return; // 被拉黑，不再重连

      // 断线后清理房间状态：应用模式会自动重新进房，普通模式回到大厅
      currentRoomId = null;
      autoJoinTried = false;
      for (const [id] of peers) closePeer(id);
      peers.clear();
      if (autoMode) showAutoStart(true, '连接中断，正在重连…', false);
      else showLobby();

      setTimeout(connectWS, 2000);
    };

    ws.onerror = () => {};
  }

  function send(obj) {
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(obj));
    }
  }

  // ── 服务器消息 ──
  async function handleServerMessage(msg) {
    switch (msg.type) {
      case 'hello': {
        myId = msg.id;
        myIp = msg.ip;

        if (msg.ipName) {
          ipNamed = true;
          myUsername = msg.ipName;
          usernameInput.value = msg.ipName;
          usernameInput.disabled = true;
          ipNamedTip.textContent = `你的设备已被管理员命名为「${msg.ipName}」`;
          ipNamedTip.classList.remove('hidden');
        } else if (QS_NAME) {
          myUsername = QS_NAME;
          usernameInput.value = QS_NAME;
        }

        renderRoomList(msg.rooms || []);

        // 决定自动进哪个班：URL 指定 > 管理员给该 IP 绑定的班级 > 全系统只有一个班
        const boundRoom = msg.autoRoom || null;
        autoRoomId = QS_ROOM
          || boundRoom
          || ((msg.rooms && msg.rooms.length === 1) ? msg.rooms[0].id : null);

        // 管理员给这个 IP 绑定了班级 → 等同于应用模式，不再要求网址带 ?auto=1
        if (boundRoom) autoMode = true;

        if (autoMode && autoRoomId) tryAutoJoin();
        break;
      }

      case 'room_list':
        renderRoomList(msg.rooms || []);
        break;

      case 'joined_room':
        await onJoinedRoom(msg);
        break;

      case 'participant_joined':
        participants.set(msg.id, { username: msg.username, muted: msg.muted, speaking: msg.speaking });
        addParticipantUI(msg.id, msg.username, msg.muted);
        addVoiceCard(msg.id, msg.username, msg.muted, msg.speaking);
        showToast(`${msg.username} 加入了班级`);
        break;

      case 'participant_left': {
        const p = participants.get(msg.id);
        if (p) showToast(`${p.username} 离开了班级`);
        participants.delete(msg.id);
        removeParticipantUI(msg.id);
        removeVoiceCard(msg.id);
        closePeer(msg.id);
        break;
      }

      // ── PTT 状态（信令广播，所有人即时可见）──
      case 'ptt_start':
        updateSpeakingUI(msg.id, true);
        break;

      case 'ptt_end':
        updateSpeakingUI(msg.id, false);
        break;

      case 'offer':
        await handleOffer(msg);
        break;

      case 'answer':
        await handleAnswer(msg);
        break;

      case 'ice_candidate':
        await handleIceCandidate(msg);
        break;

      case 'chat_message':
        addChatMessage(msg.from, msg.username, msg.text, false);
        break;

      case 'kicked':
        showAutoStart(false);
        showToast(msg.reason || '已被移出房间');
        await backToLobby();
        break;

      case 'blocked':
        showAutoStart(false);
        try { ws.close(); } catch {}
        ws = null;
        showBlocked(msg.message);
        break;

      case 'error':
        showAutoStart(false);
        // 自动进房失败（如绑定的班级已被删除）→ 退回班级大厅，别卡在遮罩上
        if (autoMode && !currentRoomId) {
          autoMode = false;
          autoJoinTried = false;
          showLobby();
        }
        showToast(msg.message || '服务器错误');
        break;
    }
  }

  // ══════════════════════════════════════════
  //  大厅：班级列表
  // ══════════════════════════════════════════

  function renderRoomList(rooms) {
    roomCount.textContent = rooms.length;
    roomList.innerHTML = '';

    if (rooms.length === 0) {
      roomList.innerHTML = '<div class="room-list-empty">暂无开放班级，请联系管理员创建</div>';
      return;
    }

    rooms.forEach(room => {
      const item = document.createElement('div');
      item.className = 'room-item';
      item.innerHTML = `
        <div class="room-item-main">
          <span class="room-item-icon">🏫</span>
          <div>
            <div class="room-item-name">${escHtml(room.name)}</div>
            <div class="room-item-meta">${room.participants} 人在线 · 房间号 ${escHtml(room.id)}</div>
          </div>
        </div>
        <span class="room-item-arrow">进入 ›</span>`;

      item.addEventListener('click', () => joinRoom(room.id));
      roomList.appendChild(item);
    });
  }

  // 点击班级 → 先要麦克风权限 → 再 join_room
  async function joinRoom(roomId) {
    if (currentRoomId) return;
    try {
      showConnecting(true);
      await ensureMicPermission();
      showConnecting(false);
      joinRequestedRoom = roomId;
      send({ type: 'join_room', roomId, username: ipNamed ? '' : (usernameInput.value.trim() || '匿名') });
    } catch (e) {
      showConnecting(false);
      showToast('❌ 需要麦克风权限才能进入对讲，请在浏览器中允许');
    }
  }

  // ══════════════════════════════════════════
  //  应用模式：免点击自动进房
  // ══════════════════════════════════════════

  function showAutoStart(visible, text, showBtn) {
    if (!autoStartOverlay) return;
    autoStartOverlay.classList.toggle('hidden', !visible);
    if (text) autoStartText.textContent = text;
    if (showBtn !== undefined) autoStartBtn.classList.toggle('hidden', !showBtn);
  }

  async function tryAutoJoin() {
    if (!autoMode || autoJoinTried || currentRoomId) return;
    if (!autoRoomId) return;          // 不知道进哪个班 → 老老实实显示大厅
    if (blockedForever) return;

    autoJoinTried = true;
    showAutoStart(true, '正在进入班级…', false);

    try {
      await ensureMicPermission();
    } catch (e) {
      // 浏览器要求用户手势才能给麦克风 → 留一个按钮，点一下就行
      showAutoStart(true, '教室机已就绪，点击下方按钮开始对讲', true);
      return;
    }

    send({ type: 'join_room', roomId: autoRoomId, username: ipNamed ? '' : myUsername });
  }

  if (autoStartBtn) {
    autoStartBtn.addEventListener('click', async () => {
      autoStartBtn.classList.add('hidden');
      showAutoStart(true, '正在进入班级…', false);
      try {
        await ensureMicPermission();
        send({ type: 'join_room', roomId: autoRoomId, username: ipNamed ? '' : myUsername });
      } catch (e) {
        showAutoStart(true, '麦克风被拒绝，请在浏览器设置中允许后刷新', true);
      }
    });
  }

  // 兜底：不想自动进班时，手动回到班级大厅
  if (autoStartSkip) {
    autoStartSkip.addEventListener('click', () => {
      autoMode = false;
      autoJoinTried = true;
      showAutoStart(false);
      showLobby();
    });
  }

  // ══════════════════════════════════════════
  //  进房 / 离房
  // ══════════════════════════════════════════

  async function onJoinedRoom(msg) {
    joinRequestedRoom = null;
    showAutoStart(false);
    currentRoomId = msg.roomId;
    currentRoomName = msg.roomName;
    myId = msg.clientId;
    if (msg.displayName) myUsername = msg.displayName;
    if (ipNamed) usernameInput.value = myUsername;

    displayRoomName.textContent = msg.roomName;
    displayRoomCode.textContent = msg.roomId;

    participantsList.innerHTML = '';
    voiceGrid.innerHTML = '';
    participants.clear();
    chatMessages.innerHTML = '<div class="chat-msg-empty">还没有消息。</div>';

    await populateDevices();

    msg.participants.forEach(p => {
      participants.set(p.id, { username: p.username, muted: p.muted, speaking: p.speaking });
      addParticipantUI(p.id, p.username, p.muted);
      addVoiceCard(p.id, p.username, p.muted, p.speaking);
    });

    showRoom();
    setPttActive(false);

    // ★ 关键：后进房的人主动向房间里已有的人发起 WebRTC 连接
    for (const p of msg.participants) {
      if (p.id !== myId) {
        await createPeerConnection(p.id, true);
      }
    }
  }

  async function backToLobby() {
    setPttActive(false);
    send({ type: 'leave_room' });
    currentRoomId = null;

    for (const [id] of peers) closePeer(id);
    peers.clear();
    participants.clear();

    if (localStream) {
      localStream.getTracks().forEach(t => t.stop());
      localStream = null;
    }
    showLobby();
  }

  if (leaveBtn) {
    leaveBtn.addEventListener('click', () => backToLobby());
  }

  // 防误关：在房间里关闭 / 刷新页面时先弹确认，避免老师顺手点掉
  window.addEventListener('beforeunload', (e) => {
    if (!currentRoomId) return;
    e.preventDefault();
    e.returnValue = '';
    return '';
  });

  // ══════════════════════════════════════════
  //  麦克风
  // ══════════════════════════════════════════

  async function ensureMicPermission() {
    if (localStream) return;
    const constraints = {
      audio: selectedMicId ? { deviceId: { exact: selectedMicId } } : true,
      video: false
    };
    localStream = await navigator.mediaDevices.getUserMedia(constraints);
    // 默认静音：进房后必须按住说话才开启
    localStream.getAudioTracks().forEach(t => (t.enabled = false));
    await populateDevices();
  }

  async function populateDevices() {
    let devices;
    try { devices = await navigator.mediaDevices.enumerateDevices(); }
    catch { return; }

    const inputs = devices.filter(d => d.kind === 'audioinput');
    const outputs = devices.filter(d => d.kind === 'audiooutput');
    if (inputs.length === 0) return;

    const fillSelect = (el, list, selectedId) => {
      if (!el) return;
      el.innerHTML = '';
      list.forEach((d, i) => {
        const opt = document.createElement('option');
        opt.value = d.deviceId;
        opt.textContent = d.label || `设备 ${i + 1}`;
        if (d.deviceId === selectedId) opt.selected = true;
        el.appendChild(opt);
      });
    };

    fillSelect(micSelectRoom, inputs, selectedMicId);
    fillSelect(outSelectRoom, outputs, selectedOutId);
  }

  async function switchMicrophone(deviceId) {
    if (deviceId === selectedMicId) return;
    selectedMicId = deviceId;

    let newStream;
    try {
      newStream = await navigator.mediaDevices.getUserMedia({
        audio: { deviceId: { exact: deviceId } },
        video: false
      });
    } catch (err) {
      showToast('❌ 无法切换麦克风: ' + err.message);
      return;
    }

    if (localStream) localStream.getTracks().forEach(t => t.stop());
    localStream = newStream;
    localStream.getAudioTracks().forEach(t => (t.enabled = isPttActive));

    const newTrack = localStream.getAudioTracks()[0];
    for (const [, peer] of peers) {
      const sender = peer.pc.getSenders().find(s => s.track && s.track.kind === 'audio');
      if (sender) {
        try { await sender.replaceTrack(newTrack); }
        catch (e) { console.warn('[switchMic] replaceTrack 失败:', e); }
      }
    }
    showToast('🎤 麦克风已切换');
  }

  async function switchOutput(deviceId) {
    selectedOutId = deviceId;
    for (const [, peer] of peers) {
      if (peer.audioEl && typeof peer.audioEl.setSinkId === 'function') {
        try { await peer.audioEl.setSinkId(deviceId); }
        catch (e) { console.warn('[switchOut]', e); }
      }
    }
    showToast('🔊 输出已切换');
  }

  navigator.mediaDevices.addEventListener('devicechange', () => populateDevices());
  if (micSelectRoom) micSelectRoom.addEventListener('change', () => switchMicrophone(micSelectRoom.value));
  if (outSelectRoom) outSelectRoom.addEventListener('change', () => switchOutput(outSelectRoom.value));

  // ══════════════════════════════════════════
  //  设置面板
  // ══════════════════════════════════════════

  if (settingsToggleBtn) {
    settingsToggleBtn.addEventListener('click', () => {
      settingsOpen = !settingsOpen;
      settingsPanel.classList.toggle('hidden', !settingsOpen);
    });
  }
  if (settingsCloseBtn) {
    settingsCloseBtn.addEventListener('click', () => {
      settingsOpen = false;
      settingsPanel.classList.add('hidden');
    });
  }

  // ══════════════════════════════════════════
  //  聊天
  // ══════════════════════════════════════════

  if (chatToggleBtn) {
    chatToggleBtn.addEventListener('click', () => {
      chatOpen = !chatOpen;
      chatPanel.classList.toggle('hidden', !chatOpen);
      if (chatOpen) {
        unreadChat = 0;
        chatBadge.classList.add('hidden');
        chatInput.focus();
      }
    });
  }
  if (chatCloseBtn) {
    chatCloseBtn.addEventListener('click', () => {
      chatOpen = false;
      chatPanel.classList.add('hidden');
    });
  }

  if (chatSendBtn) chatSendBtn.addEventListener('click', sendChat);
  if (chatInput) chatInput.addEventListener('keydown', e => { if (e.key === 'Enter') sendChat(); });

  function sendChat() {
    const text = chatInput.value.trim();
    if (!text) return;
    send({ type: 'chat_message', text });
    addChatMessage(myId, myUsername, text, true);
    chatInput.value = '';
  }

  function addChatMessage(fromId, username, text, isMine) {
    const empty = chatMessages.querySelector('.chat-msg-empty');
    if (empty) empty.remove();

    const time = new Date().toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' });
    const div = document.createElement('div');
    div.className = 'chat-msg' + (isMine ? ' mine' : '');
    div.innerHTML = `
      <div class="chat-msg-header">
        <span class="chat-msg-user">${escHtml(username)}</span>
        <span class="chat-msg-time">${time}</span>
      </div>
      <div class="chat-msg-text">${escHtml(text)}</div>`;
    chatMessages.appendChild(div);
    chatMessages.scrollTop = chatMessages.scrollHeight;

    if (!chatOpen && !isMine) {
      unreadChat++;
      chatBadge.textContent = unreadChat;
      chatBadge.classList.remove('hidden');
    }
  }

  // ══════════════════════════════════════════
  //  参与者 UI
  // ══════════════════════════════════════════

  function addParticipantUI(id, username, muted) {
    const el = document.createElement('div');
    el.className = 'participant-item' + (muted ? ' muted' : '');
    el.id = 'participant-' + id;
    const initial = username.charAt(0).toUpperCase();
    const isMe = id === myId;
    el.innerHTML = `
      <div class="participant-avatar">${escHtml(initial)}</div>
      <span class="participant-name">${escHtml(username)}${isMe ? '（你）' : ''}</span>
      <span class="muted-icon" title="已静音">🔇</span>`;
    participantsList.appendChild(el);
  }

  function removeParticipantUI(id) {
    const el = document.getElementById('participant-' + id);
    if (el) el.remove();
  }

  function addVoiceCard(id, username, muted, speaking) {
    const card = document.createElement('div');
    card.className = 'voice-card' + (muted ? ' muted' : '') + (speaking ? ' speaking' : '');
    card.id = 'voice-card-' + id;
    const initial = username.charAt(0).toUpperCase();
    const isMe = id === myId;
    card.innerHTML = `
      <div class="voice-avatar">${escHtml(initial)}</div>
      <div class="voice-name">${escHtml(username)}${isMe ? '（你）' : ''}</div>
      <div class="wave-bars hidden">
        <div class="wave-bar"></div><div class="wave-bar"></div>
        <div class="wave-bar"></div><div class="wave-bar"></div>
        <div class="wave-bar"></div>
      </div>
      <div class="voice-status">${speaking ? '🗣️ 正在说话' : (muted ? '🔇 静音中' : '🎤 准备就绪')}</div>`;
    voiceGrid.appendChild(card);
  }

  function removeVoiceCard(id) {
    const el = document.getElementById('voice-card-' + id);
    if (el) el.remove();
  }

  function updateSpeakingUI(id, speaking) {
    const sideEl = document.getElementById('participant-' + id);
    if (sideEl) sideEl.classList.toggle('speaking', speaking);

    const cardEl = document.getElementById('voice-card-' + id);
    if (cardEl) {
      cardEl.classList.toggle('speaking', speaking);
      const statusEl = cardEl.querySelector('.voice-status');
      if (statusEl) {
        statusEl.textContent = speaking ? '🗣️ 正在说话' : (cardEl.classList.contains('muted') ? '🔇 静音中' : '🎤 准备就绪');
      }
      const waveBars = cardEl.querySelector('.wave-bars');
      if (waveBars) waveBars.classList.toggle('hidden', !speaking);
    }

    const p = participants.get(id);
    if (p) p.speaking = speaking;
  }

  // ══════════════════════════════════════════
  //  WebRTC
  // ══════════════════════════════════════════

  async function createPeerConnection(peerId, isInitiator) {
    if (peers.has(peerId)) return peers.get(peerId).pc;

    const pc = new RTCPeerConnection(RTC_CONFIG);
    const audioEl = new Audio();
    audioEl.autoplay = true;
    audioEl.setAttribute('playsinline', '');
    audioEl.volume = Math.min(masterVolume, 1);
    // iOS Safari 要求音频元素在 DOM 中才能播放
    audioEl.style.display = 'none';
    document.body.appendChild(audioEl);
    peers.set(peerId, { pc, audioEl });

    if (localStream) {
      localStream.getTracks().forEach(track => pc.addTrack(track, localStream));
    }

    pc.ontrack = (event) => {
      const [remoteStream] = event.streams;
      audioEl.srcObject = remoteStream;
      // 部分浏览器会拦截自动播放 → 显式 play 并给出提示
      const tryPlay = () => audioEl.play().catch(() => {
        showToast('🔈 浏览器拦截了音频播放，请点一下页面任意处');
        const resume = () => {
          audioEl.play().catch(() => {});
          document.removeEventListener('click', resume);
          document.removeEventListener('touchstart', resume);
        };
        document.addEventListener('click', resume, { once: true });
        document.addEventListener('touchstart', resume, { once: true });
      });
      tryPlay();
    };

    pc.onicecandidate = (e) => {
      if (e.candidate) {
        send({ type: 'ice_candidate', to: peerId, candidate: e.candidate });
      }
    };

    pc.onconnectionstatechange = () => {
      console.log(`[WebRTC] ${peerId} → ${pc.connectionState}`);
      if (pc.connectionState === 'failed') {
        showToast('⚠️ 与对方的音频连接失败，请双方刷新重试');
      }
    };

    if (isInitiator) {
      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      send({ type: 'offer', to: peerId, sdp: pc.localDescription });
    }

    return pc;
  }

  async function handleOffer(msg) {
    const pc = await createPeerConnection(msg.from, false);
    await pc.setRemoteDescription(new RTCSessionDescription(msg.sdp));
    const answer = await pc.createAnswer();
    await pc.setLocalDescription(answer);
    send({ type: 'answer', to: msg.from, sdp: pc.localDescription });
  }

  async function handleAnswer(msg) {
    const peer = peers.get(msg.from);
    if (peer) {
      await peer.pc.setRemoteDescription(new RTCSessionDescription(msg.sdp));
    }
  }

  async function handleIceCandidate(msg) {
    const peer = peers.get(msg.from);
    if (peer && msg.candidate) {
      try {
        await peer.pc.addIceCandidate(new RTCIceCandidate(msg.candidate));
      } catch (e) {
        console.warn('[ICE]', e);
      }
    }
  }

  function closePeer(id) {
    const peer = peers.get(id);
    if (peer) {
      peer.pc.close();
      if (peer.audioEl) {
        peer.audioEl.srcObject = null;
        if (peer.audioEl.parentNode) peer.audioEl.parentNode.removeChild(peer.audioEl);
      }
      peers.delete(id);
    }
  }

  // ══════════════════════════════════════════
  //  Helpers
  // ══════════════════════════════════════════

  function showConnecting(visible) {
    if (connectingOverlay) connectingOverlay.classList.toggle('hidden', !visible);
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

  function escHtml(str) {
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  // ── Init ──
  connectWS();

})();
