import {
  getActiveFirebaseConfig,
  isFirebaseConfigured,
  isConfigFromFile,
  getSavedLocalFirebaseConfig,
  parseFirebaseConfigText,
  saveLocalFirebaseConfig,
  clearLocalFirebaseConfig
} from './firebase-config.js';
import {
  subscribeLocal,
  getLocalSession,
  localLoginOrRegister,
  localSignOut,
  localUpdateProfile,
  localGetChats,
  localGetMessages,
  localGetStatuses,
  localGetCalls,
  localGetPeer,
  localMarkChatRead,
  localSetTyping,
  localSendMessage,
  localToggleReaction,
  localDeleteMessage,
  localCloseViewOnce,
  localCreateChat,
  localCreateGroup,
  localPublishStatus,
  localMarkStatusSeen,
  localDeleteStatus,
  localAddCall
} from './local-backend.js';

const AVATAR_COLORS = ['#0f5c45', '#1d4ed8', '#b45309', '#be185d', '#0f766e', '#4338ca', '#475569'];
const STATUS_COLORS = ['#0f5c45', '#1e3a8a', '#7c2d12', '#831843', '#115e59', '#3730a3'];
const EMOJIS = [
  '😀','😂','😍','🥰','😊','🙏','❤️',
  '👍','👏','🔥','✨','🎉','🤲','🌹',
  '😎','🤔','😅','😢','🤝','👌','💯',
  '☕','🌙','⭐','🕌','📿','✅','🚀'
];

// DOM helpers
const $ = (id) => document.getElementById(id);
const escapeHtml = (str = '') => String(str)
  .replace(/&/g, '&amp;')
  .replace(/</g, '&lt;')
  .replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;')
  .replace(/'/g, '&#39;');
const initials = (name = '؟') => {
  const cleaned = String(name || '؟').replace(/[^\p{L}\p{N}\s]/gu, ' ').trim();
  const parts = cleaned.split(/\s+/).filter(Boolean);
  if (!parts.length) return '؟';
  return parts.length >= 2 ? (parts[0][0] + parts[1][0]).toUpperCase() : parts[0].slice(0, 2).toUpperCase();
};
const toMillis = (ts) => {
  if (!ts) return 0;
  if (typeof ts === 'number') return ts;
  if (typeof ts.toMillis === 'function') return ts.toMillis();
  if (ts.seconds) return ts.seconds * 1000;
  return 0;
};
const fmtTime = (ts) => {
  const ms = toMillis(ts);
  if (!ms) return '';
  try { return new Date(ms).toLocaleTimeString('ar-EG', { hour: '2-digit', minute: '2-digit' }); }
  catch { return ''; }
};
const fmtDateLabel = (ts) => {
  const ms = toMillis(ts) || Date.now();
  const d = new Date(ms);
  const today = new Date();
  const yest = new Date(Date.now() - 86400000);
  if (d.toDateString() === today.toDateString()) return 'اليوم';
  if (d.toDateString() === yest.toDateString()) return 'أمس';
  return d.toLocaleDateString('ar-EG', { day: 'numeric', month: 'long' });
};
const pickColor = (seed = '') => {
  let h = 0;
  for (let i = 0; i < seed.length; i++) h = (h * 31 + seed.charCodeAt(i)) >>> 0;
  return AVATAR_COLORS[h % AVATAR_COLORS.length];
};

function showToast(text, duration = 2600) {
  const t = $('toast');
  t.textContent = text;
  t.classList.remove('hidden');
  clearTimeout(showToast._timer);
  showToast._timer = setTimeout(() => t.classList.add('hidden'), duration);
}

// Theme
function applyTheme(theme) {
  document.documentElement.setAttribute('data-theme', theme);
  localStorage.setItem('chat_theme', theme);
  const lbl = $('themeLabel');
  if (lbl) lbl.textContent = theme === 'light' ? 'فاتح' : 'داكن';
}
applyTheme(localStorage.getItem('chat_theme') || 'dark');

function toggleTheme() {
  const cur = document.documentElement.getAttribute('data-theme') || 'dark';
  applyTheme(cur === 'dark' ? 'light' : 'dark');
}

// Sound chime
let audioCtx = null;
let soundEnabled = localStorage.getItem('chat_sound') !== '0';
function playChime(kind = 'send') {
  if (!soundEnabled) return;
  try {
    audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(kind === 'send' ? 560 : 720, audioCtx.currentTime);
    osc.frequency.exponentialRampToValueAtTime(kind === 'send' ? 760 : 540, audioCtx.currentTime + 0.08);
    gain.gain.setValueAtTime(0.05, audioCtx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, audioCtx.currentTime + 0.14);
    osc.connect(gain);
    gain.connect(audioCtx.destination);
    osc.start();
    osc.stop(audioCtx.currentTime + 0.15);
  } catch {}
}

// Compress image to data URL for local mode so localStorage stays compact
function fileToCompressedDataUrl(file, maxDim = 960, quality = 0.72) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('تعذر قراءة الصورة'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => resolve(String(reader.result));
      img.onload = () => {
        const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
        const w = Math.max(1, Math.round(img.width * scale));
        const h = Math.max(1, Math.round(img.height * scale));
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        ctx.drawImage(img, 0, 0, w, h);
        resolve(canvas.toDataURL('image/jpeg', quality));
      };
      img.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  });
}

function blobToDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('تعذر قراءة التسجيل'));
    reader.onload = () => resolve(String(reader.result));
    reader.readAsDataURL(blob);
  });
}

// Backend mode (Firebase when configured, instant local mode otherwise)
const configured = isFirebaseConfigured();
let fb = null; // Loaded dynamically only when configured
let auth = null;
let db = null;
let storage = null;

// Runtime state
let authMode = 'login';
let currentUser = null;
let currentProfile = null;
let activeTab = 'chats';
let activeFilter = 'all';
let chats = [];
let activeChatId = null;
let activeMessages = [];
let statuses = [];
let calls = [];
let replyToMsg = null;
let searchQuery = '';
let inChatQuery = '';
let viewOnceMode = false;
let activeVoMsg = null;
let activeStatusId = null;
let selectedGroupColor = AVATAR_COLORS[0];
let selectedStatusColor = STATUS_COLORS[0];
let unsubChats = null;
let unsubMessages = null;
let unsubStatuses = null;
let unsubCalls = null;
let unsubPeer = null;
let unsubLocal = null;
let peerProfile = null;
let typingTimeout = null;
let mediaRecorder = null;
let recordChunks = [];
let recordStart = 0;
let recordInterval = null;
let isRecording = false;
let callTimer = null;
let isCallMuted = false;
let statusTimer = null;
let lastKnownMsgCount = 0;
let playingAudioId = null;

function cleanupListeners() {
  [unsubChats, unsubMessages, unsubStatuses, unsubCalls, unsubPeer, unsubLocal].forEach((fn) => {
    if (typeof fn === 'function') fn();
  });
  unsubChats = unsubMessages = unsubStatuses = unsubCalls = unsubPeer = unsubLocal = null;
}

function updateBackendModeUI() {
  const local = !configured;
  $('modeBadge').classList.toggle('hidden', !local);
  $('quickDemoBtn').classList.toggle('hidden', !local);
  $('sidebarModeChip').classList.toggle('hidden', !local);
  $('backendModeStatus').textContent = local ? 'محلي' : 'متصل ✓';
  $('backendModeStatus').style.color = local ? 'var(--amber)' : 'var(--primary)';
  $('backendModeSub').textContent = local
    ? 'وضع تجريبي محلي — اضغط للربط بـ Firebase'
    : `متصل بمشروع ${getActiveFirebaseConfig().projectId}`;
  $('newChatEmailLabel').textContent = local
    ? 'البريد الإلكتروني للصديق (أي بريد يعمل في الوضع المحلي)'
    : 'البريد الإلكتروني للصديق (لازم يكون مسجّل في التطبيق)';
}
updateBackendModeUI();

function authErrorAr(err) {
  const code = err?.code || '';
  if (code.includes('invalid-credential') || code.includes('wrong-password') || code.includes('user-not-found')) {
    return 'البريد الإلكتروني أو كلمة المرور غير صحيحة.';
  }
  if (code.includes('email-already-in-use')) return 'البريد الإلكتروني مسجّل بالفعل — جرّب تسجيل الدخول.';
  if (code.includes('weak-password')) return 'كلمة المرور ضعيفة — اكتب 6 أحرف على الأقل.';
  if (code.includes('invalid-email')) return 'صيغة البريد الإلكتروني غير صحيحة.';
  if (code.includes('popup-closed-by-user')) return 'تم إغلاق نافذة تسجيل الدخول قبل الإكمال.';
  if (code.includes('unauthorized-domain')) return 'أضف دومين الموقع في Firebase Auth → Authorized domains.';
  if (code.includes('network-request-failed')) return 'تأكد من اتصالك بالإنترنت وحاول تاني.';
  return err?.message || 'حدث خطأ غير متوقع.';
}

