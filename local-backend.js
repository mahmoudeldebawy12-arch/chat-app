// ------------------------------------------------------------------
// وضع التجربة الفورية المحلي لتطبيق «شات»
// يعمل فوراً بدون إعداد Firebase مع حفظ البيانات في المتصفح
// ومزامنة لحظية بين التبويبات المفتوحة على نفس الجهاز عبر BroadcastChannel
// ------------------------------------------------------------------

const STATE_KEY = 'chat_app_local_state_v1';
const SESSION_KEY = 'chat_app_local_session_v1';
const CHANNEL_NAME = 'chat_app_local_sync_v1';

const AVATAR_COLORS = ['#0f5c45', '#1d4ed8', '#b45309', '#be185d', '#0f766e', '#4338ca', '#475569'];

export const DEFAULT_PRIVACY = {
  activityStatus: true,
  lastSeen: 'everyone',
  photo: 'everyone',
  phone: 'contacts',
  bio: 'everyone',
  readReceipts: true,
  showTyping: true,
  findByPhone: true
};

export function normalizePhone(raw = '') {
  const digits = String(raw || '').replace(/[^\d+]/g, '');
  if (!digits) return '';
  if (digits.startsWith('+')) return digits;
  // Common Egyptian local mobile format 01XXXXXXXXX -> +201XXXXXXXXX
  if (/^01[0125]\d{8}$/.test(digits)) return '+2' + digits;
  if (/^201[0125]\d{8}$/.test(digits)) return '+' + digits;
  return digits.startsWith('00') ? '+' + digits.slice(2) : digits;
}

export function normalizeUsername(raw = '') {
  return String(raw || '').trim().replace(/^@+/, '').toLowerCase().replace(/[^a-z0-9._]/g, '').slice(0, 28);
}

const DEMO_CONTACTS = {
  demo_ahmed: {
    uid: 'demo_ahmed',
    name: 'أحمد علي',
    username: 'ahmed_ali',
    phone: '+201012345678',
    email: 'ahmed@example.com',
    photoUrl: '',
    bio: 'مطور ويب — متاح دايماً ☕',
    color: '#1d4ed8',
    online: true,
    lastSeen: Date.now(),
    privacy: { ...DEFAULT_PRIVACY, phone: 'everyone' }
  },
  demo_sara: {
    uid: 'demo_sara',
    name: 'سارة محمد',
    username: 'sara_ux',
    phone: '+201122334455',
    email: 'sara@example.com',
    photoUrl: '',
    bio: 'تصميم واجهات وتجربة مستخدم ✨',
    color: '#be185d',
    online: true,
    lastSeen: Date.now() - 4 * 60 * 1000,
    privacy: { ...DEFAULT_PRIVACY, phone: 'nobody', bio: 'contacts' }
  },
  demo_kareem: {
    uid: 'demo_kareem',
    name: 'كريم حسن',
    username: 'kareem_dev',
    phone: '+201234567890',
    email: 'kareem@example.com',
    photoUrl: '',
    bio: 'قهوة وشغل وكود 🚀',
    color: '#b45309',
    online: false,
    lastSeen: Date.now() - 42 * 60 * 1000,
    privacy: { ...DEFAULT_PRIVACY, activityStatus: false, lastSeen: 'nobody', phone: 'nobody' }
  }
};

const DEMO_REPLIES = {
  demo_ahmed: [
    'تمام جداً يا بطل، وصلتني رسالتك 👍',
    'حبيبي الله يسعدك! لو احتجت أي تعديل في التطبيق أنا موجود.',
    'هايل والله، التجربة طالعة سلسة وسريعة جداً 🔥',
    'ثواني وهبص عليها وأرد عليك بالتفصيل ✨'
  ],
  demo_sara: [
    'يا هلا! الألوان والوضع الداكن شكلهم جميل أوي 🌸',
    'تمام وصلتني، هراجع التصميم وأبعتلك ملاحظاتي!',
    'جرب تبعت رسالة لمرة واحدة ① أو تسجّل ريكورد، كله شغال تمام 😊'
  ],
  demo_kareem: [
    'على طول! يلا نظبط الباقي النهاردة 🚀',
    'فكرة ممتازة، موافق عليها جداً 💯',
    'تمام يا صديقي، متفقين!'
  ]
};