async function initFirebaseSdk() {
  const [appMod, authMod, fsMod, stMod] = await Promise.all([
    import('https://www.gstatic.com/firebasejs/11.1.0/firebase-app.js'),
    import('https://www.gstatic.com/firebasejs/11.1.0/firebase-auth.js'),
    import('https://www.gstatic.com/firebasejs/11.1.0/firebase-firestore.js'),
    import('https://www.gstatic.com/firebasejs/11.1.0/firebase-storage.js')
  ]);
  fb = { ...appMod, ...authMod, ...fsMod, ...stMod };
  const app = fb.initializeApp(getActiveFirebaseConfig());
  auth = fb.getAuth(app);
  db = fb.getFirestore(app);
  storage = fb.getStorage(app);

  fb.onAuthStateChanged(auth, async (user) => {
    cleanupListeners();
    currentUser = user;
    if (!user) {
      currentProfile = null;
      activeChatId = null;
      $('appShell').classList.add('hidden');
      $('authScreen').classList.remove('hidden');
      return;
    }

    currentProfile = await ensureUserDoc(user);
    enterAppShell();
    subscribeFirebase();
  });
}

function enterAppShell() {
  $('authScreen').classList.add('hidden');
  $('appShell').classList.remove('hidden');
  renderProfileUI();
}

function enterLocalUser(profile) {
  cleanupListeners();
  currentUser = { uid: profile.uid, email: profile.email, displayName: profile.name };
  currentProfile = profile;
  enterAppShell();
  subscribeLocalState();
}

function subscribeLocalState() {
  unsubLocal = subscribeLocal(() => {
    if (!currentUser) return;
    chats = localGetChats(currentUser.uid);
    statuses = localGetStatuses();
    calls = localGetCalls(currentUser.uid);
    renderChatList();
    renderStatuses();
    renderCalls();
    updateNavBadges();

    if (activeChatId) {
      const still = chats.find((c) => c.id === activeChatId);
      if (still) {
        const disp = chatDisplay(still);
        peerProfile = disp.peerId ? localGetPeer(disp.peerId) : null;
        updateActiveHeader(still);
      }
      const nextMsgs = localGetMessages(activeChatId);
      const prevLen = lastKnownMsgCount;
      activeMessages = nextMsgs;
      if (prevLen > 0 && nextMsgs.length > prevLen) {
        const newest = nextMsgs[nextMsgs.length - 1];
        if (newest && newest.senderId !== currentUser.uid) {
          playChime('recv');
          localMarkChatRead(activeChatId, currentUser.uid);
        }
      }
      const changedLen = nextMsgs.length !== prevLen;
      lastKnownMsgCount = nextMsgs.length;
      renderMessages();
      if (changedLen) {
        const listEl = $('messagesList');
        requestAnimationFrame(() => { listEl.scrollTop = listEl.scrollHeight; });
      }
    }
  });
}

// Bootstrap chosen mode
if (configured) {
  initFirebaseSdk().catch((err) => {
    showToast('تعذر تحميل Firebase — تحقق من الإعدادات أو الاتصال', 4000);
    $('authError').textContent = 'تعذر الاتصال بـ Firebase: ' + (err?.message || '');
    $('authError').classList.remove('hidden');
  });
} else {
  const saved = getLocalSession();
  if (saved) enterLocalUser(saved);
}

// Auth UI events
$('authTabLogin').addEventListener('click', () => {
  authMode = 'login';
  $('authTabLogin').classList.add('active');
  $('authTabRegister').classList.remove('active');
  $('registerNameField').classList.add('hidden');
  $('authSubmitBtn').textContent = 'دخول';
  $('authError').classList.add('hidden');
});
$('authTabRegister').addEventListener('click', () => {
  authMode = 'register';
  $('authTabRegister').classList.add('active');
  $('authTabLogin').classList.remove('active');
  $('registerNameField').classList.remove('hidden');
  $('authSubmitBtn').textContent = 'إنشاء حساب';
  $('authError').classList.add('hidden');
});

$('authForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const email = $('authEmail').value.trim().toLowerCase();
  const password = $('authPassword').value;
  const name = $('authName').value.trim();
  const btn = $('authSubmitBtn');
  $('authError').classList.add('hidden');

  if (!configured) {
    if (authMode === 'register' && !name) {
      $('authError').textContent = 'اكتب اسمك الكامل.';
      $('authError').classList.remove('hidden');
      return;
    }
    const profile = localLoginOrRegister({ mode: authMode, email, name });
    enterLocalUser(profile);
    showToast('تم الدخول في وضع التجربة الفورية ⚡');
    return;
  }

  btn.disabled = true;
  try {
    if (authMode === 'register') {
      if (!name) throw new Error('اكتب اسمك الكامل.');
      const cred = await fb.createUserWithEmailAndPassword(auth, email, password);
      await fb.updateProfile(cred.user, { displayName: name });
      await ensureUserDoc(cred.user, name);
    } else {
      await fb.signInWithEmailAndPassword(auth, email, password);
    }
  } catch (err) {
    $('authError').textContent = authErrorAr(err);
    $('authError').classList.remove('hidden');
  } finally {
    btn.disabled = false;
  }
});

$('googleSignInBtn').addEventListener('click', async () => {
  if (!configured) {
    const profile = localLoginOrRegister({ mode: 'login', isGoogle: true });
    enterLocalUser(profile);
    showToast('تم الدخول بحساب Google تجريبي ⚡');
    return;
  }
  try {
    const provider = new fb.GoogleAuthProvider();
    await fb.signInWithPopup(auth, provider);
  } catch (err) {
    $('authError').textContent = authErrorAr(err);
    $('authError').classList.remove('hidden');
  }
});

$('quickDemoBtn').addEventListener('click', () => {
  const profile = localLoginOrRegister({
    mode: 'login',
    email: 'demo@chat.local',
    name: 'مستخدم شات'
  });
  enterLocalUser(profile);
  showToast('أهلاً بيك في شات — كل المميزات شغالة للتجربة! ✨');
});

async function ensureUserDoc(user, fallbackName) {
  const ref = fb.doc(db, 'users', user.uid);
  const snap = await fb.getDoc(ref);
  const name = fallbackName || user.displayName || (user.email || '').split('@')[0] || 'مستخدم';
  if (!snap.exists()) {
    const profile = {
      uid: user.uid,
      name,
      email: (user.email || '').toLowerCase(),
      bio: 'مرحباً! أنا أستخدم تطبيق شات.',
      color: pickColor(user.uid),
      online: true,
      lastSeen: fb.serverTimestamp()
    };
    await fb.setDoc(ref, profile);
    return profile;
  }
  await fb.updateDoc(ref, { online: true, lastSeen: fb.serverTimestamp() });
  return { ...snap.data(), uid: user.uid };
}

function setPresence(online) {
  if (!configured || !db || !currentUser || !fb) return;
  fb.updateDoc(fb.doc(db, 'users', currentUser.uid), {
    online,
    lastSeen: fb.serverTimestamp()
  }).catch(() => {});
}

window.addEventListener('beforeunload', () => setPresence(false));
document.addEventListener('visibilitychange', () => {
  if (configured && currentUser) setPresence(!document.hidden);
});

function renderProfileUI() {
  if (!currentProfile) return;
  const ini = initials(currentProfile.name);
  ['railProfileAvatar', 'myStatusAvatar', 'settingsAvatar'].forEach((id) => {
    const el = $(id);
    if (el) {
      el.textContent = ini;
      el.style.background = currentProfile.color || '#00a884';
    }
  });
  $('sidebarUserEmail').textContent = currentProfile.name;
  $('settingsEmail').textContent = currentProfile.email;
  $('profileNameInput').value = currentProfile.name || '';
  $('profileBioInput').value = currentProfile.bio || '';
  $('toggleSound').checked = soundEnabled;
}

// Firebase Subscriptions
function subscribeFirebase() {
  const cq = fb.query(fb.collection(db, 'chats'), fb.where('members', 'array-contains', currentUser.uid));
  unsubChats = fb.onSnapshot(cq, (snap) => {
    chats = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    chats.sort((a, b) => toMillis(b.lastMessageAt) - toMillis(a.lastMessageAt));
    renderChatList();
    updateNavBadges();
    if (activeChatId) {
      const still = chats.find((c) => c.id === activeChatId);
      if (still) updateActiveHeader(still);
    }
  });

  unsubStatuses = fb.onSnapshot(fb.collection(db, 'statuses'), (snap) => {
    const now = Date.now();
    statuses = snap.docs
      .map((d) => ({ id: d.id, ...d.data() }))
      .filter((s) => (s.expiresAt || 0) > now)
      .sort((a, b) => toMillis(b.createdAt) - toMillis(a.createdAt));
    renderStatuses();
    updateNavBadges();
  });

  const clq = fb.query(fb.collection(db, 'calls'), fb.where('members', 'array-contains', currentUser.uid));
  unsubCalls = fb.onSnapshot(clq, (snap) => {
    calls = snap.docs
      .map((d) => ({ id: d.id, ...d.data() }))
      .sort((a, b) => toMillis(b.createdAt) - toMillis(a.createdAt));
    renderCalls();
  });
}

function chatDisplay(chat) {
  if (chat.isGroup) {
    return {
      name: chat.name || 'مجموعة',
      color: chat.color || '#1d4ed8',
      subtitle: `${(chat.members || []).length} أعضاء`,
      peerId: null
    };
  }
  const peerId = (chat.members || []).find((m) => m !== currentUser.uid) || currentUser.uid;
  const info = chat.memberProfiles?.[peerId] || {};
  return {
    name: info.name || info.email || 'مستخدم',
    color: info.color || pickColor(peerId),
    subtitle: info.email || '',
    peerId
  };
}

function voPreviewLabel(m) {
  if (m.opened) {
    if (m.type === 'image') return '⊘ تم فتح الصورة';
    if (m.type === 'voice') return '⊘ تم سماع الريكورد';
    return '⊘ تم فتح الرسالة';
  }
  if (m.type === 'image') return '① صورة لمرة واحدة';
  if (m.type === 'voice') return '① ريكورد لمرة واحدة';
  return '① رسالة لمرة واحدة';
}

function updateNavBadges() {
  if (!currentUser) return;
  const totalUnread = chats.reduce((acc, c) => acc + ((c.unread && c.unread[currentUser.uid]) || 0), 0);
  const badge = $('railUnreadBadge');
  if (totalUnread > 0) {
    badge.textContent = totalUnread > 99 ? '99+' : totalUnread;
    badge.classList.remove('hidden');
  } else badge.classList.add('hidden');

  const hasUnseenStatus = statuses.some((s) => s.authorId !== currentUser.uid && !(s.seenBy || []).includes(currentUser.uid));
  $('railStatusDot').classList.toggle('hidden', !hasUnseenStatus);
}

function tickSvg(isRead) {
  return `<svg class="tick-svg ${isRead ? 'read' : ''}" viewBox="0 0 18 14" fill="none" stroke="currentColor" stroke-width="1.7"><path d="M1.5 7.5l3.5 3.5L12.5 3"/><path d="M6.5 7.5L10 11l6.5-8"/></svg>`;
}

function renderChatList() {
  if (!currentUser) return;
  const q = searchQuery.trim().toLowerCase();
  let items = [...chats];
  if (activeFilter === 'unread') items = items.filter((c) => ((c.unread && c.unread[currentUser.uid]) || 0) > 0);
  if (activeFilter === 'groups') items = items.filter((c) => c.isGroup);
  if (q) {
    items = items.filter((c) => {
      const disp = chatDisplay(c);
      return disp.name.toLowerCase().includes(q) || (!c.lastMessageViewOnce && (c.lastMessage || '').toLowerCase().includes(q));
    });
  }

  const list = $('chatList');
  if (!items.length) {
    list.innerHTML = `<div class="empty-hint">مفيش محادثات حالياً.<br/>اضغط على <strong>+</strong> فوق لبدء محادثة جديدة.</div>`;
    return;
  }

  list.innerHTML = items.map((c) => {
    const disp = chatDisplay(c);
    const unread = (c.unread && c.unread[currentUser.uid]) || 0;
    const isMeLast = c.lastMessageSender === currentUser.uid;
    const isTyping = Object.entries(c.typing || {}).some(([uid, val]) => uid !== currentUser.uid && val);
    const preview = isTyping ? 'يكتب الآن...' : (c.lastMessage || 'ابدأ المحادثة الآن');
    return `
      <button class="chat-item ${c.id === activeChatId ? 'active' : ''}" data-chat-id="${escapeHtml(c.id)}">
        <div class="avatar avatar-md" style="background:${disp.color}">${escapeHtml(initials(disp.name))}</div>
        <div class="chat-meta">
          <div class="chat-top">
            <span class="chat-name">${escapeHtml(disp.name)}</span>
            <span class="chat-time ${unread ? 'unread' : ''}">${fmtTime(c.lastMessageAt)}</span>
          </div>
          <div class="chat-bottom">
            <span class="chat-preview" style="${isTyping ? 'color:var(--primary);font-weight:700;' : ''}">
              ${isMeLast && !isTyping ? tickSvg(c.lastMessageRead) : ''}
              <span class="chat-preview-text">${escapeHtml(preview)}</span>
            </span>
            ${unread ? `<span class="badge">${unread}</span>` : ''}
          </div>
        </div>
      </button>
    `;
  }).join('');

  list.querySelectorAll('.chat-item').forEach((btn) => {
    btn.addEventListener('click', () => openChat(btn.dataset.chatId));
  });
}

function openChat(chatId) {
  const chat = chats.find((c) => c.id === chatId);
  if (!chat) return;
  activeChatId = chatId;
  replyToMsg = null;
  inChatQuery = '';
  lastKnownMsgCount = 0;
  playingAudioId = null;
  $('inChatSearchBar').classList.add('hidden');
  $('inChatSearchInput').value = '';
  $('emptyState').classList.add('hidden');
  $('activeChatView').classList.remove('hidden');
  $('appShell').classList.add('mobile-chat-open');

  if (unsubMessages) { unsubMessages(); unsubMessages = null; }
  if (unsubPeer) { unsubPeer(); unsubPeer = null; }
  peerProfile = null;

  if (!configured) {
    const disp = chatDisplay(chat);
    peerProfile = disp.peerId ? localGetPeer(disp.peerId) : null;
    localMarkChatRead(chatId, currentUser.uid);
    activeMessages = localGetMessages(chatId);
    lastKnownMsgCount = activeMessages.length;
    updateActiveHeader(chat);
    renderReplyBar();
    renderChatList();
    renderMessages();
    const listEl = $('messagesList');
    requestAnimationFrame(() => { listEl.scrollTop = listEl.scrollHeight; });
    return;
  }

  // Firebase mode
  fb.updateDoc(fb.doc(db, 'chats', chatId), { [`unread.${currentUser.uid}`]: 0 }).catch(() => {});

  const disp = chatDisplay(chat);
  if (disp.peerId) {
    unsubPeer = fb.onSnapshot(fb.doc(db, 'users', disp.peerId), (snap) => {
      peerProfile = snap.exists() ? snap.data() : null;
      const latestChat = chats.find((c) => c.id === activeChatId) || chat;
      updateActiveHeader(latestChat);
    });
  }
  updateActiveHeader(chat);
  renderReplyBar();
  renderChatList();

  const mq = fb.query(fb.collection(db, 'chats', chatId, 'messages'), fb.orderBy('createdAt', 'asc'));
  unsubMessages = fb.onSnapshot(mq, (snap) => {
    activeMessages = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    if (lastKnownMsgCount > 0 && activeMessages.length > lastKnownMsgCount) {
      const newest = activeMessages[activeMessages.length - 1];
      if (newest && newest.senderId !== currentUser.uid) playChime('recv');
    }
    lastKnownMsgCount = activeMessages.length;

    snap.docs.forEach((d) => {
      const m = d.data();
      if (m.senderId !== currentUser.uid && !(m.seenBy || []).includes(currentUser.uid)) {
        fb.updateDoc(d.ref, { seenBy: fb.arrayUnion(currentUser.uid) }).catch(() => {});
      }
    });
    if (activeMessages.length) {
      const last = activeMessages[activeMessages.length - 1];
      if (last.senderId !== currentUser.uid) {
        fb.updateDoc(fb.doc(db, 'chats', chatId), { lastMessageRead: true, [`unread.${currentUser.uid}`]: 0 }).catch(() => {});
      }
    }

    renderMessages();
    const listEl = $('messagesList');
    requestAnimationFrame(() => { listEl.scrollTop = listEl.scrollHeight; });
  });
}