function uidGen(prefix = 'id') {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

function pickColor(seed = '') {
  let h = 0;
  for (let i = 0; i < seed.length; i++) h = (h * 31 + seed.charCodeAt(i)) >>> 0;
  return AVATAR_COLORS[h % AVATAR_COLORS.length];
}

function defaultState() {
  return {
    users: { ...DEMO_CONTACTS },
    chats: {},
    messages: {},
    statuses: [],
    calls: [],
    seededFor: {}
  };
}

function loadState() {
  try {
    const raw = localStorage.getItem(STATE_KEY);
    if (!raw) return defaultState();
    const parsed = JSON.parse(raw);
    const mergedUsers = { ...(parsed.users || {}) };
    Object.entries(DEMO_CONTACTS).forEach(([k, demo]) => {
      mergedUsers[k] = {
        ...demo,
        ...(mergedUsers[k] || {}),
        username: mergedUsers[k]?.username || demo.username,
        phone: mergedUsers[k]?.phone || demo.phone,
        privacy: { ...demo.privacy, ...(mergedUsers[k]?.privacy || {}) }
      };
    });
    Object.keys(mergedUsers).forEach((k) => {
      if (!mergedUsers[k].privacy) mergedUsers[k].privacy = { ...DEFAULT_PRIVACY };
      else mergedUsers[k].privacy = { ...DEFAULT_PRIVACY, ...mergedUsers[k].privacy };
    });
    return {
      users: mergedUsers,
      chats: parsed.chats || {},
      messages: parsed.messages || {},
      statuses: Array.isArray(parsed.statuses) ? parsed.statuses : [],
      calls: Array.isArray(parsed.calls) ? parsed.calls : [],
      seededFor: parsed.seededFor || {}
    };
  } catch {
    return defaultState();
  }
}

let channel = null;
try {
  if ('BroadcastChannel' in window) channel = new BroadcastChannel(CHANNEL_NAME);
} catch {}

const subscribers = new Set();
let state = loadState();
let replyTimers = new Map();

function notifySubscribers() {
  subscribers.forEach((fn) => {
    try { fn(state); } catch {}
  });
}

function persistState(broadcast = true) {
  try {
    localStorage.setItem(STATE_KEY, JSON.stringify(state));
  } catch {
    // Handle storage quota gracefully by trimming old media data if needed
    throw new Error('مساحة التخزين المحلية ممتلئة — احذف بعض الصور أو الريكوردات القديمة أو اربط Firebase.');
  }
  if (broadcast && channel) {
    try { channel.postMessage({ type: 'state_updated', ts: Date.now() }); } catch {}
  }
  notifySubscribers();
}

if (channel) {
  channel.addEventListener('message', (ev) => {
    if (ev.data?.type === 'state_updated') {
      state = loadState();
      notifySubscribers();
    }
  });
}

window.addEventListener('storage', (ev) => {
  if (ev.key === STATE_KEY) {
    state = loadState();
    notifySubscribers();
  }
});

export function subscribeLocal(fn) {
  subscribers.add(fn);
  fn(state);
  return () => subscribers.delete(fn);
}

export function getLocalSession() {
  try {
    const raw = localStorage.getItem(SESSION_KEY);
    if (!raw) return null;
    const uid = JSON.parse(raw)?.uid;
    return uid && state.users[uid] ? state.users[uid] : null;
  } catch {
    return null;
  }
}

function saveSession(uid) {
  if (!uid) localStorage.removeItem(SESSION_KEY);
  else localStorage.setItem(SESSION_KEY, JSON.stringify({ uid }));
}

function ensureDemoSeed(user) {
  if (state.seededFor[user.uid]) return;
  const now = Date.now();

  // 1-to-1 chat with Ahmed (includes unread + ready View Once message)
  const ahmedChatId = [user.uid, 'demo_ahmed'].sort().join('_');
  if (!state.chats[ahmedChatId]) {
    state.chats[ahmedChatId] = {
      id: ahmedChatId,
      isGroup: false,
      isDemo: true,
      members: [user.uid, 'demo_ahmed'],
      memberProfiles: {
        [user.uid]: { name: user.name, email: user.email, color: user.color },
        demo_ahmed: {
          name: DEMO_CONTACTS.demo_ahmed.name,
          email: DEMO_CONTACTS.demo_ahmed.email,
          color: DEMO_CONTACTS.demo_ahmed.color
        }
      },
      unread: { [user.uid]: 1, demo_ahmed: 0 },
      typing: {},
      createdBy: 'demo_ahmed',
      lastMessage: '① رسالة لمرة واحدة',
      lastMessageViewOnce: true,
      lastMessageSender: 'demo_ahmed',
      lastMessageRead: false,
      lastMessageAt: now - 2 * 60 * 1000
    };
    state.messages[ahmedChatId] = [
      {
        id: uidGen('m'),
        senderId: 'demo_ahmed',
        senderName: 'أحمد علي',
        type: 'text',
        text: 'أهلاً بيك في تطبيق شات! 👋\nالتطبيق شغال معاك فوراً في وضع التجربة المحلية عشان تجرب كل المميزات.',
        viewOnce: false,
        opened: false,
        seenBy: ['demo_ahmed', user.uid],
        reactions: {},
        createdAt: now - 14 * 60 * 1000
      },
      {
        id: uidGen('m'),
        senderId: user.uid,
        senderName: user.name,
        type: 'text',
        text: 'التصميم جميل جداً وسريع على الموبايل 🔥',
        viewOnce: false,
        opened: false,
        seenBy: [user.uid, 'demo_ahmed'],
        reactions: { demo_ahmed: '❤️' },
        createdAt: now - 9 * 60 * 1000
      },
      {
        id: uidGen('m'),
        senderId: 'demo_ahmed',
        senderName: 'أحمد علي',
        type: 'text',
        text: 'جرّب تفتح الرسالة السرية دي — بمجرد ما تقفلها هتتحذف نهائياً وتتحول لـ ⊘ تم الفتح 🔒✨',
        viewOnce: true,
        opened: false,
        openedBy: [],
        seenBy: ['demo_ahmed'],
        reactions: {},
        createdAt: now - 2 * 60 * 1000
      }
    ];
  }

  // Group chat
  const groupId = `demo_group_${user.uid}`;
  if (!state.chats[groupId]) {
    state.chats[groupId] = {
      id: groupId,
      isGroup: true,
      isDemo: true,
      name: 'شباب المشروع 🚀',
      color: '#0f5c45',
      members: [user.uid, 'demo_ahmed', 'demo_sara', 'demo_kareem'],
      memberProfiles: {
        [user.uid]: { name: user.name, email: user.email, color: user.color },
        demo_ahmed: { name: DEMO_CONTACTS.demo_ahmed.name, email: DEMO_CONTACTS.demo_ahmed.email, color: DEMO_CONTACTS.demo_ahmed.color },
        demo_sara: { name: DEMO_CONTACTS.demo_sara.name, email: DEMO_CONTACTS.demo_sara.email, color: DEMO_CONTACTS.demo_sara.color },
        demo_kareem: { name: DEMO_CONTACTS.demo_kareem.name, email: DEMO_CONTACTS.demo_kareem.email, color: DEMO_CONTACTS.demo_kareem.color }
      },
      unread: { [user.uid]: 0, demo_ahmed: 0, demo_sara: 0, demo_kareem: 0 },
      typing: {},
      createdBy: user.uid,
      lastMessage: 'يلا نبعت الصور والتحديثات هنا 👍',
      lastMessageViewOnce: false,
      lastMessageSender: 'demo_sara',
      lastMessageRead: true,
      lastMessageAt: now - 35 * 60 * 1000
    };
    const m1 = {
      id: uidGen('m'),
      senderId: 'demo_kareem',
      senderName: 'كريم حسن',
      type: 'text',
      text: 'المجموعة الجديدة جاهزة يا شباب!',
      viewOnce: false,
      opened: false,
      seenBy: ['demo_kareem', 'demo_sara', 'demo_ahmed', user.uid],
      reactions: { demo_ahmed: '👍' },
      createdAt: now - 48 * 60 * 1000
    };
    state.messages[groupId] = [
      m1,
      {
        id: uidGen('m'),
        senderId: 'demo_sara',
        senderName: 'سارة محمد',
        type: 'text',
        text: 'يلا نبعت الصور والتحديثات هنا 👍',
        replyTo: { author: 'كريم حسن', text: m1.text },
        viewOnce: false,
        opened: false,
        seenBy: ['demo_sara', 'demo_ahmed', user.uid],
        reactions: { demo_kareem: '❤️' },
        createdAt: now - 35 * 60 * 1000
      }
    ];
  }

  // 1-to-1 chat with Sara
  const saraChatId = [user.uid, 'demo_sara'].sort().join('_');
  if (!state.chats[saraChatId]) {
    state.chats[saraChatId] = {
      id: saraChatId,
      isGroup: false,
      isDemo: true,
      members: [user.uid, 'demo_sara'],
      memberProfiles: {
        [user.uid]: { name: user.name, email: user.email, color: user.color },
        demo_sara: { name: DEMO_CONTACTS.demo_sara.name, email: DEMO_CONTACTS.demo_sara.email, color: DEMO_CONTACTS.demo_sara.color }
      },
      unread: { [user.uid]: 0, demo_sara: 0 },
      typing: {},
      createdBy: 'demo_sara',
      lastMessage: 'تقدر تجرّب الوضع الفاتح من الإعدادات أو من الأيقونة على اليمين ☀️',
      lastMessageViewOnce: false,
      lastMessageSender: 'demo_sara',
      lastMessageRead: true,
      lastMessageAt: now - 2 * 60 * 60 * 1000
    };
    state.messages[saraChatId] = [
      {
        id: uidGen('m'),
        senderId: 'demo_sara',
        senderName: 'سارة محمد',
        type: 'text',
        text: 'تقدر تجرّب الوضع الفاتح من الإعدادات أو من الأيقونة على اليمين ☀️',
        viewOnce: false,
        opened: false,
        seenBy: ['demo_sara', user.uid],
        reactions: {},
        createdAt: now - 2 * 60 * 60 * 1000
      }
    ];
  }

  // Seed statuses once if empty
  if (!state.statuses.some((s) => (s.expiresAt || 0) > now)) {
    state.statuses.push(
      {
        id: uidGen('st'),
        authorId: 'demo_ahmed',
        authorName: 'أحمد علي',
        color: '#0f5c45',
        text: 'الحمد لله دائماً وأبداً 🌿',
        seenBy: ['demo_ahmed'],
        createdAt: now - 40 * 60 * 1000,
        expiresAt: now + 23 * 60 * 60 * 1000
      },
      {
        id: uidGen('st'),
        authorId: 'demo_sara',
        authorName: 'سارة محمد',
        color: '#831843',
        text: 'التفاصيل الصغيرة بتفرق في كل تجربة تصميم ✨',
        seenBy: ['demo_sara'],
        createdAt: now - 2 * 60 * 60 * 1000,
        expiresAt: now + 22 * 60 * 60 * 1000
      }
    );
  }

  // Seed a sample call record
  if (!state.calls.some((c) => (c.members || []).includes(user.uid))) {
    state.calls.unshift({
      id: uidGen('call'),
      chatId: ahmedChatId,
      name: 'أحمد علي',
      kind: 'voice',
      callerId: 'demo_ahmed',
      members: [user.uid, 'demo_ahmed'],
      createdAt: now - 3 * 60 * 60 * 1000
    });
  }

  state.seededFor[user.uid] = true;
}

export function localLoginOrRegister({ mode = 'login', email, phone, username, name, isGoogle = false }) {
  const cleanPhone = normalizePhone(phone || '');
  const cleanUser = normalizeUsername(username || '');
  const cleanEmail = (email || (isGoogle ? 'mahmoud.demo@gmail.com' : cleanPhone ? `${cleanPhone.replace(/\+/g, '')}@phone.local` : 'guest@chat.local')).trim().toLowerCase();

  let existing = Object.values(state.users).find((u) => {
    if (u.uid.startsWith('demo_')) return false;
    if (cleanPhone && normalizePhone(u.phone || '') === cleanPhone) return true;
    if (email && u.email === cleanEmail) return true;
    if (isGoogle && u.email === cleanEmail) return true;
    return false;
  });

  if (!existing) {
    const seed = cleanPhone ? `p_${cleanPhone.replace(/\+/g, '')}` : cleanEmail.replace(/[^a-z0-9]/g, '_');
    const uid = `local_${seed.slice(0, 28)}`;
    const defaultUser = cleanUser || (cleanPhone ? `user_${cleanPhone.slice(-4)}` : cleanEmail.split('@')[0].replace(/[^a-z0-9._]/g, '_') || 'user');
    const displayName = (name && name.trim())
      || (isGoogle ? 'محمود الدباوي' : cleanPhone ? `مستخدم ${cleanPhone.slice(-4)}` : cleanEmail.split('@')[0] || 'مستخدم');
    existing = {
      uid,
      name: displayName,
      username: defaultUser,
      phone: cleanPhone,
      email: cleanEmail,
      photoUrl: '',
      bio: 'مرحباً! أنا أستخدم تطبيق شات.',
      color: pickColor(uid),
      online: true,
      lastSeen: Date.now(),
      privacy: { ...DEFAULT_PRIVACY },
      isLocal: true
    };
    state.users[uid] = existing;
  } else {
    existing.online = true;
    existing.lastSeen = Date.now();
    existing.privacy = { ...DEFAULT_PRIVACY, ...(existing.privacy || {}) };
    if (mode === 'register') {
      if (name && name.trim()) existing.name = name.trim();
      if (cleanPhone) existing.phone = cleanPhone;
      if (cleanUser) existing.username = cleanUser;
    }
  }

  ensureDemoSeed(existing);
  saveSession(existing.uid);
  persistState();
  return existing;
}

export function localSignOut(uid) {
  if (uid && state.users[uid]) {
    state.users[uid].online = false;
    state.users[uid].lastSeen = Date.now();
  }
  saveSession(null);
  persistState();
}

export function localUpdateProfile(uid, updates = {}) {
  const user = state.users[uid];
  if (!user) return null;

  const next = { ...user };
  if (updates.name !== undefined) next.name = String(updates.name).trim() || user.name;
  if (updates.bio !== undefined) next.bio = String(updates.bio).trim();
  if (updates.phone !== undefined) next.phone = normalizePhone(updates.phone);
  if (updates.photoUrl !== undefined) next.photoUrl = updates.photoUrl;
  if (updates.username !== undefined) {
    const cleanU = normalizeUsername(updates.username);
    if (cleanU) {
      const taken = Object.values(state.users).find((u) => u.uid !== uid && normalizeUsername(u.username || '') === cleanU);
      if (taken) throw new Error(`اسم المستخدم @${cleanU} مستخدم بالفعل — اختار اسماً آخر`);
    }
    next.username = cleanU;
  }
  if (updates.privacy !== undefined) {
    next.privacy = { ...DEFAULT_PRIVACY, ...(user.privacy || {}), ...updates.privacy };
  }

  state.users[uid] = next;
  Object.values(state.chats).forEach((c) => {
    if (c.memberProfiles?.[uid]) {
      c.memberProfiles[uid] = {
        ...c.memberProfiles[uid],
        name: next.name,
        username: next.username || '',
        photoUrl: next.photoUrl || '',
        phone: next.phone || ''
      };
    }
  });
  persistState();
  return next;
}

export function localGetChats(uid) {
  return Object.values(state.chats)
    .filter((c) => (c.members || []).includes(uid))
    .sort((a, b) => (b.lastMessageAt || 0) - (a.lastMessageAt || 0));
}

export function localGetMessages(chatId) {
  return [...(state.messages[chatId] || [])].sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
}

export function localGetStatuses() {
  const now = Date.now();
  return state.statuses
    .filter((s) => (s.expiresAt || 0) > now)
    .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
}

export function localGetCalls(uid) {
  return state.calls
    .filter((c) => (c.members || []).includes(uid))
    .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
}

export function localGetPeer(peerId) {
  return state.users[peerId] || null;
}

export function localMarkChatRead(chatId, uid) {
  const chat = state.chats[chatId];
  if (!chat) return;
  const user = state.users[uid];
  const allowReceipts = user?.privacy?.readReceipts !== false;

  let changed = false;
  if (chat.unread && chat.unread[uid]) {
    chat.unread[uid] = 0;
    changed = true;
  }
  if (allowReceipts) {
    const msgs = state.messages[chatId] || [];
    msgs.forEach((m) => {
      if (m.senderId !== uid && !(m.seenBy || []).includes(uid)) {
        m.seenBy = [...(m.seenBy || []), uid];
        changed = true;
      }
    });
    if (msgs.length && msgs[msgs.length - 1].senderId !== uid && !chat.lastMessageRead) {
      chat.lastMessageRead = true;
      changed = true;
    }
  }
  if (changed) persistState();
}

export function localSetTyping(chatId, uid, isTyping) {
  const chat = state.chats[chatId];
  if (!chat) return;
  const user = state.users[uid];
  const allowTyping = user?.privacy?.activityStatus !== false && user?.privacy?.showTyping !== false;
  const effective = allowTyping ? Boolean(isTyping) : false;
  chat.typing = chat.typing || {};
  if (Boolean(chat.typing[uid]) === effective) return;
  chat.typing[uid] = effective;
  persistState();
}

export function localSendMessage(chatId, msgData, preview) {
  const chat = state.chats[chatId];
  if (!chat) return;
  const msg = {
    ...msgData,
    id: uidGen('m'),
    createdAt: Date.now()
  };
  state.messages[chatId] = [...(state.messages[chatId] || []), msg];
  chat.lastMessage = preview;
  chat.lastMessageViewOnce = Boolean(msg.viewOnce);
  chat.lastMessageSender = msg.senderId;
  chat.lastMessageRead = false;
  chat.lastMessageAt = msg.createdAt;
  chat.typing = { ...(chat.typing || {}), [msg.senderId]: false };
  chat.unread = chat.unread || {};
  (chat.members || []).forEach((mid) => {
    if (mid !== msg.senderId) chat.unread[mid] = (chat.unread[mid] || 0) + 1;
  });
  persistState();

  // Trigger a gentle simulated reply for demo contacts so typing + chime + ticks feel alive
  if (chat.isDemo && !chat.isGroup) {
    const peerId = (chat.members || []).find((m) => m.startsWith('demo_'));
    if (peerId && DEMO_CONTACTS[peerId] && msg.senderId !== peerId) {
      scheduleDemoReply(chatId, peerId, msg.senderId);
    }
  }
}

function scheduleDemoReply(chatId, peerId, userUid) {
  clearTimeout(replyTimers.get(chatId));
  const t1 = setTimeout(() => {
    const chat = state.chats[chatId];
    if (!chat) return;
    chat.typing = { ...(chat.typing || {}), [peerId]: true };
    // Mark user's message as seen
    const msgs = state.messages[chatId] || [];
    msgs.forEach((m) => {
      if (m.senderId === userUid && !(m.seenBy || []).includes(peerId)) {
        m.seenBy = [...(m.seenBy || []), peerId];
      }
    });
    chat.lastMessageRead = true;
    persistState();

    const t2 = setTimeout(() => {
      const c2 = state.chats[chatId];
      if (!c2) return;
      const pool = DEMO_REPLIES[peerId] || ['وصلتني رسالتك! 👍'];
      const text = pool[Math.floor(Math.random() * pool.length)];
      const peer = DEMO_CONTACTS[peerId];
      const replyMsg = {
        id: uidGen('m'),
        senderId: peerId,
        senderName: peer.name,
        type: 'text',
        text,
        viewOnce: false,
        opened: false,
        seenBy: [peerId],
        reactions: {},
        createdAt: Date.now()
      };
      state.messages[chatId] = [...(state.messages[chatId] || []), replyMsg];
      c2.typing = { ...(c2.typing || {}), [peerId]: false };
      c2.lastMessage = text;
      c2.lastMessageViewOnce = false;
      c2.lastMessageSender = peerId;
      c2.lastMessageRead = false;
      c2.lastMessageAt = replyMsg.createdAt;
      c2.unread = { ...(c2.unread || {}), [userUid]: (c2.unread?.[userUid] || 0) + 1 };
      persistState();
    }, 1150);
    replyTimers.set(chatId, t2);
  }, 450);
  replyTimers.set(chatId, t1);
}

export function localToggleReaction(chatId, msgId, uid, emoji) {
  const msgs = state.messages[chatId] || [];
  const target = msgs.find((m) => m.id === msgId);
  if (!target) return;
  target.reactions = target.reactions || {};
  target.reactions[uid] = target.reactions[uid] === emoji ? '' : emoji;
  persistState();
}

export function localDeleteMessage(chatId, msgId) {
  const msgs = state.messages[chatId] || [];
  state.messages[chatId] = msgs.filter((m) => m.id !== msgId);
  const chat = state.chats[chatId];
  if (chat) {
    const remaining = state.messages[chatId];
    if (remaining.length) {
      const last = remaining[remaining.length - 1];
      chat.lastMessage = last.viewOnce
        ? (last.opened ? '⊘ تم فتح رسالة لمرة واحدة' : '① رسالة لمرة واحدة')
        : last.type === 'image' ? '📷 صورة' : last.type === 'voice' ? `🎤 رسالة صوتية (${last.duration || '0:05'})` : last.text;
      chat.lastMessageAt = last.createdAt;
      chat.lastMessageSender = last.senderId;
      chat.lastMessageViewOnce = Boolean(last.viewOnce);
    } else {
      chat.lastMessage = '';
      chat.lastMessageViewOnce = false;
    }
  }
  persistState();
}

export function localCloseViewOnce(chatId, msgId, uid) {
  const msgs = state.messages[chatId] || [];
  const target = msgs.find((m) => m.id === msgId);
  if (target) {
    target.opened = true;
    target.openedBy = [...new Set([...(target.openedBy || []), uid])];
    target.text = '';
    target.mediaUrl = '';
    target.storagePath = '';
  }
  const chat = state.chats[chatId];
  if (chat && msgs.length && msgs[msgs.length - 1].id === msgId) {
    chat.lastMessage = target?.type === 'image'
      ? '⊘ تم فتح الصورة'
      : target?.type === 'voice' ? '⊘ تم سماع الريكورد' : '⊘ تم فتح رسالة لمرة واحدة';
    chat.lastMessageViewOnce = true;
  }
  persistState();
}

export function localFindPeer(rawInput = '') {
  const raw = String(rawInput || '').trim();
  if (!raw) return null;
  const lower = raw.toLowerCase();
  const isUserHandle = raw.startsWith('@');
  const normUser = normalizeUsername(raw);
  const normPhone = normalizePhone(raw);
  const looksLikePhone = !lower.includes('@') && /^\+?[\d\s\-()]{7,}$/.test(raw);

  // Match username first if prefixed with @ or exact handle
  if (isUserHandle || (!lower.includes('@') && !looksLikePhone)) {
    const byUser = Object.values(state.users).find((u) => normalizeUsername(u.username || '') === normUser);
    if (byUser) return byUser;
  }

  // Match phone number (respect findByPhone privacy setting!)
  if (looksLikePhone && normPhone) {
    const byPhone = Object.values(state.users).find((u) => normalizePhone(u.phone || '') === normPhone);
    if (byPhone) {
      if (byPhone.privacy?.findByPhone === false) {
        throw new Error('المستخدم ده مانع البحث عن حسابه برقم الهاتف — جرّب اسم المستخدم (@username)');
      }
      return byPhone;
    }
  }

  // Match email
  if (lower.includes('@')) {
    return Object.values(state.users).find((u) => (u.email || '').toLowerCase() === lower) || null;
  }

  return null;
}

export function localCreateChat(currentProfile, identifierRaw) {
  const raw = String(identifierRaw || '').trim();
  let peer = localFindPeer(raw);
  if (!peer) {
    const lower = raw.toLowerCase();
    const looksLikePhone = !lower.includes('@') && /^\+?[\d\s\-()]{7,}$/.test(raw);
    const normPhone = looksLikePhone ? normalizePhone(raw) : '';
    const normUser = (!lower.includes('@') && !looksLikePhone) ? normalizeUsername(raw) : '';
    const seed = normPhone ? `p_${normPhone.replace(/\+/g, '')}` : normUser ? `u_${normUser}` : lower.replace(/[^a-z0-9]/g, '_');
    const peerUid = `local_${seed.slice(0, 28)}`;
    peer = {
      uid: peerUid,
      name: normUser ? `@${normUser}` : normPhone ? normPhone : (lower.split('@')[0] || 'مستخدم'),
      username: normUser || `user_${seed.slice(-4)}`,
      phone: normPhone,
      email: lower.includes('@') ? lower : '',
      photoUrl: '',
      bio: 'مستخدم محلي',
      color: pickColor(peerUid),
      online: true,
      lastSeen: Date.now(),
      privacy: { ...DEFAULT_PRIVACY }
    };
    state.users[peerUid] = peer;
  }
  const chatId = [currentProfile.uid, peer.uid].sort().join('_');
  if (!state.chats[chatId]) {
    state.chats[chatId] = {
      id: chatId,
      isGroup: false,
      isDemo: Boolean(peer.uid.startsWith('demo_')),
      members: [currentProfile.uid, peer.uid],
      memberProfiles: {
        [currentProfile.uid]: {
          name: currentProfile.name,
          username: currentProfile.username || '',
          phone: currentProfile.phone || '',
          email: currentProfile.email || '',
          photoUrl: currentProfile.photoUrl || '',
          color: currentProfile.color
        },
        [peer.uid]: {
          name: peer.name,
          username: peer.username || '',
          phone: peer.phone || '',
          email: peer.email || '',
          photoUrl: peer.photoUrl || '',
          color: peer.color || pickColor(peer.uid)
        }
      },
      unread: { [currentProfile.uid]: 0, [peer.uid]: 0 },
      typing: {},
      createdBy: currentProfile.uid,
      lastMessage: '',
      lastMessageAt: Date.now()
    };
    state.messages[chatId] = [];
  }
  persistState();
  return chatId;
}

export function localCreateGroup(currentProfile, { name, emails, color }) {
  const members = [currentProfile.uid];
  const memberProfiles = {
    [currentProfile.uid]: {
      name: currentProfile.name,
      username: currentProfile.username || '',
      phone: currentProfile.phone || '',
      email: currentProfile.email || '',
      photoUrl: currentProfile.photoUrl || '',
      color: currentProfile.color
    }
  };
  const unread = { [currentProfile.uid]: 0 };

  emails.forEach((rawItem) => {
    const clean = String(rawItem || '').trim();
    if (!clean) return;
    let peer = null;
    try { peer = localFindPeer(clean); } catch { return; }
    if (!peer) {
      const lower = clean.toLowerCase();
      const looksLikePhone = !lower.includes('@') && /^\+?[\d\s\-()]{7,}$/.test(clean);
      const normPhone = looksLikePhone ? normalizePhone(clean) : '';
      const normUser = (!lower.includes('@') && !looksLikePhone) ? normalizeUsername(clean) : '';
      const seed = normPhone ? `p_${normPhone.replace(/\+/g, '')}` : normUser ? `u_${normUser}` : lower.replace(/[^a-z0-9]/g, '_');
      const peerUid = `local_${seed.slice(0, 28)}`;
      peer = {
        uid: peerUid,
        name: normUser ? `@${normUser}` : normPhone ? normPhone : lower.split('@')[0],
        username: normUser,
        phone: normPhone,
        email: lower.includes('@') ? lower : '',
        photoUrl: '',
        color: pickColor(peerUid),
        online: false,
        lastSeen: Date.now(),
        privacy: { ...DEFAULT_PRIVACY }
      };
      state.users[peerUid] = peer;
    }
    if (peer.uid === currentProfile.uid) return;
    if (!members.includes(peer.uid)) {
      members.push(peer.uid);
      memberProfiles[peer.uid] = {
        name: peer.name,
        username: peer.username || '',
        phone: peer.phone || '',
        email: peer.email || '',
        photoUrl: peer.photoUrl || '',
        color: peer.color || pickColor(peer.uid)
      };
      unread[peer.uid] = 0;
    }
  });

  const id = uidGen('grp');
  state.chats[id] = {
    id,
    isGroup: true,
    name,
    color,
    members,
    memberProfiles,
    unread,
    typing: {},
    createdBy: currentProfile.uid,
    lastMessage: 'تم إنشاء المجموعة',
    lastMessageAt: Date.now()
  };
  state.messages[id] = [];
  persistState();
  return id;
}

export function localPublishStatus(currentProfile, { text, color }) {
  const now = Date.now();
  state.statuses.unshift({
    id: uidGen('st'),
    authorId: currentProfile.uid,
    authorName: currentProfile.name,
    color,
    text,
    seenBy: [currentProfile.uid],
    createdAt: now,
    expiresAt: now + 24 * 60 * 60 * 1000
  });
  persistState();
}

export function localMarkStatusSeen(statusId, uid) {
  const st = state.statuses.find((s) => s.id === statusId);
  if (st && !(st.seenBy || []).includes(uid)) {
    st.seenBy = [...(st.seenBy || []), uid];
    persistState();
  }
}

export function localDeleteStatus(statusId, uid) {
  state.statuses = state.statuses.filter((s) => !(s.id === statusId && s.authorId === uid));
  persistState();
}

export function localAddCall(record) {
  state.calls.unshift({ ...record, id: uidGen('call'), createdAt: Date.now() });
  persistState();
}