function updateActiveHeader(chat) {
  const disp = chatDisplay(chat);
  const av = $('activeAvatar');
  av.style.background = disp.color;
  av.innerHTML = `${escapeHtml(initials(disp.name))}${peerProfile?.online ? '<span class="online-dot"></span>' : ''}`;
  $('activeName').textContent = disp.name;

  const typingUsers = Object.entries(chat.typing || {}).filter(([uid, val]) => uid !== currentUser.uid && val);
  $('typingStrip').classList.toggle('hidden', typingUsers.length === 0);
  if (typingUsers.length) {
    const tName = chat.memberProfiles?.[typingUsers[0][0]]?.name || disp.name;
    $('typingLabel').textContent = `${tName} يكتب الآن...`;
    $('activeStatus').textContent = 'يكتب الآن...';
  } else if (chat.isGroup) {
    $('activeStatus').textContent = disp.subtitle;
  } else if (peerProfile?.online) {
    $('activeStatus').textContent = 'متصل الآن';
  } else if (peerProfile?.lastSeen) {
    $('activeStatus').textContent = `آخر ظهور ${fmtDateLabel(peerProfile.lastSeen)} ${fmtTime(peerProfile.lastSeen)}`;
  } else {
    $('activeStatus').textContent = disp.subtitle;
  }
}

function renderReplyBar() {
  const bar = $('replyBar');
  if (!replyToMsg) { bar.classList.add('hidden'); return; }
  bar.classList.remove('hidden');
  $('replyAuthor').textContent = replyToMsg.senderId === currentUser.uid ? 'أنت' : (replyToMsg.senderName || '');
  $('replyText').textContent = replyToMsg.viewOnce
    ? voPreviewLabel(replyToMsg)
    : replyToMsg.type === 'image' ? '📷 صورة' : replyToMsg.type === 'voice' ? '🎤 رسالة صوتية' : (replyToMsg.text || '');
}

function bindAudioPlayer(btn, audioEl, waveContainer) {
  if (!btn || !audioEl) return;
  const bars = waveContainer ? [...waveContainer.querySelectorAll('.wave-bar')] : [];

  const resetVisuals = () => {
    btn.textContent = '▶';
    bars.forEach((b) => b.classList.remove('played'));
    if (playingAudioId === audioEl.id) playingAudioId = null;
  };

  audioEl.addEventListener('timeupdate', () => {
    if (!audioEl.duration || !bars.length) return;
    const ratio = audioEl.currentTime / audioEl.duration;
    const activeCount = Math.round(ratio * bars.length);
    bars.forEach((b, i) => b.classList.toggle('played', i < activeCount));
  });
  audioEl.addEventListener('ended', resetVisuals);
  audioEl.addEventListener('pause', () => {
    if (!audioEl.ended) btn.textContent = '▶';
  });

  btn.addEventListener('click', () => {
    if (!audioEl.paused) {
      audioEl.pause();
      return;
    }
    // Pause any other playing audio
    document.querySelectorAll('audio').forEach((a) => {
      if (a !== audioEl && !a.paused) a.pause();
    });
    document.querySelectorAll('.play-btn').forEach((p) => { if (p !== btn) p.textContent = '▶'; });

    playingAudioId = audioEl.id;
    btn.textContent = '⏸';
    audioEl.play().catch(() => {
      resetVisuals();
      showToast('تعذر تشغيل الصوت');
    });
  });
}

function renderMessages() {
  const chat = chats.find((c) => c.id === activeChatId);
  const container = $('messagesList');
  if (!chat) { container.innerHTML = ''; return; }

  const q = inChatQuery.trim().toLowerCase();
  const msgs = q ? activeMessages.filter((m) => !m.viewOnce && (m.text || '').toLowerCase().includes(q)) : activeMessages;

  if (!msgs.length) {
    container.innerHTML = `<div class="empty-hint">${q ? 'مفيش رسائل مطابقة للبحث' : 'ابدأ المحادثة بإرسال رسالة 👋'}</div>`;
    return;
  }

  let lastDate = '';
  container.innerHTML = msgs.map((m) => {
    const dLabel = fmtDateLabel(m.createdAt);
    const chip = dLabel !== lastDate ? `<div class="date-chip">${(lastDate = dLabel)}</div>` : '';
    const isMe = m.senderId === currentUser.uid;
    const isRead = (m.seenBy || []).some((id) => id !== currentUser.uid);

    const quoteHtml = m.replyTo ? `
      <div class="reply-quote">
        <strong>${escapeHtml(m.replyTo.author)}</strong>
        <span>${escapeHtml(m.replyTo.text)}</span>
      </div>
    ` : '';

    let body = '';
    if (m.viewOnce) {
      if (m.opened) {
        body = `<div class="vo-opened"><span>${escapeHtml(voPreviewLabel(m))}</span></div>`;
      } else if (isMe) {
        body = `
          <div class="vo-btn" style="cursor:default;opacity:0.9;">
            <span class="vo-circle">1</span>
            <div>
              <div style="font-size:13px;font-weight:700;">أُرسلت للعرض مرة واحدة</div>
              <div style="font-size:11px;opacity:0.75;">تُحذف فور ما المستلم يفتحها</div>
            </div>
          </div>
        `;
      } else {
        const label = m.type === 'image' ? 'صورة' : m.type === 'voice' ? `ريكورد (${m.duration || '0:05'})` : 'رسالة';
        body = `
          <button class="vo-btn" data-open-vo="${escapeHtml(m.id)}">
            <span class="vo-circle">1</span>
            <div>
              <div style="font-size:13px;font-weight:700;">${escapeHtml(label)} لمرة واحدة</div>
              <div style="font-size:11px;opacity:0.75;">اضغط للفتح (تُحذف بعد الإغلاق)</div>
            </div>
          </button>
        `;
      }
    } else if (m.type === 'image' && m.mediaUrl) {
      body = `<img class="msg-img" data-lightbox="${escapeHtml(m.mediaUrl)}" src="${escapeHtml(m.mediaUrl)}" alt="صورة" loading="lazy" />`;
    } else if (m.type === 'voice') {
      const bars = [10, 17, 12, 22, 16, 20, 13, 24, 15, 11, 19, 13, 17, 10].map((h) => `<span class="wave-bar" style="height:${h}px"></span>`).join('');
      body = `
        <div class="voice-row">
          <button class="play-btn" data-play="${escapeHtml(m.id)}" title="تشغيل">▶</button>
          <div class="waveform" id="wave_${escapeHtml(m.id)}">${bars}</div>
          <span style="font-size:11px;opacity:0.8;direction:ltr;">${escapeHtml(m.duration || '0:05')}</span>
          ${m.mediaUrl ? `<audio id="aud_${escapeHtml(m.id)}" src="${escapeHtml(m.mediaUrl)}" preload="metadata" class="hidden"></audio>` : ''}
        </div>
      `;
    } else {
      body = `<div class="msg-text">${escapeHtml(m.text || '')}</div>`;
    }

    const reacts = Object.values(m.reactions || {}).filter(Boolean);
    const reactHtml = reacts.length ? `<div class="reactions-pill">${[...new Set(reacts)].join(' ')} ${reacts.length > 1 ? reacts.length : ''}</div>` : '';

    return `
      ${chip}
      <div class="msg-row ${isMe ? 'me' : 'them'}">
        <div class="msg-line">
          <div class="bubble ${isMe ? 'me' : 'them'}">
            ${!isMe && chat.isGroup ? `<div class="sender-label">${escapeHtml(m.senderName || '')}</div>` : ''}
            ${quoteHtml}
            ${body}
            <div class="msg-foot">
              <span>${fmtTime(m.createdAt)}</span>
              ${isMe ? tickSvg(isRead) : ''}
            </div>
          </div>
          <div class="msg-actions">
            <button class="mini-act" data-act="reply" data-id="${escapeHtml(m.id)}" title="رد">↩</button>
            <button class="mini-act" data-act="react" data-id="${escapeHtml(m.id)}" data-emoji="❤️" title="إعجاب">❤️</button>
            <button class="mini-act" data-act="react" data-id="${escapeHtml(m.id)}" data-emoji="👍" title="موافق">👍</button>
            ${isMe ? `<button class="mini-act" data-act="delete" data-id="${escapeHtml(m.id)}" style="color:var(--danger);" title="حذف">✕</button>` : ''}
          </div>
        </div>
        ${reactHtml}
      </div>
    `;
  }).join('');

  container.querySelectorAll('[data-open-vo]').forEach((btn) => {
    btn.addEventListener('click', () => openViewOnce(btn.dataset.openVo));
  });

  container.querySelectorAll('[data-lightbox]').forEach((img) => {
    img.addEventListener('click', () => {
      const url = img.dataset.lightbox;
      $('lightboxImg').src = url;
      $('lightboxDownload').href = url;
      $('imgLightbox').classList.remove('hidden');
    });
  });

  container.querySelectorAll('[data-play]').forEach((btn) => {
    const id = btn.dataset.play;
    bindAudioPlayer(btn, $(`aud_${id}`), $(`wave_${id}`));
  });

  container.querySelectorAll('[data-act]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const msg = activeMessages.find((x) => x.id === btn.dataset.id);
      if (!msg) return;
      if (btn.dataset.act === 'reply') {
        replyToMsg = msg;
        renderReplyBar();
        $('msgInput').focus();
      } else if (btn.dataset.act === 'react') {
        if (!configured) {
          localToggleReaction(activeChatId, msg.id, currentUser.uid, btn.dataset.emoji);
        } else {
          const cur = msg.reactions?.[currentUser.uid];
          await fb.updateDoc(fb.doc(db, 'chats', activeChatId, 'messages', msg.id), {
            [`reactions.${currentUser.uid}`]: cur === btn.dataset.emoji ? '' : btn.dataset.emoji
          }).catch(() => {});
        }
      } else if (btn.dataset.act === 'delete') {
        if (!configured) {
          localDeleteMessage(activeChatId, msg.id);
        } else {
          if (msg.storagePath) fb.deleteObject(fb.ref(storage, msg.storagePath)).catch(() => {});
          await fb.deleteDoc(fb.doc(db, 'chats', activeChatId, 'messages', msg.id)).catch(() => showToast('تعذر حذف الرسالة'));
        }
      }
    });
  });
}

// View Once logic
function updateVoUI() {
  $('voBanner').classList.toggle('hidden', !viewOnceMode);
  $('voToggleBtn').classList.toggle('active', viewOnceMode);
  $('voRecordToggle').classList.toggle('active', viewOnceMode);
}

function openViewOnce(msgId) {
  const msg = activeMessages.find((m) => m.id === msgId);
  if (!msg || !msg.viewOnce || msg.opened) return;
  activeVoMsg = { chatId: activeChatId, msgId, storagePath: msg.storagePath || '' };

  $('voTitle').textContent = msg.type === 'image' ? 'صورة لمرة واحدة' : msg.type === 'voice' ? 'ريكورد لمرة واحدة' : 'رسالة لمرة واحدة';
  $('voMeta').textContent = `${msg.senderName || ''} • ${fmtTime(msg.createdAt)}`;
  const body = $('voBody');

  if (msg.type === 'image' && msg.mediaUrl) {
    body.innerHTML = `<img src="${escapeHtml(msg.mediaUrl)}" draggable="false" style="max-height:70vh;max-width:100%;border-radius:16px;pointer-events:none;user-select:none;" />`;
  } else if (msg.type === 'voice') {
    const bars = [14, 24, 18, 32, 22, 28, 16, 34, 20, 14, 26, 18, 30].map((h) => `<span class="wave-bar" style="height:${h}px;width:4px;color:#00a884;"></span>`).join('');
    body.innerHTML = `
      <div style="width:100%;max-width:340px;background:rgba(255,255,255,0.1);border-radius:20px;padding:22px;display:flex;flex-direction:column;gap:14px;align-items:center;">
        <div class="voice-row" style="width:100%;">
          <button id="voPlayBtn" class="play-btn" style="width:44px;height:44px;">▶</button>
          <div class="waveform" id="voWave" style="height:36px;">${bars}</div>
          <span style="font-size:12px;direction:ltr;">${escapeHtml(msg.duration || '0:05')}</span>
        </div>
        ${msg.mediaUrl ? `<audio id="voAudio" src="${escapeHtml(msg.mediaUrl)}" preload="metadata" class="hidden"></audio>` : ''}
      </div>
    `;
    bindAudioPlayer($('voPlayBtn'), $('voAudio'), $('voWave'));
  } else {
    body.innerHTML = `<div style="max-width:520px;width:100%;background:rgba(255,255,255,0.1);border-radius:20px;padding:28px;text-align:center;font-size:22px;font-weight:700;line-height:1.6;white-space:pre-wrap;">${escapeHtml(msg.text || '')}</div>`;
  }

  $('voViewer').classList.remove('hidden');
}

async function closeViewOnce() {
  const overlay = $('voViewer');
  if (overlay.classList.contains('hidden')) return;
  const aud = $('voAudio');
  if (aud) { try { aud.pause(); } catch {} }
  overlay.classList.add('hidden');
  $('voBody').innerHTML = '';

  if (activeVoMsg) {
    const { chatId, msgId, storagePath } = activeVoMsg;
    activeVoMsg = null;
    if (!configured) {
      localCloseViewOnce(chatId, msgId, currentUser.uid);
      showToast('تم فتح الرسالة وحذف محتواها نهائياً ⊘');
      return;
    }
    try {
      await fb.updateDoc(fb.doc(db, 'chats', chatId, 'messages', msgId), {
        opened: true,
        openedBy: fb.arrayUnion(currentUser.uid),
        text: '',
        mediaUrl: '',
        storagePath: ''
      });
      await fb.updateDoc(fb.doc(db, 'chats', chatId), {
        lastMessage: '⊘ تم فتح رسالة لمرة واحدة',
        lastMessageViewOnce: true
      });
      if (storagePath) fb.deleteObject(fb.ref(storage, storagePath)).catch(() => {});
    } catch {}
  }
}

// Send message (text / image / voice)
async function sendChatMessage(payload) {
  const chat = chats.find((c) => c.id === activeChatId);
  if (!chat) return;
  const isVo = viewOnceMode;
  viewOnceMode = false;
  updateVoUI();

  const msgData = {
    senderId: currentUser.uid,
    senderName: currentProfile.name,
    type: payload.type || 'text',
    text: payload.text || '',
    mediaUrl: payload.mediaUrl || '',
    storagePath: payload.storagePath || '',
    duration: payload.duration || '',
    viewOnce: isVo,
    opened: false,
    openedBy: [],
    seenBy: [currentUser.uid],
    reactions: {}
  };

  if (replyToMsg) {
    msgData.replyTo = {
      author: replyToMsg.senderId === currentUser.uid ? 'أنت' : (replyToMsg.senderName || ''),
      text: replyToMsg.viewOnce ? voPreviewLabel(replyToMsg) : replyToMsg.type === 'image' ? '📷 صورة' : replyToMsg.type === 'voice' ? '🎤 رسالة صوتية' : (replyToMsg.text || '')
    };
    replyToMsg = null;
    renderReplyBar();
  }

  const preview = isVo
    ? voPreviewLabel({ ...msgData, opened: false })
    : msgData.type === 'image'
      ? '📷 صورة'
      : msgData.type === 'voice'
        ? `🎤 رسالة صوتية (${msgData.duration || '0:05'})`
        : msgData.text;

  if (!configured) {
    try {
      localSendMessage(chat.id, msgData, preview);
      playChime('send');
    } catch (err) {
      showToast(err.message || 'تعذر إرسال الرسالة');
    }
    return;
  }

  try {
    await fb.addDoc(fb.collection(db, 'chats', chat.id, 'messages'), {
      ...msgData,
      createdAt: fb.serverTimestamp()
    });
    const updates = {
      lastMessage: preview,
      lastMessageViewOnce: isVo,
      lastMessageSender: currentUser.uid,
      lastMessageRead: false,
      lastMessageAt: fb.serverTimestamp(),
      [`typing.${currentUser.uid}`]: false
    };
    (chat.members || []).forEach((uid) => {
      if (uid !== currentUser.uid) updates[`unread.${uid}`] = fb.increment(1);
    });
    await fb.updateDoc(fb.doc(db, 'chats', chat.id), updates);
    playChime('send');
  } catch (err) {
    showToast('تعذر إرسال الرسالة: ' + (err.message || ''));
  }
}

// Typing indicator
function emitTyping() {
  if (!activeChatId || !currentUser) return;
  if (!configured) {
    localSetTyping(activeChatId, currentUser.uid, true);
    clearTimeout(typingTimeout);
    typingTimeout = setTimeout(() => {
      if (activeChatId && currentUser) localSetTyping(activeChatId, currentUser.uid, false);
    }, 1500);
    return;
  }
  if (!db) return;
  fb.updateDoc(fb.doc(db, 'chats', activeChatId), { [`typing.${currentUser.uid}`]: true }).catch(() => {});
  clearTimeout(typingTimeout);
  typingTimeout = setTimeout(() => {
    if (activeChatId && currentUser) {
      fb.updateDoc(fb.doc(db, 'chats', activeChatId), { [`typing.${currentUser.uid}`]: false }).catch(() => {});
    }
  }, 1800);
}

// Image upload
$('imageInput').addEventListener('change', async (e) => {
  const file = e.target.files?.[0];
  e.target.value = '';
  if (!file || !activeChatId) return;
  if (!file.type.startsWith('image/')) {
    showToast('اختار ملف صورة صحيح');
    return;
  }
  if (file.size > 15 * 1024 * 1024) {
    showToast('حجم الصورة أكبر من 15 ميجابايت');
    return;
  }

  if (!configured) {
    showToast('جاري تجهيز الصورة...');
    try {
      const dataUrl = await fileToCompressedDataUrl(file);
      await sendChatMessage({ type: 'image', mediaUrl: dataUrl });
    } catch (err) {
      showToast(err.message || 'تعذر إرسال الصورة');
    }
    return;
  }

  showToast('جاري رفع الصورة...');
  try {
    const safeName = file.name.replace(/[^\w.\-]/g, '_');
    const path = `chat_media/${activeChatId}/${Date.now()}_${safeName}`;
    const ref = fb.ref(storage, path);
    await fb.uploadBytes(ref, file);
    const url = await fb.getDownloadURL(ref);
    await sendChatMessage({ type: 'image', mediaUrl: url, storagePath: path });
  } catch {
    showToast('فشل رفع الصورة — تأكد من تفعيل Storage Rules');
  }
});

// Voice recording
function updateSendMicIcon() {
  const hasText = $('msgInput').value.trim().length > 0;
  $('sendIcon').classList.toggle('hidden', !(hasText || isRecording));
  $('micIcon').classList.toggle('hidden', hasText || isRecording);
  $('sendOrMicBtn').title = hasText || isRecording ? 'إرسال' : 'تسجيل صوتي';
}

async function startRecording() {
  if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
    showToast('المتصفح لا يدعم تسجيل الصوت');
    return;
  }
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    recordChunks = [];
    mediaRecorder = new MediaRecorder(stream);
    mediaRecorder.ondataavailable = (ev) => { if (ev.data && ev.data.size) recordChunks.push(ev.data); };
    mediaRecorder.start();

    isRecording = true;
    recordStart = Date.now();
    $('recordTimer').textContent = '00:00';
    $('composerMain').classList.add('hidden');
    $('recordBar').classList.remove('hidden');
    updateSendMicIcon();

    clearInterval(recordInterval);
    recordInterval = setInterval(() => {
      const s = Math.floor((Date.now() - recordStart) / 1000);
      $('recordTimer').textContent = `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
    }, 250);
  } catch {
    showToast('اسمح للتطبيق بالوصول للميكروفون لتسجيل ريكورد');
  }
}

function stopRecording(sendIt) {
  clearInterval(recordInterval);
  const sec = Math.max(1, Math.round((Date.now() - recordStart) / 1000));
  const duration = `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;
  isRecording = false;
  $('recordBar').classList.add('hidden');
  $('composerMain').classList.remove('hidden');
  updateSendMicIcon();

  if (!mediaRecorder) return;
  const rec = mediaRecorder;
  mediaRecorder = null;

  rec.onstop = async () => {
    rec.stream.getTracks().forEach((t) => t.stop());
    if (!sendIt || !recordChunks.length || !activeChatId) return;
    const blob = new Blob(recordChunks, { type: rec.mimeType || 'audio/webm' });

    if (!configured) {
      try {
        const dataUrl = await blobToDataUrl(blob);
        await sendChatMessage({ type: 'voice', mediaUrl: dataUrl, duration });
      } catch (err) {
        showToast(err.message || 'تعذر حفظ التسجيل');
      }
      return;
    }

    showToast('جاري رفع الريكورد...');
    try {
      const path = `chat_media/${activeChatId}/${Date.now()}.webm`;
      const ref = fb.ref(storage, path);
      await fb.uploadBytes(ref, blob);
      const url = await fb.getDownloadURL(ref);
      await sendChatMessage({ type: 'voice', mediaUrl: url, storagePath: path, duration });
    } catch {
      showToast('فشل رفع الريكورد — تأكد من تفعيل Storage');
    }
  };
  if (rec.state !== 'inactive') rec.stop();
}

function triggerSendOrMic() {
  if (isRecording) { stopRecording(true); return; }
  const text = $('msgInput').value.trim();
  if (text) {
    $('msgInput').value = '';
    $('msgInput').style.height = 'auto';
    updateSendMicIcon();
    sendChatMessage({ type: 'text', text });
  } else {
    startRecording();
  }
}

// Create 1-to-1 Chat by Email
async function handleCreateChat() {
  const email = $('newChatEmail').value.trim().toLowerCase();
  if (!email) return;
  if (email === currentProfile.email) { showToast('ده بريدك الإلكتروني الشخصي'); return; }

  if (!configured) {
    const chatId = localCreateChat(currentProfile, email);
    $('newChatModal').classList.add('hidden');
    $('newChatEmail').value = '';
    switchTab('chats');
    setTimeout(() => openChat(chatId), 50);
    return;
  }

  try {
    const q = fb.query(fb.collection(db, 'users'), fb.where('email', '==', email));
    const snap = await fb.getDocs(q);
    if (snap.empty) {
      showToast('المستخدم ده لسه مسجّلش في التطبيق');
      return;
    }
    const peerDoc = snap.docs[0];
    const peer = { uid: peerDoc.id, ...peerDoc.data() };
    const chatId = [currentUser.uid, peer.uid].sort().join('_');
    const cRef = fb.doc(db, 'chats', chatId);
    const exists = await fb.getDoc(cRef);
    if (!exists.exists()) {
      await fb.setDoc(cRef, {
        isGroup: false,
        members: [currentUser.uid, peer.uid],
        memberProfiles: {
          [currentUser.uid]: { name: currentProfile.name, email: currentProfile.email, color: currentProfile.color },
          [peer.uid]: { name: peer.name, email: peer.email, color: peer.color || pickColor(peer.uid) }
        },
        unread: { [currentUser.uid]: 0, [peer.uid]: 0 },
        typing: {},
        createdBy: currentUser.uid,
        lastMessage: '',
        lastMessageAt: fb.serverTimestamp()
      });
    }
    $('newChatModal').classList.add('hidden');
    $('newChatEmail').value = '';
    switchTab('chats');
    setTimeout(() => openChat(chatId), 200);
  } catch {
    showToast('تعذر إنشاء المحادثة');
  }
}
$('createChatBtn').addEventListener('click', handleCreateChat);
$('newChatEmail').addEventListener('keydown', (e) => { if (e.key === 'Enter') handleCreateChat(); });

// Create Group Chat
function renderColorSwatches(containerId, list, selected, onPick) {
  const row = $(containerId);
  row.innerHTML = list.map((col) => `<button type="button" class="swatch ${col === selected ? 'selected' : ''}" data-c="${col}" style="background:${col}"></button>`).join('');
  row.querySelectorAll('.swatch').forEach((b) => b.addEventListener('click', () => onPick(b.dataset.c)));
}

$('createGroupBtn').addEventListener('click', async () => {
  const name = $('groupNameInput').value.trim();
  const emails = $('groupEmailsInput').value.split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
  if (!name) { showToast('اكتب اسم المجموعة'); return; }

  if (!configured) {
    const id = localCreateGroup(currentProfile, { name, emails, color: selectedGroupColor });
    $('newGroupModal').classList.add('hidden');
    $('groupNameInput').value = '';
    $('groupEmailsInput').value = '';
    switchTab('chats');
    setTimeout(() => openChat(id), 50);
    return;
  }

  const members = [currentUser.uid];
  const memberProfiles = {
    [currentUser.uid]: { name: currentProfile.name, email: currentProfile.email, color: currentProfile.color }
  };
  const unread = { [currentUser.uid]: 0 };

  for (const em of emails) {
    if (em === currentProfile.email) continue;
    const snap = await fb.getDocs(fb.query(fb.collection(db, 'users'), fb.where('email', '==', em)));
    if (!snap.empty) {
      const p = snap.docs[0];
      if (!members.includes(p.id)) {
        const d = p.data();
        members.push(p.id);
        memberProfiles[p.id] = { name: d.name, email: d.email, color: d.color || pickColor(p.id) };
        unread[p.id] = 0;
      }
    }
  }
  const ref = await fb.addDoc(fb.collection(db, 'chats'), {
    isGroup: true,
    name,
    color: selectedGroupColor,
    members,
    memberProfiles,
    unread,
    typing: {},
    createdBy: currentUser.uid,
    lastMessage: 'تم إنشاء المجموعة',
    lastMessageAt: fb.serverTimestamp()
  });
  $('newGroupModal').classList.add('hidden');
  $('groupNameInput').value = '';
  $('groupEmailsInput').value = '';
  switchTab('chats');
  setTimeout(() => openChat(ref.id), 200);
});

// Statuses
function renderStatuses() {
  if (!currentUser) return;
  const el = $('statusesList');
  if (!statuses.length) {
    el.innerHTML = `<div class="empty-hint">مفيش حالات منشورة حالياً.</div>`;
    return;
  }
  el.innerHTML = statuses.map((s) => {
    const seen = s.authorId === currentUser.uid || (s.seenBy || []).includes(currentUser.uid);
    return `
      <button class="chat-item" data-sid="${escapeHtml(s.id)}">
        <div class="status-ring ${seen ? 'seen' : ''}">
          <div class="avatar avatar-md" style="background:${s.color || '#0f5c45'}">${escapeHtml(initials(s.authorName))}</div>
        </div>
        <div class="chat-meta">
          <div class="chat-name">${escapeHtml(s.authorId === currentUser.uid ? 'حالتي' : s.authorName)}</div>
          <div class="chat-preview">${fmtTime(s.createdAt)} — ${escapeHtml(s.text)}</div>
        </div>
      </button>
    `;
  }).join('');
  el.querySelectorAll('[data-sid]').forEach((b) => b.addEventListener('click', () => openStatusViewer(b.dataset.sid)));
}

function openStatusViewer(id) {
  const s = statuses.find((x) => x.id === id);
  if (!s) return;
  activeStatusId = id;
  if (s.authorId !== currentUser.uid) {
    if (!configured) localMarkStatusSeen(id, currentUser.uid);
    else fb.updateDoc(fb.doc(db, 'statuses', id), { seenBy: fb.arrayUnion(currentUser.uid) }).catch(() => {});
  }
  const v = $('statusViewer');
  v.style.background = s.color || '#0f5c45';
  v.classList.remove('hidden');
  $('svAvatar').textContent = initials(s.authorName);
  $('svName').textContent = s.authorId === currentUser.uid ? 'حالتي' : s.authorName;
  $('svTime').textContent = fmtTime(s.createdAt);
  $('svBody').textContent = s.text;
  $('deleteStatusBtn').classList.toggle('hidden', s.authorId !== currentUser.uid);

  let pct = 0;
  $('statusProgress').style.width = '0%';
  clearInterval(statusTimer);
  statusTimer = setInterval(() => {
    pct += 2.5;
    $('statusProgress').style.width = pct + '%';
    if (pct >= 100) {
      clearInterval(statusTimer);
      v.classList.add('hidden');
      activeStatusId = null;
    }
  }, 100);
}

$('deleteStatusBtn').addEventListener('click', async () => {
  if (!activeStatusId) return;
  const id = activeStatusId;
  clearInterval(statusTimer);
  $('statusViewer').classList.add('hidden');
  activeStatusId = null;
  if (!configured) {
    localDeleteStatus(id, currentUser.uid);
    showToast('تم حذف الحالة');
  } else {
    await fb.deleteDoc(fb.doc(db, 'statuses', id)).catch(() => showToast('تعذر حذف الحالة'));
    showToast('تم حذف الحالة');
  }
});

$('publishStatusBtn').addEventListener('click', async () => {
  const text = $('statusTextInput').value.trim();
  if (!text) { showToast('اكتب نص الحالة أولاً'); return; }

  if (!configured) {
    localPublishStatus(currentProfile, { text, color: selectedStatusColor });
  } else {
    await fb.addDoc(fb.collection(db, 'statuses'), {
      authorId: currentUser.uid,
      authorName: currentProfile.name,
      color: selectedStatusColor,
      text,
      seenBy: [currentUser.uid],
      createdAt: fb.serverTimestamp(),
      expiresAt: Date.now() + 24 * 60 * 60 * 1000
    });
  }
  $('statusModal').classList.add('hidden');
  $('statusTextInput').value = '';
  showToast('تم نشر الحالة');
});

// Calls
function renderCalls() {
  if (!currentUser) return;
  const el = $('callsList');
  if (!calls.length) {
    el.innerHTML = `<div class="empty-hint">مفيش مكالمات مسجّلة لسه.</div>`;
    return;
  }
  el.innerHTML = calls.map((c) => `
    <div class="chat-item" style="cursor:default;">
      <div class="avatar avatar-md" style="background:${pickColor(c.name || '')}">${escapeHtml(initials(c.name))}</div>
      <div class="chat-meta">
        <div class="chat-name">${escapeHtml(c.name || 'مكالمة')}</div>
        <div class="chat-preview">${c.callerId === currentUser.uid ? '↗ صادرة' : '↙ واردة'} • ${c.kind === 'video' ? 'فيديو' : 'صوتية'} • ${fmtTime(c.createdAt)}</div>
      </div>
    </div>
  `).join('');
}

async function startCall(kind) {
  const chat = chats.find((c) => c.id === activeChatId);
  if (!chat) return;
  const disp = chatDisplay(chat);

  const record = {
    chatId: chat.id,
    name: disp.name,
    kind,
    callerId: currentUser.uid,
    members: chat.members || [currentUser.uid]
  };
  if (!configured) {
    localAddCall(record);
  } else {
    await fb.addDoc(fb.collection(db, 'calls'), {
      ...record,
      createdAt: fb.serverTimestamp()
    }).catch(() => {});
  }

  isCallMuted = false;
  $('muteCallBtn').classList.remove('muted');
  $('muteCallBtn').textContent = '🎙';
  $('callKindLabel').textContent = kind === 'video' ? 'مكالمة فيديو (تجريبية)' : 'مكالمة صوتية (تجريبية)';
  $('callName').textContent = disp.name;
  $('callAvatar').textContent = initials(disp.name);
  $('callAvatar').style.background = disp.color;
  $('callTimer').textContent = 'جاري الاتصال...';
  $('callOverlay').classList.remove('hidden');

  let sec = 0;
  clearInterval(callTimer);
  callTimer = setInterval(() => {
    sec++;
    $('callTimer').textContent = `${String(Math.floor(sec / 60)).padStart(2, '0')}:${String(sec % 60).padStart(2, '0')}`;
  }, 1000);
}

$('muteCallBtn').addEventListener('click', () => {
  isCallMuted = !isCallMuted;
  $('muteCallBtn').classList.toggle('muted', isCallMuted);
  $('muteCallBtn').textContent = isCallMuted ? '🔇' : '🎙';
});

// Firebase Setup Modal
function openFirebaseModal() {
  const fromFile = isConfigFromFile();
  const savedLocal = getSavedLocalFirebaseConfig();
  const statusEl = $('firebaseModalStatus');
  if (fromFile) {
    statusEl.innerHTML = '✅ التطبيق متصل بالفعل عبر ملف <code>firebase-config.js</code>.';
  } else if (savedLocal) {
    statusEl.innerHTML = `✅ متصل حالياً بمشروع <strong>${escapeHtml(savedLocal.projectId)}</strong> (محفوظ في هذا المتصفح).`;
  } else {
    statusEl.innerHTML = '⚡ أنت حالياً في <strong>الوضع المحلي التجريبي</strong>. الصق إعدادات مشروعك بالأسفل لتفعيل المراسلة الحقيقية عبر الإنترنت بين الأجهزة.';
  }
  $('firebaseConfigInput').value = savedLocal ? JSON.stringify(savedLocal, null, 2) : '';
  $('clearFirebaseConfigBtn').classList.toggle('hidden', !savedLocal || fromFile);
  $('firebaseConfigErr').classList.add('hidden');
  $('firebaseModal').classList.remove('hidden');
}

$('authOpenFirebaseBtn').addEventListener('click', openFirebaseModal);
$('sidebarModeChip').addEventListener('click', openFirebaseModal);
$('openFirebaseModalBtn').addEventListener('click', openFirebaseModal);

$('saveFirebaseConfigBtn').addEventListener('click', () => {
  const raw = $('firebaseConfigInput').value;
  const parsed = parseFirebaseConfigText(raw);
  if (!parsed) {
    $('firebaseConfigErr').textContent = 'تأكد من لصق كائن firebaseConfig صحيح يحتوي على apiKey و projectId.';
    $('firebaseConfigErr').classList.remove('hidden');
    return;
  }
  saveLocalFirebaseConfig(parsed);
  showToast('تم حفظ الإعدادات — جاري إعادة التحميل...');
  setTimeout(() => location.reload(), 450);
});

$('clearFirebaseConfigBtn').addEventListener('click', () => {
  clearLocalFirebaseConfig();
  showToast('تم الرجوع للوضع المحلي التجريبي');
  setTimeout(() => location.reload(), 350);
});

// Navigation & UI events
function switchTab(tab) {
  activeTab = tab;
  document.querySelectorAll('[data-tab]').forEach((b) => b.classList.toggle('active', b.dataset.tab === tab));
  const titles = { chats: 'شات', status: 'الحالات', calls: 'المكالمات', settings: 'الإعدادات' };
  $('sidebarTitle').textContent = titles[tab] || 'شات';
  $('tabChats').classList.toggle('hidden', tab !== 'chats');
  $('tabStatus').classList.toggle('hidden', tab !== 'status');
  $('tabCalls').classList.toggle('hidden', tab !== 'calls');
  $('tabSettings').classList.toggle('hidden', tab !== 'settings');
}
document.querySelectorAll('[data-tab]').forEach((b) => b.addEventListener('click', () => switchTab(b.dataset.tab)));

document.querySelectorAll('.chip').forEach((btn) => {
  btn.addEventListener('click', () => {
    activeFilter = btn.dataset.filter;
    document.querySelectorAll('.chip').forEach((c) => c.classList.toggle('active', c.dataset.filter === activeFilter));
    renderChatList();
  });
});

$('searchChatsInput').addEventListener('input', (e) => { searchQuery = e.target.value; renderChatList(); });
$('backBtn').addEventListener('click', () => $('appShell').classList.remove('mobile-chat-open'));
$('voiceCallBtn').addEventListener('click', () => startCall('voice'));
$('videoCallBtn').addEventListener('click', () => startCall('video'));
$('endCallBtn').addEventListener('click', () => { clearInterval(callTimer); $('callOverlay').classList.add('hidden'); });
$('closeImgLightbox').addEventListener('click', () => $('imgLightbox').classList.add('hidden'));
$('imgLightbox').addEventListener('click', (e) => { if (e.target.id === 'imgLightbox') $('imgLightbox').classList.add('hidden'); });
$('inChatSearchBtn').addEventListener('click', () => {
  $('inChatSearchBar').classList.toggle('hidden');
  if (!$('inChatSearchBar').classList.contains('hidden')) $('inChatSearchInput').focus();
});
$('closeInChatSearch').addEventListener('click', () => {
  inChatQuery = '';
  $('inChatSearchInput').value = '';
  $('inChatSearchBar').classList.add('hidden');
  renderMessages();
});
$('inChatSearchInput').addEventListener('input', (e) => { inChatQuery = e.target.value; renderMessages(); });
$('cancelReplyBtn').addEventListener('click', () => { replyToMsg = null; renderReplyBar(); });

// View Once buttons
function toggleVo() { viewOnceMode = !viewOnceMode; updateVoUI(); }
$('voToggleBtn').addEventListener('click', toggleVo);
$('voRecordToggle').addEventListener('click', toggleVo);
$('cancelVoBtn').addEventListener('click', () => { viewOnceMode = false; updateVoUI(); });
$('closeVoViewer').addEventListener('click', closeViewOnce);

// Emoji picker
const picker = $('emojiPicker');
picker.innerHTML = EMOJIS.map((em) => `<button type="button">${em}</button>`).join('');
picker.querySelectorAll('button').forEach((b) => b.addEventListener('click', () => {
  $('msgInput').value += b.textContent;
  $('msgInput').focus();
  updateSendMicIcon();
}));
$('emojiBtn').addEventListener('click', (e) => { e.stopPropagation(); picker.classList.toggle('hidden'); });
document.addEventListener('click', (e) => {
  if (!picker.classList.contains('hidden') && !picker.contains(e.target) && e.target.id !== 'emojiBtn' && !e.target.closest?.('#emojiBtn')) {
    picker.classList.add('hidden');
  }
});

// Composer input
$('msgInput').addEventListener('input', () => {
  const el = $('msgInput');
  el.style.height = 'auto';
  el.style.height = Math.min(el.scrollHeight, 110) + 'px';
  updateSendMicIcon();
  emitTyping();
});
$('msgInput').addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.shiftKey) {
    e.preventDefault();
    triggerSendOrMic();
    requestAnimationFrame(() => {
      if (!$('msgInput').value.trim()) {
        $('msgInput').value = '';
        $('msgInput').style.height = 'auto';
        updateSendMicIcon();
      }
    });
  }
});
$('msgInput').addEventListener('keyup', (e) => {
  if (e.key === 'Enter' && !e.shiftKey && !$('msgInput').value.trim()) {
    $('msgInput').value = '';
    $('msgInput').style.height = 'auto';
    updateSendMicIcon();
  }
});
$('sendOrMicBtn').addEventListener('click', triggerSendOrMic);
$('cancelRecordBtn').addEventListener('click', () => stopRecording(false));

// Modals open/close + backdrop click + Escape
document.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', () => $(b.dataset.close).classList.add('hidden')));
document.querySelectorAll('.modal-backdrop').forEach((bd) => {
  bd.addEventListener('click', (e) => { if (e.target === bd) bd.classList.add('hidden'); });
});
$('newChatBtn').addEventListener('click', () => {
  $('newChatModal').classList.remove('hidden');
  setTimeout(() => $('newChatEmail').focus(), 40);
});
$('newGroupBtn').addEventListener('click', () => {
  const rerender = (c) => {
    selectedGroupColor = c;
    renderColorSwatches('groupColorRow', AVATAR_COLORS, selectedGroupColor, rerender);
  };
  renderColorSwatches('groupColorRow', AVATAR_COLORS, selectedGroupColor, rerender);
  $('newGroupModal').classList.remove('hidden');
});
$('addStatusBtn').addEventListener('click', () => {
  $('statusTextInput').style.background = selectedStatusColor;
  const rerender = (c) => {
    selectedStatusColor = c;
    $('statusTextInput').style.background = c;
    renderColorSwatches('statusColorRow', STATUS_COLORS, selectedStatusColor, rerender);
  };
  renderColorSwatches('statusColorRow', STATUS_COLORS, selectedStatusColor, rerender);
  $('statusModal').classList.remove('hidden');
});
$('closeStatusViewer').addEventListener('click', () => {
  clearInterval(statusTimer);
  $('statusViewer').classList.add('hidden');
  activeStatusId = null;
});

document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return;
  if (!$('voViewer').classList.contains('hidden')) { closeViewOnce(); return; }
  if (!$('imgLightbox').classList.contains('hidden')) { $('imgLightbox').classList.add('hidden'); return; }
  if (!$('statusViewer').classList.contains('hidden')) { clearInterval(statusTimer); $('statusViewer').classList.add('hidden'); activeStatusId = null; return; }
  if (!$('callOverlay').classList.contains('hidden')) { clearInterval(callTimer); $('callOverlay').classList.add('hidden'); return; }
  document.querySelectorAll('.modal-backdrop').forEach((m) => m.classList.add('hidden'));
});

// Settings
$('saveProfileBtn').addEventListener('click', async () => {
  const name = $('profileNameInput').value.trim();
  const bio = $('profileBioInput').value.trim();
  if (!name) return;
  if (!configured) {
    currentProfile = localUpdateProfile(currentUser.uid, { name, bio }) || currentProfile;
  } else {
    await fb.updateDoc(fb.doc(db, 'users', currentUser.uid), { name, bio });
    currentProfile.name = name;
    currentProfile.bio = bio;
  }
  renderProfileUI();
  showToast('تم حفظ بياناتك ✓');
});
$('toggleSound').addEventListener('change', (e) => {
  soundEnabled = e.target.checked;
  localStorage.setItem('chat_sound', soundEnabled ? '1' : '0');
});
$('themeToggleRail').addEventListener('click', toggleTheme);
$('themeToggleSettings').addEventListener('click', toggleTheme);
$('signOutBtn').addEventListener('click', async () => {
  if (!configured) {
    cleanupListeners();
    localSignOut(currentUser?.uid);
    currentUser = null;
    currentProfile = null;
    activeChatId = null;
    $('appShell').classList.add('hidden');
    $('authScreen').classList.remove('hidden');
    return;
  }
  setPresence(false);
  await fb.signOut(auth);
});

// Register PWA Service Worker
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  });
}
