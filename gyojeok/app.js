(() => {
  'use strict';

  // ==================== Constants & Keys ====================
  const STORAGE_DATA_KEY = 'mokyang_data_v1';
  const STORAGE_SB_KEY = 'mokyang_sb_config_v1';
  const STORAGE_PIN_KEY = 'mokyang_pin_v1';
  const STORAGE_SEEN_PRAYER_KEY = 'mokyang_seen_prayer_at_v1';
  const STORAGE_SEEN_VISIT_KEY = 'mokyang_seen_visit_at_v1';
  const STORAGE_OWN_IDS_KEY = 'mokyang_own_ids_v1';
  const ownCreatedIds = new Set(
    (() => {
      try {
        const arr = JSON.parse(localStorage.getItem(STORAGE_OWN_IDS_KEY) || '[]');
        return Array.isArray(arr) ? arr : [];
      } catch {
        return [];
      }
    })()
  );

  function rememberOwnId(id) {
    if (!id) return;
    ownCreatedIds.add(id);
    const trimmed = Array.from(ownCreatedIds).slice(-60);
    try {
      localStorage.setItem(STORAGE_OWN_IDS_KEY, JSON.stringify(trimmed));
    } catch {
      // ignore quota error
    }
  }

  const DEFAULT_CHURCH_NAME = '진주동부성결교회';
  const DEFAULT_SB_URL = 'https://sorzyvegurtytnkhttgp.supabase.co';
  const DEFAULT_SB_KEY = 'sb_publishable_riJMiy1jht1NwO9JuZBzdg_np80-_88';
  const IS_HOSTED = location.hostname !== '127.0.0.1' && location.hostname !== 'localhost' && location.protocol.startsWith('http');

  const CHOSUNG = ['ㄱ','ㄲ','ㄴ','ㄷ','ㄸ','ㄹ','ㅁ','ㅂ','ㅃ','ㅅ','ㅆ','ㅇ','ㅈ','ㅉ','ㅊ','ㅋ','ㅌ','ㅍ','ㅎ'];
  const WEEKDAYS_KO = ['주일', '월', '화', '수', '목', '금', '토'];
  const OFFICER_ROLES = new Set(['장로', '권사', '안수집사', '집사', '교역자']);
  const YOUTH_ROLES = new Set(['청년', '학생', '어린이']);

  // ==================== App State ====================
  const state = {
    mode: 'local', // 'local' | 'cloud'
    supabase: null,
    user: null,
    realtimeChannel: null,

    churchName: DEFAULT_CHURCH_NAME,
    isDemo: false,
    members: [],
    attendance: [], // { id, service_date, service_type, member_id, present }
    prayers: [],    // { id, member_id, content, status, created_date, answered_date, answer_note }
    visitations: [],// { id, member_id, visit_date, visit_type, content, followup_date }

    // UI State
    activeTab: 'home',
    memberSearch: '',
    memberFilter: 'all',
    attServiceType: '주일',
    attDate: latestWeekday(0),
    attOnlyUnchecked: false,
    attShowTrend: false,
    careSubTab: 'prayer',
    prayerFilter: '진행중',
    visitFilter: 'all',
    currentDetailMemberId: null,
    pinBuffer: ''
  };

  // ==================== Utilities ====================
  function uuid() {
    if (window.crypto && crypto.randomUUID) return crypto.randomUUID();
    return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
      const r = (Math.random() * 16) | 0;
      const v = c === 'x' ? r : (r & 0x3) | 0x8;
      return v.toString(16);
    });
  }

  function esc(str) {
    if (str == null) return '';
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function pad2(n) {
    return String(n).padStart(2, '0');
  }

  function formatDateObj(d) {
    return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
  }

  function parseDateStr(str) {
    if (!str || !/^\d{4}-\d{2}-\d{2}$/.test(str)) return null;
    const [y, m, d] = str.split('-').map(Number);
    return new Date(y, m - 1, d);
  }

  function todayStr() {
    return formatDateObj(new Date());
  }

  function shiftDate(dateStr, days) {
    const d = parseDateStr(dateStr) || new Date();
    d.setDate(d.getDate() + days);
    return formatDateObj(d);
  }

  function latestWeekday(targetDow) {
    const d = new Date();
    const diff = (d.getDay() - targetDow + 7) % 7;
    d.setDate(d.getDate() - diff);
    return formatDateObj(d);
  }

  function formatKoreanDate(dateStr) {
    const d = parseDateStr(dateStr);
    if (!d) return dateStr || '';
    return `${dateStr} (${WEEKDAYS_KO[d.getDay()]})`;
  }

  function formatShortDate(dateStr) {
    const d = parseDateStr(dateStr);
    if (!d) return dateStr || '';
    return `${d.getMonth() + 1}/${d.getDate()}`;
  }

  function daysBetween(fromStr, toStr) {
    const a = parseDateStr(fromStr);
    const b = parseDateStr(toStr);
    if (!a || !b) return 9999;
    return Math.round((b - a) / 86400000);
  }

  function getChosung(str) {
    let out = '';
    for (const ch of String(str || '')) {
      const code = ch.charCodeAt(0) - 0xAC00;
      if (code >= 0 && code <= 11171) {
        out += CHOSUNG[Math.floor(code / 588)];
      } else {
        out += ch;
      }
    }
    return out;
  }

  function matchesSearch(target, query) {
    const q = query.trim().toLowerCase();
    if (!q) return true;
    const t = String(target || '').toLowerCase();
    if (t.includes(q)) return true;
    if (getChosung(target).includes(q)) return true;
    return false;
  }

  function cleanPhone(phone) {
    return String(phone || '').replace(/[^0-9+]/g, '');
  }

  function maskName(name) {
    const clean = String(name || '').replace(/\(예시\)/g, '').trim();
    if (!clean) return '성도';
    if (clean.length <= 1) return clean;
    if (clean.length === 2) return `${clean[0]}O`;
    return `${clean[0]}O${clean.slice(2)}`;
  }

  function getMember(id) {
    return state.members.find((m) => m.id === id) || null;
  }

  function activeMembersSorted() {
    return state.members
      .filter((m) => m.is_active !== false)
      .sort((a, b) => a.name.localeCompare(b.name, 'ko'));
  }

  function getLatestTimestamp(items) {
    let max = '';
    for (const item of items) {
      if (item && item.created_at && item.created_at > max) {
        max = item.created_at;
      }
    }
    return max || new Date().toISOString();
  }

  function ensureSeenTimestampsInitialized() {
    if (!localStorage.getItem(STORAGE_SEEN_PRAYER_KEY)) {
      localStorage.setItem(STORAGE_SEEN_PRAYER_KEY, getLatestTimestamp(state.prayers));
    }
    if (!localStorage.getItem(STORAGE_SEEN_VISIT_KEY)) {
      localStorage.setItem(STORAGE_SEEN_VISIT_KEY, getLatestTimestamp(state.visitations));
    }
  }

  function getUnreadPrayers() {
    const seenAt = localStorage.getItem(STORAGE_SEEN_PRAYER_KEY);
    if (!seenAt) return [];
    return state.prayers.filter(
      (p) => p.created_at && p.created_at > seenAt && !ownCreatedIds.has(p.id)
    );
  }

  function getUnreadVisits() {
    const seenAt = localStorage.getItem(STORAGE_SEEN_VISIT_KEY);
    if (!seenAt) return [];
    return state.visitations.filter(
      (v) => v.created_at && v.created_at > seenAt && !ownCreatedIds.has(v.id)
    );
  }

  function markPrayersSeen() {
    const latest = getLatestTimestamp(state.prayers);
    const nowIso = new Date().toISOString();
    localStorage.setItem(STORAGE_SEEN_PRAYER_KEY, latest > nowIso ? latest : nowIso);
    renderNewsBadges();
    renderCare();
  }

  function markVisitsSeen() {
    const latest = getLatestTimestamp(state.visitations);
    const nowIso = new Date().toISOString();
    localStorage.setItem(STORAGE_SEEN_VISIT_KEY, latest > nowIso ? latest : nowIso);
    renderNewsBadges();
    renderCare();
  }

  function markAllNewsSeen() {
    markPrayersSeen();
    markVisitsSeen();
  }

  function renderNewsBadges() {
    const unreadP = getUnreadPrayers();
    const unreadV = getUnreadVisits();
    const total = unreadP.length + unreadV.length;

    const navBadge = document.getElementById('navCareBadge');
    if (navBadge) {
      navBadge.textContent = total > 99 ? '99+' : String(total);
      navBadge.classList.toggle('hidden', total === 0);
    }

    const segP = document.getElementById('segPrayerBadge');
    if (segP) {
      segP.textContent = String(unreadP.length);
      segP.classList.toggle('hidden', unreadP.length === 0);
    }

    const segV = document.getElementById('segVisitBadge');
    if (segV) {
      segV.textContent = String(unreadV.length);
      segV.classList.toggle('hidden', unreadV.length === 0);
    }

    const banner = document.getElementById('newActivityBanner');
    if (banner) {
      banner.classList.toggle('hidden', total === 0);
      if (total > 0) {
        const parts = [];
        if (unreadP.length > 0) parts.push(`기도제목 ${unreadP.length}건`);
        if (unreadV.length > 0) parts.push(`심방·통화 ${unreadV.length}건`);
        document.getElementById('newsBannerTitle').textContent = `새 소식 · ${parts.join(' · ')}`;
      }
    }

    const pBar = document.getElementById('prayerNewBar');
    if (pBar) {
      pBar.classList.toggle('hidden', unreadP.length === 0);
      if (unreadP.length > 0) {
        document.getElementById('prayerNewBarText').textContent = `🔔 새 기도제목 ${unreadP.length}건이 올라왔습니다`;
      }
    }

    const vBar = document.getElementById('visitNewBar');
    if (vBar) {
      vBar.classList.toggle('hidden', unreadV.length === 0);
      if (unreadV.length > 0) {
        document.getElementById('visitNewBarText').textContent = `🔔 새 심방·통화 기록 ${unreadV.length}건이 올라왔습니다`;
      }
    }
  }

  let toastTimer = null;
  function showToast(msg) {
    const el = document.getElementById('toast');
    el.textContent = msg;
    el.classList.remove('hidden');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.add('hidden'), 2400);
  }

  // ==================== Demo Data Builder ====================
  function createDemoData() {
    const sun0 = latestWeekday(0);
    const sun1 = shiftDate(sun0, -7);
    const sun2 = shiftDate(sun0, -14);
    const today = todayStr();
    const soonBday = shiftDate(today, 3);
    const soonBdayDate = `1982-${soonBday.slice(5)}`;

    const m1 = uuid(), m2 = uuid(), m3 = uuid(), m4 = uuid(), m5 = uuid(), m6 = uuid();
    const members = [
      {
        id: m1, name: '김믿음(예시)', role: '집사', phone: '010-1234-5678',
        birth_date: soonBdayDate, is_lunar: false, address: '경남 진주시 동부로 123',
        family_group: '김믿음 가정', family_relation: '세대주', baptism: '세례',
        registered_on: '2022-03-06', is_newcomer: false,
        memo: '차량 운행 봉사 섬김. 무릎 건강 기도 필요.', is_active: true
      },
      {
        id: m2, name: '이은혜(예시)', role: '집사', phone: '010-1234-5679',
        birth_date: '1984-07-19', is_lunar: false, address: '경남 진주시 동부로 123',
        family_group: '김믿음 가정', family_relation: '배우자', baptism: '세례',
        registered_on: '2022-03-06', is_newcomer: false,
        memo: '찬양대 반주 섬김.', is_active: true
      },
      {
        id: m3, name: '박소망(예시)', role: '권사', phone: '010-2345-6789',
        birth_date: '1958-11-02', is_lunar: true, address: '경남 진주시 중앙대로 45',
        family_group: '박소망 가정', family_relation: '세대주', baptism: '세례',
        registered_on: '2018-05-13', is_newcomer: false,
        memo: '최근 감기 몸살로 2주 결석. 전화 심방 필요.', is_active: true
      },
      {
        id: m4, name: '정평안(예시)', role: '장로', phone: '010-3456-7890',
        birth_date: '1963-04-12', is_lunar: false, address: '경남 진주시 진주대로 88',
        family_group: '정평안 가정', family_relation: '세대주', baptism: '세례',
        registered_on: '2015-01-04', is_newcomer: false,
        memo: '재정부 섬김.', is_active: true
      },
      {
        id: m5, name: '최기쁨(예시)', role: '청년', phone: '010-4567-8901',
        birth_date: '1999-09-25', is_lunar: false, address: '경남 진주시 가좌동 22',
        family_group: '', family_relation: '', baptism: '입교',
        registered_on: '2025-09-07', is_newcomer: false,
        memo: '취업 준비 중.', is_active: true
      },
      {
        id: m6, name: '한새벽(예시)', role: '성도', phone: '010-5678-9012',
        birth_date: '1991-02-14', is_lunar: false, address: '경남 진주시 충무공동 101',
        family_group: '', family_relation: '', baptism: '미세례',
        registered_on: shiftDate(today, -14), is_newcomer: true,
        memo: '지인 초대로 출석 시작. 새가족 양육 2주차.', is_active: true
      }
    ];

    const attendance = [
      // 2주 전 (전원 출석)
      ...[m1, m2, m3, m4, m5].map((id) => ({ id: uuid(), service_date: sun2, service_type: '주일', member_id: id, present: true })),
      // 1주 전 (박소망 결석 시작)
      ...[m1, m2, m4, m5, m6].map((id) => ({ id: uuid(), service_date: sun1, service_type: '주일', member_id: id, present: true })),
      // 최근 주일 (박소망 2주 연속 결석)
      ...[m1, m2, m4, m6].map((id) => ({ id: uuid(), service_date: sun0, service_type: '주일', member_id: id, present: true }))
    ];

    const prayers = [
      {
        id: uuid(), member_id: m3, content: '감기 몸살에서 속히 회복되어 다시 예배의 자리에 나오시도록',
        status: '진행중', created_date: shiftDate(today, -5), answered_date: '', answer_note: ''
      },
      {
        id: uuid(), member_id: m5, content: '하반기 면접 준비 가운데 평안과 좋은 진로가 열리도록',
        status: '진행중', created_date: shiftDate(today, -10), answered_date: '', answer_note: ''
      },
      {
        id: uuid(), member_id: m6, content: '새가족 양육을 통해 예수님을 인격적으로 만나고 교회에 잘 정착하도록',
        status: '진행중', created_date: shiftDate(today, -7), answered_date: '', answer_note: ''
      },
      {
        id: uuid(), member_id: m1, content: '자녀 대학 진학 및 가정 평안',
        status: '응답됨', created_date: shiftDate(today, -40), answered_date: shiftDate(today, -3),
        answer_note: '원하던 학과 합격 소식! 감사 헌금과 함께 간증 나눔'
      }
    ];

    const visitations = [
      {
        id: uuid(), member_id: m3, visit_date: shiftDate(today, -4), visit_type: '전화',
        content: '몸살 기운이 있어 지난 주일 못 나오셨다고 함. 주중에 죽 사 들고 잠깐 방문하기로 함.',
        followup_date: shiftDate(today, 1)
      },
      {
        id: uuid(), member_id: m6, visit_date: shiftDate(today, -6), visit_type: '상담',
        content: '예배 후 카페에서 교제. 교회 분위기가 따뜻해 편안하다고 나눔.',
        followup_date: shiftDate(today, 4)
      }
    ];

    return {
      churchName: DEFAULT_CHURCH_NAME,
      isDemo: true,
      members,
      attendance,
      prayers,
      visitations
    };
  }

  // ==================== Local Storage Persistence ====================
  function saveLocal() {
    const payload = {
      churchName: state.churchName,
      isDemo: state.isDemo,
      members: state.members,
      attendance: state.attendance,
      prayers: state.prayers,
      visitations: state.visitations
    };
    localStorage.setItem(STORAGE_DATA_KEY, JSON.stringify(payload));
  }

  function loadLocal() {
    const raw = localStorage.getItem(STORAGE_DATA_KEY);
    if (!raw) {
      const demo = createDemoData();
      Object.assign(state, demo);
      saveLocal();
      return;
    }
    try {
      const parsed = JSON.parse(raw);
      state.churchName = (parsed.churchName && parsed.churchName !== '우리 교회') ? parsed.churchName : DEFAULT_CHURCH_NAME;
      state.isDemo = Boolean(parsed.isDemo);
      state.members = Array.isArray(parsed.members) ? parsed.members : [];
      state.attendance = Array.isArray(parsed.attendance) ? parsed.attendance : [];
      state.prayers = Array.isArray(parsed.prayers) ? parsed.prayers : [];
      state.visitations = Array.isArray(parsed.visitations) ? parsed.visitations : [];
    } catch {
      const demo = createDemoData();
      Object.assign(state, demo);
      saveLocal();
    }
  }

  // ==================== Supabase Cloud Integration ====================
  function getSavedSbConfig() {
    try {
      const saved = JSON.parse(localStorage.getItem(STORAGE_SB_KEY) || 'null');
      if (saved && saved.url && saved.anonKey) return saved;
    } catch {
      // ignore
    }
    if (DEFAULT_SB_URL && DEFAULT_SB_KEY) {
      return { url: DEFAULT_SB_URL, anonKey: DEFAULT_SB_KEY };
    }
    return null;
  }

  function saveSbConfig(url, anonKey) {
    localStorage.setItem(STORAGE_SB_KEY, JSON.stringify({ url: url.trim(), anonKey: anonKey.trim() }));
  }

  async function verifyStaffAuthorization(client, userId) {
    const { data, error } = await client
      .from('authorized_staff')
      .select('user_id')
      .eq('user_id', userId)
      .maybeSingle();
    if (error) return false;
    return Boolean(data);
  }

  async function signInCloudWithCredentials(url, anonKey, email, password) {
    const client = window.supabase.createClient(url, anonKey);
    const { data, error } = await client.auth.signInWithPassword({ email, password });
    if (error) throw error;

    const allowed = await verifyStaffAuthorization(client, data.user.id);
    if (!allowed) {
      await client.auth.signOut();
      throw new Error('승인된 사역자 계정이 아닙니다. 관리자에게 문의하세요.');
    }

    saveSbConfig(url, anonKey);
    state.supabase = client;
    state.user = data.user;
    state.mode = 'cloud';
    await loadFromCloud();
    subscribeRealtime();
    document.getElementById('authGateOverlay').classList.add('hidden');
  }

  async function initCloudIfConfigured() {
    const cfg = getSavedSbConfig();
    if (!cfg || !cfg.url || !cfg.anonKey || !window.supabase) return false;
    try {
      state.supabase = window.supabase.createClient(cfg.url, cfg.anonKey);
      const { data: { session } } = await state.supabase.auth.getSession();
      if (session && session.user) {
        const allowed = await verifyStaffAuthorization(state.supabase, session.user.id);
        if (!allowed) {
          await state.supabase.auth.signOut();
          return false;
        }
        state.user = session.user;
        state.mode = 'cloud';
        await loadFromCloud();
        subscribeRealtime();
        document.getElementById('authGateOverlay').classList.add('hidden');
        return true;
      }
    } catch (err) {
      console.warn('Supabase init failed, falling back to local:', err);
    }
    return false;
  }

  async function loadFromCloud() {
    if (!state.supabase) return;
    const [mRes, aRes, pRes, vRes, sRes] = await Promise.all([
      state.supabase.from('members').select('*').order('name'),
      state.supabase.from('attendance').select('*'),
      state.supabase.from('prayers').select('*').order('created_date', { ascending: false }),
      state.supabase.from('visitations').select('*').order('visit_date', { ascending: false }),
      state.supabase.from('church_settings').select('*').eq('id', 1).maybeSingle()
    ]);

    if (mRes.error) throw mRes.error;
    state.members = mRes.data || [];
    state.attendance = aRes.data || [];
    state.prayers = pRes.data || [];
    state.visitations = vRes.data || [];
    if (sRes.data && sRes.data.church_name) {
      state.churchName = sRes.data.church_name;
    }
    state.isDemo = false;
    ensureSeenTimestampsInitialized();
    renderAll();
  }

  function subscribeRealtime() {
    if (!state.supabase) return;
    if (state.realtimeChannel) {
      state.supabase.removeChannel(state.realtimeChannel);
    }
    let debounce = null;
    const triggerRefresh = (noticeText) => {
      clearTimeout(debounce);
      debounce = setTimeout(async () => {
        try {
          await loadFromCloud();
          if (noticeText) showToast(noticeText);
        } catch {
          // ignore transient refresh failure
        }
      }, 350);
    };
    state.realtimeChannel = state.supabase
      .channel('mokyang-realtime')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'members' }, () => triggerRefresh(''))
      .on('postgres_changes', { event: '*', schema: 'public', table: 'attendance' }, () => triggerRefresh(''))
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'prayers' }, (payload) => {
        const id = payload && payload.new ? payload.new.id : '';
        triggerRefresh(id && !ownCreatedIds.has(id) ? '🙏 새 기도제목이 올라왔습니다' : '');
      })
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'prayers' }, () => triggerRefresh(''))
      .on('postgres_changes', { event: 'DELETE', schema: 'public', table: 'prayers' }, () => triggerRefresh(''))
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'visitations' }, (payload) => {
        const id = payload && payload.new ? payload.new.id : '';
        triggerRefresh(id && !ownCreatedIds.has(id) ? '🏡 새 심방·통화 기록이 올라왔습니다' : '');
      })
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'visitations' }, () => triggerRefresh(''))
      .on('postgres_changes', { event: 'DELETE', schema: 'public', table: 'visitations' }, () => triggerRefresh(''))
      .subscribe();
  }

  // ==================== Data Mutation Operations ====================
  async function upsertMember(member) {
    const isEdit = state.members.some((m) => m.id === member.id);
    if (state.mode === 'cloud' && state.supabase) {
      const { error } = await state.supabase.from('members').upsert(member);
      if (error) { showToast(`저장 오류: ${error.message}`); return; }
    }
    if (isEdit) {
      state.members = state.members.map((m) => (m.id === member.id ? member : m));
    } else {
      state.members.push(member);
    }
    if (state.mode === 'local') saveLocal();
    renderAll();
    showToast(isEdit ? '성도 정보를 수정했습니다' : `${member.name} 성도를 등록했습니다`);
  }

  async function deleteMember(id) {
    if (state.mode === 'cloud' && state.supabase) {
      const { error } = await state.supabase.from('members').delete().eq('id', id);
      if (error) { showToast(`삭제 오류: ${error.message}`); return; }
    }
    state.members = state.members.filter((m) => m.id !== id);
    state.attendance = state.attendance.filter((a) => a.member_id !== id);
    state.prayers = state.prayers.filter((p) => p.member_id !== id);
    state.visitations = state.visitations.filter((v) => v.member_id !== id);
    if (state.mode === 'local') saveLocal();
    renderAll();
    showToast('성도 정보를 삭제했습니다');
  }

  async function toggleAttendance(memberId) {
    const date = state.attDate;
    const type = state.attServiceType;
    const existingIdx = state.attendance.findIndex(
      (a) => a.service_date === date && a.service_type === type && a.member_id === memberId && a.present
    );

    if (existingIdx >= 0) {
      const existing = state.attendance[existingIdx];
      state.attendance.splice(existingIdx, 1);
      renderAttendance();
      renderHome();
      if (state.mode === 'cloud' && state.supabase) {
        const { error } = await state.supabase
          .from('attendance')
          .delete()
          .match({ service_date: date, service_type: type, member_id: memberId });
        if (error) {
          state.attendance.push(existing);
          renderAttendance();
          showToast(`동기화 오류: ${error.message}`);
        }
      } else {
        saveLocal();
      }
    } else {
      const record = {
        id: uuid(),
        service_date: date,
        service_type: type,
        member_id: memberId,
        present: true
      };
      state.attendance.push(record);
      renderAttendance();
      renderHome();
      if (state.mode === 'cloud' && state.supabase) {
        const { error } = await state.supabase
          .from('attendance')
          .upsert(record, { onConflict: 'service_date,service_type,member_id' });
        if (error) {
          state.attendance = state.attendance.filter((a) => a.id !== record.id);
          renderAttendance();
          showToast(`동기화 오류: ${error.message}`);
        }
      } else {
        saveLocal();
      }
    }
  }

  async function upsertPrayer(prayer) {
    const isEdit = state.prayers.some((p) => p.id === prayer.id);
    if (!isEdit) {
      rememberOwnId(prayer.id);
      if (!prayer.created_at) prayer.created_at = new Date().toISOString();
    }
    if (state.mode === 'cloud' && state.supabase) {
      const payload = { ...prayer, member_id: prayer.member_id || null };
      const { error } = await state.supabase.from('prayers').upsert(payload);
      if (error) { showToast(`저장 오류: ${error.message}`); return; }
    }
    if (isEdit) {
      state.prayers = state.prayers.map((p) => (p.id === prayer.id ? prayer : p));
    } else {
      state.prayers.unshift(prayer);
    }
    if (state.mode === 'local') saveLocal();
    renderAll();
    showToast(isEdit ? '기도제목을 수정했습니다' : '기도제목을 등록했습니다');
  }

  async function togglePrayerAnswered(prayerId) {
    const p = state.prayers.find((x) => x.id === prayerId);
    if (!p) return;
    const nextStatus = p.status === '응답됨' ? '진행중' : '응답됨';
    const updated = {
      ...p,
      status: nextStatus,
      answered_date: nextStatus === '응답됨' ? todayStr() : ''
    };
    await upsertPrayer(updated);
    if (nextStatus === '응답됨') showToast('응답된 기도로 표시했습니다 ✨');
  }

  async function deletePrayer(id) {
    if (state.mode === 'cloud' && state.supabase) {
      const { error } = await state.supabase.from('prayers').delete().eq('id', id);
      if (error) { showToast(`삭제 오류: ${error.message}`); return; }
    }
    state.prayers = state.prayers.filter((p) => p.id !== id);
    if (state.mode === 'local') saveLocal();
    renderAll();
    showToast('기도제목을 삭제했습니다');
  }

  async function upsertVisit(visit) {
    const isEdit = state.visitations.some((v) => v.id === visit.id);
    if (!isEdit) {
      rememberOwnId(visit.id);
      if (!visit.created_at) visit.created_at = new Date().toISOString();
    }
    if (state.mode === 'cloud' && state.supabase) {
      const { error } = await state.supabase.from('visitations').upsert(visit);
      if (error) { showToast(`저장 오류: ${error.message}`); return; }
    }
    if (isEdit) {
      state.visitations = state.visitations.map((v) => (v.id === visit.id ? visit : v));
    } else {
      state.visitations.unshift(visit);
    }
    if (state.mode === 'local') saveLocal();
    renderAll();
    showToast(isEdit ? '심방 기록을 수정했습니다' : '심방 · 통화 기록을 저장했습니다');
  }

  async function deleteVisit(id) {
    if (state.mode === 'cloud' && state.supabase) {
      const { error } = await state.supabase.from('visitations').delete().eq('id', id);
      if (error) { showToast(`삭제 오류: ${error.message}`); return; }
    }
    state.visitations = state.visitations.filter((v) => v.id !== id);
    if (state.mode === 'local') saveLocal();
    renderAll();
    showToast('심방 기록을 삭제했습니다');
  }

  // ==================== Analytics Helpers ====================
  function getRecordedSundayDates() {
    const set = new Set(
      state.attendance
        .filter((a) => a.service_type === '주일' && a.present)
        .map((a) => a.service_date)
    );
    return Array.from(set).sort((a, b) => b.localeCompare(a));
  }

  function getConsecutiveAbsentees() {
    const recordedSundays = getRecordedSundayDates();
    if (recordedSundays.length < 2) return [];

    const active = activeMembersSorted();
    const result = [];

    for (const m of active) {
      let streak = 0;
      for (const sunDate of recordedSundays) {
        // 등록일 이전의 주일은 결석으로 치지 않음
        if (m.registered_on && sunDate < m.registered_on) break;
        const attended = state.attendance.some(
          (a) => a.service_date === sunDate && a.service_type === '주일' && a.member_id === m.id && a.present
        );
        if (attended) break;
        streak++;
      }
      if (streak >= 2) {
        result.push({ member: m, weeks: streak });
      }
    }
    return result.sort((a, b) => b.weeks - a.weeks);
  }

  function getUpcomingBirthdays(daysAhead = 14) {
    const today = new Date();
    const todayMid = new Date(today.getFullYear(), today.getMonth(), today.getDate());
    const list = [];

    for (const m of activeMembersSorted()) {
      if (!m.birth_date) continue;
      const parts = m.birth_date.split('-').map(Number);
      if (parts.length < 3 || !parts[1] || !parts[2]) continue;
      const month = parts[1];
      const day = parts[2];

      let nextBday = new Date(today.getFullYear(), month - 1, day);
      if (nextBday < todayMid) {
        nextBday = new Date(today.getFullYear() + 1, month - 1, day);
      }
      const diff = Math.round((nextBday - todayMid) / 86400000);
      if (diff >= 0 && diff <= daysAhead) {
        list.push({ member: m, dday: diff, month, day });
      }
    }
    return list.sort((a, b) => a.dday - b.dday);
  }

  function getLastAttendanceDate(memberId) {
    const dates = state.attendance
      .filter((a) => a.member_id === memberId && a.present)
      .map((a) => a.service_date)
      .sort((a, b) => b.localeCompare(a));
    return dates[0] || '';
  }

  // ==================== Rendering ====================
  function renderHeader() {
    document.getElementById('headerChurchName').textContent = `${state.churchName} 목양수첩`;
    const pill = document.getElementById('syncStatusPill');
    const txt = document.getElementById('syncStatusText');
    if (state.mode === 'cloud') {
      pill.className = 'sync-pill cloud';
      txt.textContent = '클라우드 실시간 동기화';
    } else {
      pill.className = 'sync-pill local';
      txt.textContent = state.isDemo ? '로컬 체험 모드' : '내 기기 단독 보관';
    }
    const hasPin = Boolean(localStorage.getItem(STORAGE_PIN_KEY));
    document.getElementById('btnQuickLock').classList.toggle('hidden', !hasPin);
  }

  function renderHome() {
    // Demo banner
    document.getElementById('demoBanner').classList.toggle('hidden', !state.isDemo || state.mode === 'cloud');

    const active = activeMembersSorted();
    const newcomers = active.filter((m) => m.is_newcomer).length;
    document.getElementById('kpiTotalMembers').textContent = `${active.length}명`;
    document.getElementById('kpiNewcomers').textContent = `새가족 ${newcomers}명`;

    // Latest Sunday attendance
    const recordedSundays = getRecordedSundayDates();
    const targetSun = recordedSundays[0] || latestWeekday(0);
    const presentIds = new Set(
      state.attendance
        .filter((a) => a.service_date === targetSun && a.service_type === '주일' && a.present)
        .map((a) => a.member_id)
    );
    const attCount = active.filter((m) => presentIds.has(m.id)).length;
    const attRate = active.length ? Math.round((attCount / active.length) * 100) : 0;
    document.getElementById('kpiAttLabel').textContent = `${formatShortDate(targetSun)} 주일`;
    document.getElementById('kpiAttCount').textContent = `${attCount}명`;
    document.getElementById('kpiAttRate').textContent = `출석률 ${attRate}%`;

    const openPrayers = state.prayers.filter((p) => p.status === '진행중');
    const answeredPrayers = state.prayers.filter((p) => p.status === '응답됨');
    document.getElementById('kpiOpenPrayers').textContent = `${openPrayers.length}건`;
    document.getElementById('kpiAnsweredPrayers').textContent = `응답 ${answeredPrayers.length}건`;

    // Care Radar: 2+ weeks absent
    const absentees = getConsecutiveAbsentees();
    document.getElementById('badgeAbsentCount').textContent = `${absentees.length}명`;
    const absentEl = document.getElementById('homeAbsentList');
    if (absentees.length === 0) {
      absentEl.innerHTML = `<div class="empty-state">2주 이상 연속 결석한 성도가 없습니다 👏</div>`;
    } else {
      absentEl.innerHTML = absentees.map(({ member, weeks }) => {
        const tel = cleanPhone(member.phone);
        return `
          <div class="radar-item">
            <div class="radar-info" data-open-member="${member.id}">
              <div class="radar-name">
                <span>${esc(member.name)}</span>
                <span class="badge gray">${esc(member.role)}</span>
                <span class="badge rose">${weeks}주 연속 결석</span>
              </div>
              <div class="radar-sub">${member.memo ? esc(member.memo) : '안부 전화로 근황을 살펴 주세요'}</div>
            </div>
            <div class="quick-action-group">
              ${tel ? `<a class="circle-btn call" href="tel:${esc(tel)}" title="전화 걸기">📞</a>` : ''}
              ${tel ? `<a class="circle-btn" href="sms:${esc(tel)}" title="문자 보내기">💬</a>` : ''}
              <button class="circle-btn" type="button" data-quick-visit="${member.id}" title="심방 기록">✍️</button>
            </div>
          </div>`;
      }).join('');
    }

    // Upcoming Birthdays
    const bdays = getUpcomingBirthdays(14);
    document.getElementById('badgeBirthdayCount').textContent = `${bdays.length}명`;
    const bdayEl = document.getElementById('homeBirthdayList');
    if (bdays.length === 0) {
      bdayEl.innerHTML = `<div class="empty-state">앞으로 2주 안에 예정된 생일이 없습니다.</div>`;
    } else {
      bdayEl.innerHTML = bdays.map(({ member, dday, month, day }) => {
        const tel = cleanPhone(member.phone);
        const dLabel = dday === 0 ? '오늘 🎉' : `D-${dday}`;
        return `
          <div class="radar-item">
            <div class="radar-info" data-open-member="${member.id}">
              <div class="radar-name">
                <span>${esc(member.name)}</span>
                <span class="badge amber">${dLabel}</span>
                ${member.is_lunar ? `<span class="badge gray">음력 표기</span>` : ''}
              </div>
              <div class="radar-sub">${month}월 ${day}일 · ${esc(member.role)}</div>
            </div>
            <div class="quick-action-group">
              ${tel ? `<a class="circle-btn" href="sms:${esc(tel)}" title="축하 문자">🎂</a>` : ''}
            </div>
          </div>`;
      }).join('');
    }

    // Upcoming Follow-up Visitations
    const today = todayStr();
    const followups = state.visitations
      .filter((v) => v.followup_date && v.followup_date >= shiftDate(today, -3))
      .sort((a, b) => a.followup_date.localeCompare(b.followup_date))
      .slice(0, 5);
    const fuEl = document.getElementById('homeFollowupList');
    if (followups.length === 0) {
      fuEl.innerHTML = `<div class="empty-state">예정된 심방·후속 일정이 없습니다.</div>`;
    } else {
      fuEl.innerHTML = followups.map((v) => {
        const m = getMember(v.member_id);
        const diff = daysBetween(today, v.followup_date);
        const badgeCls = diff <= 0 ? 'rose' : 'blue';
        const badgeTxt = diff < 0 ? `${Math.abs(diff)}일 지남` : diff === 0 ? '오늘' : `${diff}일 후`;
        return `
          <div class="radar-item">
            <div class="radar-info" data-open-member="${v.member_id}">
              <div class="radar-name">
                <span>${esc(m ? m.name : '성도')}</span>
                <span class="badge ${badgeCls}">${formatShortDate(v.followup_date)} (${badgeTxt})</span>
              </div>
              <div class="radar-sub">${esc(v.content)}</div>
            </div>
            <button class="btn-mini ghost" type="button" data-quick-visit="${v.member_id}">기록</button>
          </div>`;
      }).join('');
    }

    // Recent Open Prayers
    const homePrayEl = document.getElementById('homePrayerList');
    const topPrayers = openPrayers.slice(0, 4);
    if (topPrayers.length === 0) {
      homePrayEl.innerHTML = `<div class="empty-state">진행 중인 기도제목이 없습니다.</div>`;
    } else {
      homePrayEl.innerHTML = topPrayers.map((p) => {
        const m = p.member_id ? getMember(p.member_id) : null;
        return `
          <div class="radar-item">
            <div class="radar-info" ${m ? `data-open-member="${m.id}"` : ''}>
              <div class="radar-name">
                <span>${esc(m ? `${m.name} ${m.role}` : '⛪ 교회 공동체')}</span>
                <span class="care-date">${formatShortDate(p.created_date)}</span>
              </div>
              <div class="radar-sub">${esc(p.content)}</div>
            </div>
            <button class="btn-mini ghost" type="button" data-toggle-prayer="${p.id}">응답</button>
          </div>`;
      }).join('');
    }
  }

  function renderMembers() {
    const q = state.memberSearch;
    const filter = state.memberFilter;

    let list = state.members.filter((m) => {
      if (filter === 'inactive') {
        if (m.is_active !== false) return false;
      } else {
        if (m.is_active === false) return false;
      }

      if (filter === 'newcomer' && !m.is_newcomer) return false;
      if (filter === 'officer' && !OFFICER_ROLES.has(m.role)) return false;
      if (filter === 'youth' && !YOUTH_ROLES.has(m.role)) return false;

      if (q) {
        const hit =
          matchesSearch(m.name, q) ||
          matchesSearch(m.family_group, q) ||
          matchesSearch(m.role, q) ||
          cleanPhone(m.phone).includes(cleanPhone(q) || q);
        if (!hit) return false;
      }
      return true;
    });

    list.sort((a, b) => a.name.localeCompare(b.name, 'ko'));
    document.getElementById('memberCountLabel').textContent = `총 ${list.length}명`;

    const container = document.getElementById('memberList');
    if (list.length === 0) {
      container.innerHTML = `
        <div class="card empty-state">
          ${q ? '검색된 성도가 없습니다.' : '등록된 성도가 없습니다. 아래 [+ 성도 등록] 버튼을 눌러 시작해 보세요.'}
        </div>`;
      return;
    }

    const renderCard = (m) => {
      const tel = cleanPhone(m.phone);
      const lastAtt = getLastAttendanceDate(m.id);
      const subParts = [];
      if (m.family_group) subParts.push(`${m.family_group}${m.family_relation ? `(${m.family_relation})` : ''}`);
      if (m.phone) subParts.push(m.phone);
      if (lastAtt) subParts.push(`최근출석 ${formatShortDate(lastAtt)}`);

      return `
        <div class="member-card ${m.is_active === false ? 'inactive' : ''}">
          <div class="avatar ${m.is_newcomer ? 'newcomer' : ''}" data-open-member="${m.id}">
            ${esc(m.name.slice(0, 1))}
          </div>
          <div class="member-info" data-open-member="${m.id}">
            <div class="member-name-row">
              <span class="member-name">${esc(m.name)}</span>
              <span class="badge green">${esc(m.role)}</span>
              ${m.is_newcomer ? `<span class="badge amber">새가족</span>` : ''}
              ${m.is_active === false ? `<span class="badge gray">비활성</span>` : ''}
            </div>
            <div class="member-sub">${esc(subParts.join(' · ') || '눌러서 상세 정보 보기')}</div>
          </div>
          <div class="quick-action-group">
            ${tel ? `<a class="circle-btn call" href="tel:${esc(tel)}" title="전화">📞</a>` : ''}
            ${tel ? `<a class="circle-btn" href="sms:${esc(tel)}" title="문자">💬</a>` : ''}
          </div>
        </div>`;
    };

    if (filter === 'family') {
      const groups = new Map();
      for (const m of list) {
        const key = m.family_group && m.family_group.trim() ? m.family_group.trim() : '개인 / 미분류';
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push(m);
      }
      const sortedKeys = Array.from(groups.keys()).sort((a, b) => {
        if (a === '개인 / 미분류') return 1;
        if (b === '개인 / 미분류') return -1;
        return a.localeCompare(b, 'ko');
      });
      container.innerHTML = sortedKeys.map((g) => `
        <div class="family-group-header">👨‍👩‍👧 ${esc(g)} (${groups.get(g).length}명)</div>
        ${groups.get(g).map(renderCard).join('')}
      `).join('');
    } else {
      container.innerHTML = list.map(renderCard).join('');
    }
  }

  function renderAttendance() {
    document.getElementById('segSunday').classList.toggle('active', state.attServiceType === '주일');
    document.getElementById('segWednesday').classList.toggle('active', state.attServiceType === '수요');
    document.getElementById('attDateLabel').textContent = formatKoreanDate(state.attDate);
    document.getElementById('attDatePicker').value = state.attDate;

    const active = activeMembersSorted();
    const presentSet = new Set(
      state.attendance
        .filter((a) => a.service_date === state.attDate && a.service_type === state.attServiceType && a.present)
        .map((a) => a.member_id)
    );

    const checkedCount = active.filter((m) => presentSet.has(m.id)).length;
    const pct = active.length ? Math.round((checkedCount / active.length) * 100) : 0;

    document.getElementById('attCheckedCount').textContent = checkedCount;
    document.getElementById('attTotalCount').textContent = active.length;
    document.getElementById('attPercent').textContent = `${pct}%`;

    document.getElementById('btnToggleUnchecked').classList.toggle('active-toggle', state.attOnlyUnchecked);
    document.getElementById('btnToggleTrend').classList.toggle('active-toggle', state.attShowTrend);
    document.getElementById('attTrendCard').classList.toggle('hidden', !state.attShowTrend);

    if (state.attShowTrend) {
      renderAttendanceTrend(active.length);
    }

    const filtered = state.attOnlyUnchecked ? active.filter((m) => !presentSet.has(m.id)) : active;
    const grid = document.getElementById('attendanceGrid');

    if (active.length === 0) {
      grid.innerHTML = `<div class="card empty-state" style="grid-column: 1 / -1;">먼저 [성도] 탭에서 성도님을 등록해 주세요.</div>`;
      return;
    }
    if (filtered.length === 0) {
      grid.innerHTML = `<div class="card empty-state" style="grid-column: 1 / -1;">전원 출석 체크되었습니다 🎉</div>`;
      return;
    }

    grid.innerHTML = filtered.map((m) => {
      const isPresent = presentSet.has(m.id);
      return `
        <button class="att-tile ${isPresent ? 'present' : ''}" type="button" data-att-member="${m.id}">
          <div class="att-tile-info">
            <div class="att-tile-name">${esc(m.name)}</div>
            <div class="att-tile-role">${esc(m.role)}${m.is_newcomer ? ' · 새가족' : ''}</div>
          </div>
          <span class="att-check-circle">${isPresent ? '✓' : ''}</span>
        </button>`;
    }).join('');
  }

  function renderAttendanceTrend(totalActive) {
    document.getElementById('attTrendTitle').textContent = `최근 6주 ${state.attServiceType}예배 출석 추이`;
    const dates = [];
    for (let i = 5; i >= 0; i--) {
      dates.push(shiftDate(state.attDate, -7 * i));
    }
    const counts = dates.map((d) =>
      state.attendance.filter((a) => a.service_date === d && a.service_type === state.attServiceType && a.present).length
    );
    const maxVal = Math.max(totalActive, ...counts, 1);

    document.getElementById('attTrendChart').innerHTML = dates.map((d, idx) => {
      const c = counts[idx];
      const h = Math.max(6, Math.round((c / maxVal) * 100));
      return `
        <div class="trend-col ${d === state.attDate ? 'current' : ''}">
          <span class="trend-num">${c}</span>
          <div class="trend-bar-wrap">
            <div class="trend-bar" style="height:${h}%"></div>
          </div>
          <span class="trend-date">${formatShortDate(d)}</span>
        </div>`;
    }).join('');
  }

  function renderCare() {
    const isPrayer = state.careSubTab === 'prayer';
    document.getElementById('segCarePrayer').classList.toggle('active', isPrayer);
    document.getElementById('segCareVisit').classList.toggle('active', !isPrayer);
    document.getElementById('prayerSubControls').classList.toggle('hidden', !isPrayer);
    document.getElementById('visitSubControls').classList.toggle('hidden', isPrayer);
    document.getElementById('carePrayerSection').classList.toggle('hidden', !isPrayer);
    document.getElementById('careVisitSection').classList.toggle('hidden', isPrayer);

    if (isPrayer) {
      const unreadIds = new Set(getUnreadPrayers().map((p) => p.id));
      const list = state.prayers
        .filter((p) => state.prayerFilter === 'all' || p.status === state.prayerFilter)
        .sort((a, b) => (b.created_date || '').localeCompare(a.created_date || ''));

      const el = document.getElementById('prayerList');
      if (list.length === 0) {
        el.innerHTML = `<div class="card empty-state">등록된 기도제목이 없습니다.</div>`;
      } else {
        el.innerHTML = list.map((p) => {
          const m = p.member_id ? getMember(p.member_id) : null;
          const isAns = p.status === '응답됨';
          const isNew = unreadIds.has(p.id);
          return `
            <div class="care-card ${isAns ? 'answered' : ''} ${isNew ? 'is-new' : ''}">
              <div class="care-card-top">
                <div class="care-who" ${m ? `data-open-member="${m.id}"` : ''}>
                  <span>${esc(m ? `${m.name} ${m.role}` : '⛪ 교회 공동체')}</span>
                  ${isNew ? `<span class="badge new-tag">NEW</span>` : ''}
                  <span class="badge ${isAns ? 'green' : 'amber'}">${isAns ? '✨ 응답됨' : '🙏 기도 중'}</span>
                </div>
                <span class="care-date">${esc(p.created_date)}</span>
              </div>
              <p class="care-text">${esc(p.content)}</p>
              ${p.answer_note ? `<div class="care-answer-note">✨ ${esc(p.answer_note)} ${p.answered_date ? `(${esc(p.answered_date)})` : ''}</div>` : ''}
              <div class="care-card-foot">
                <button class="btn-mini ghost" type="button" data-edit-prayer="${p.id}">수정</button>
                <button class="btn-mini ${isAns ? 'ghost' : 'primary'}" type="button" data-toggle-prayer="${p.id}">
                  ${isAns ? '다시 기도 중으로' : '✓ 응답 완료'}
                </button>
              </div>
            </div>`;
        }).join('');
      }
    } else {
      const unreadVisitIds = new Set(getUnreadVisits().map((v) => v.id));
      // Stale contact hint (>30 days without visitation)
      const today = todayStr();
      const stale = activeMembersSorted().filter((m) => {
        const latest = state.visitations
          .filter((v) => v.member_id === m.id)
          .map((v) => v.visit_date)
          .sort((a, b) => b.localeCompare(a))[0];
        return !latest || daysBetween(latest, today) >= 30;
      });
      const hintEl = document.getElementById('staleVisitHint');
      if (stale.length > 0) {
        const names = stale.slice(0, 4).map((m) => m.name).join(', ');
        hintEl.innerHTML = `💡 <strong>최근 30일간 심방·통화 기록 없는 성도 (${stale.length}명):</strong> ${esc(names)}${stale.length > 4 ? ` 외 ${stale.length - 4}명` : ''}`;
        hintEl.classList.remove('hidden');
      } else {
        hintEl.classList.add('hidden');
      }

      const list = state.visitations
        .filter((v) => state.visitFilter === 'all' || v.visit_type === state.visitFilter)
        .sort((a, b) => (b.visit_date || '').localeCompare(a.visit_date || ''));

      const el = document.getElementById('visitList');
      if (list.length === 0) {
        el.innerHTML = `<div class="card empty-state">등록된 심방·통화 기록이 없습니다.</div>`;
      } else {
        el.innerHTML = list.map((v) => {
          const m = getMember(v.member_id);
          const isNew = unreadVisitIds.has(v.id);
          return `
            <div class="care-card ${isNew ? 'is-new' : ''}">
              <div class="care-card-top">
                <div class="care-who" data-open-member="${v.member_id}">
                  <span>${esc(m ? `${m.name} ${m.role}` : '성도')}</span>
                  ${isNew ? `<span class="badge new-tag">NEW</span>` : ''}
                  <span class="badge blue">${esc(v.visit_type)}</span>
                </div>
                <span class="care-date">${esc(v.visit_date)}</span>
              </div>
              <p class="care-text">${esc(v.content)}</p>
              <div class="care-card-foot">
                <span class="care-date">${v.followup_date ? `📌 후속 예정: ${esc(v.followup_date)}` : ''}</span>
                <button class="btn-mini ghost" type="button" data-edit-visit="${v.id}">수정</button>
              </div>
            </div>`;
        }).join('');
      }
    }
  }

  function renderMemberDetail(memberId) {
    const m = getMember(memberId);
    if (!m) return;
    state.currentDetailMemberId = memberId;

    document.getElementById('detailName').textContent = m.name;
    document.getElementById('detailRoleBadge').textContent = m.role;

    const tel = cleanPhone(m.phone);
    const mapUrl = m.address ? `https://map.naver.com/p/search/${encodeURIComponent(m.address)}` : '';

    // Last 8 Sundays dots
    const baseSun = latestWeekday(0);
    const recent8 = [];
    for (let i = 7; i >= 0; i--) {
      const d = shiftDate(baseSun, -7 * i);
      const present = state.attendance.some(
        (a) => a.service_date === d && a.service_type === '주일' && a.member_id === m.id && a.present
      );
      recent8.push({ date: d, present });
    }

    const mPrayers = state.prayers
      .filter((p) => p.member_id === m.id)
      .sort((a, b) => (b.created_date || '').localeCompare(a.created_date || ''));
    const mVisits = state.visitations
      .filter((v) => v.member_id === m.id)
      .sort((a, b) => (b.visit_date || '').localeCompare(a.visit_date || ''));

    // Family members
    const family = m.family_group
      ? state.members.filter((x) => x.id !== m.id && x.family_group === m.family_group)
      : [];

    document.getElementById('memberDetailBody').innerHTML = `
      <div class="detail-action-bar">
        <a class="detail-action-btn ${tel ? '' : 'disabled'}" href="${tel ? `tel:${esc(tel)}` : '#'}">
          <span>📞</span><span>전화 걸기</span>
        </a>
        <a class="detail-action-btn ${tel ? '' : 'disabled'}" href="${tel ? `sms:${esc(tel)}` : '#'}">
          <span>💬</span><span>문자 보내기</span>
        </a>
        <a class="detail-action-btn ${mapUrl ? '' : 'disabled'}" href="${mapUrl || '#'}" target="_blank" rel="noopener">
          <span>🗺️</span><span>주소 지도</span>
        </a>
      </div>

      <dl class="info-table">
        <div class="info-row"><dt>연락처</dt><dd>${esc(m.phone || '-')}</dd></div>
        <div class="info-row"><dt>생년월일</dt><dd>${esc(m.birth_date || '-')} ${m.is_lunar ? '(음력)' : ''}</dd></div>
        <div class="info-row"><dt>가족</dt><dd>${esc(m.family_group || '-')} ${m.family_relation ? `(${esc(m.family_relation)})` : ''}</dd></div>
        ${family.length ? `<div class="info-row"><dt>가족 구성</dt><dd>${family.map((f) => `<button class="btn-mini ghost" type="button" data-open-member="${f.id}">${esc(f.name)} (${esc(f.family_relation || f.role)})</button>`).join(' ')}</dd></div>` : ''}
        <div class="info-row"><dt>주소</dt><dd>${esc(m.address || '-')}</dd></div>
        <div class="info-row"><dt>세례·등록</dt><dd>${esc(m.baptism || '미기록')} · 등록 ${esc(m.registered_on || '-')}</dd></div>
        <div class="info-row"><dt>목양 메모</dt><dd>${esc(m.memo || '-')}</dd></div>
      </dl>

      <div class="detail-section-head">
        <h4>✅ 최근 8주 주일 출석</h4>
      </div>
      <div class="att-dots-wrap">
        ${recent8.map((r) => `
          <div class="att-dot-cell">
            <span class="att-dot ${r.present ? 'on' : 'off'}">${r.present ? '✓' : '·'}</span>
            <span>${formatShortDate(r.date)}</span>
          </div>`).join('')}
      </div>

      <div class="detail-section-head">
        <h4>🙏 기도제목 (${mPrayers.length})</h4>
        <button class="btn-mini primary" type="button" data-quick-prayer="${m.id}">+ 기도 추가</button>
      </div>
      <div class="stack-list">
        ${mPrayers.length === 0 ? `<div class="empty-state">등록된 기도제목이 없습니다.</div>` : mPrayers.map((p) => `
          <div class="radar-item">
            <div class="radar-info">
              <div class="radar-name">
                <span class="badge ${p.status === '응답됨' ? 'green' : 'amber'}">${esc(p.status)}</span>
                <span class="care-date">${esc(p.created_date)}</span>
              </div>
              <div class="radar-sub">${esc(p.content)}</div>
            </div>
            <button class="btn-mini ghost" type="button" data-toggle-prayer="${p.id}">
              ${p.status === '응답됨' ? '복귀' : '응답'}
            </button>
          </div>`).join('')}
      </div>

      <div class="detail-section-head">
        <h4>🏡 심방 · 통화 기록 (${mVisits.length})</h4>
        <button class="btn-mini primary" type="button" data-quick-visit="${m.id}">+ 심방 기록</button>
      </div>
      <div class="stack-list">
        ${mVisits.length === 0 ? `<div class="empty-state">등록된 심방 기록이 없습니다.</div>` : mVisits.map((v) => `
          <div class="radar-item">
            <div class="radar-info">
              <div class="radar-name">
                <span class="badge blue">${esc(v.visit_type)}</span>
                <span class="care-date">${esc(v.visit_date)}</span>
              </div>
              <div class="radar-sub">${esc(v.content)}</div>
            </div>
            <button class="btn-mini ghost" type="button" data-edit-visit="${v.id}">수정</button>
          </div>`).join('')}
      </div>
    `;
  }

  function renderSettingsState() {
    document.getElementById('setChurchName').value = state.churchName;
    const cfg = getSavedSbConfig();
    if (cfg) {
      document.getElementById('sbUrl').value = cfg.url || '';
      document.getElementById('sbKey').value = cfg.anonKey || '';
    }
    const connected = state.mode === 'cloud' && state.user;
    document.getElementById('cloudConnectedBox').classList.toggle('hidden', !connected);
    document.getElementById('cloudLoginForm').classList.toggle('hidden', connected);
    if (connected) {
      document.getElementById('cloudUserEmail').textContent = state.user.email || '로그인됨';
    }
    const hasPin = Boolean(localStorage.getItem(STORAGE_PIN_KEY));
    document.getElementById('btnClearPin').classList.toggle('hidden', !hasPin);
    document.getElementById('setPinInput').value = '';
    document.getElementById('setPinInput').placeholder = hasPin ? '새 PIN 4자리 (변경)' : '숫자 4자리';
  }

  function renderAll() {
    renderHeader();
    renderNewsBadges();
    renderHome();
    renderMembers();
    renderAttendance();
    renderCare();
    if (state.currentDetailMemberId && !document.getElementById('modalMemberDetail').classList.contains('hidden')) {
      renderMemberDetail(state.currentDetailMemberId);
    }
  }

  // ==================== Sheet / Modal Controls ====================
  function openSheet(id) {
    closeAllSheets();
    document.getElementById('modalBackdrop').classList.remove('hidden');
    document.getElementById(id).classList.remove('hidden');
  }

  function closeAllSheets() {
    document.getElementById('modalBackdrop').classList.add('hidden');
    document.querySelectorAll('.sheet').forEach((s) => s.classList.add('hidden'));
  }

  function switchTab(tabName) {
    state.activeTab = tabName;
    document.querySelectorAll('.tab-panel').forEach((p) => p.classList.remove('active'));
    document.getElementById(`tab-${tabName}`).classList.add('active');
    document.querySelectorAll('.nav-item').forEach((n) => n.classList.toggle('active', n.dataset.tab === tabName));
    window.scrollTo({ top: 0, behavior: 'instant' });
  }

  function populateMemberSelect(selectEl, includeCommunity, selectedId) {
    const members = activeMembersSorted();
    let html = includeCommunity ? `<option value="">⛪ 공동체 전체 (교회 기도제목)</option>` : '';
    html += members.map((m) => `<option value="${m.id}">${esc(m.name)} (${esc(m.role)})</option>`).join('');
    selectEl.innerHTML = html;
    if (selectedId) selectEl.value = selectedId;
  }

  function openMemberForm(memberId = null) {
    const familyGroups = Array.from(new Set(state.members.map((m) => m.family_group).filter(Boolean)));
    document.getElementById('familyGroupList').innerHTML = familyGroups.map((g) => `<option value="${esc(g)}">`).join('');

    const m = memberId ? getMember(memberId) : null;
    document.getElementById('memberFormTitle').textContent = m ? '성도 정보 수정' : '새 성도 등록';
    document.getElementById('mfId').value = m ? m.id : '';
    document.getElementById('mfName').value = m ? m.name : '';
    document.getElementById('mfRole').value = m ? m.role : '성도';
    document.getElementById('mfPhone').value = m ? (m.phone || '') : '';
    document.getElementById('mfBirth').value = m ? (m.birth_date || '') : '';
    document.getElementById('mfIsLunar').checked = Boolean(m && m.is_lunar);
    document.getElementById('mfIsNewcomer').checked = Boolean(m && m.is_newcomer);
    document.getElementById('mfIsActive').checked = m ? m.is_active !== false : true;
    document.getElementById('mfFamilyGroup').value = m ? (m.family_group || '') : '';
    document.getElementById('mfFamilyRel').value = m ? (m.family_relation || '') : '';
    document.getElementById('mfAddress').value = m ? (m.address || '') : '';
    document.getElementById('mfBaptism').value = m ? (m.baptism || '') : '';
    document.getElementById('mfRegDate').value = m ? (m.registered_on || '') : todayStr();
    document.getElementById('mfMemo').value = m ? (m.memo || '') : '';
    document.getElementById('btnDeleteMember').classList.toggle('hidden', !m);

    openSheet('modalMemberForm');
    setTimeout(() => document.getElementById('mfName').focus(), 100);
  }

  function openPrayerForm(prayerId = null, preselectMemberId = '') {
    const p = prayerId ? state.prayers.find((x) => x.id === prayerId) : null;
    populateMemberSelect(document.getElementById('pfMemberId'), true, p ? p.member_id : preselectMemberId);

    document.getElementById('prayerFormTitle').textContent = p ? '기도제목 수정' : '기도제목 등록';
    document.getElementById('pfId').value = p ? p.id : '';
    document.getElementById('pfContent').value = p ? p.content : '';
    document.getElementById('pfDate').value = p ? p.created_date : todayStr();
    document.getElementById('pfStatus').value = p ? p.status : '진행중';
    document.getElementById('pfAnswerNote').value = p ? (p.answer_note || '') : '';
    document.getElementById('pfAnswerNoteWrap').classList.toggle('hidden', (p ? p.status : '진행중') !== '응답됨');
    document.getElementById('btnDeletePrayer').classList.toggle('hidden', !p);

    openSheet('modalPrayerForm');
  }

  function openVisitForm(visitId = null, preselectMemberId = '') {
    if (activeMembersSorted().length === 0) {
      showToast('먼저 [성도] 탭에서 성도를 등록해 주세요');
      return;
    }
    const v = visitId ? state.visitations.find((x) => x.id === visitId) : null;
    populateMemberSelect(document.getElementById('vfMemberId'), false, v ? v.member_id : preselectMemberId);

    document.getElementById('visitFormTitle').textContent = v ? '심방 · 통화 수정' : '심방 · 통화 기록';
    document.getElementById('vfId').value = v ? v.id : '';
    document.getElementById('vfDate').value = v ? v.visit_date : todayStr();
    document.getElementById('vfType').value = v ? v.visit_type : '심방';
    document.getElementById('vfContent').value = v ? v.content : '';
    document.getElementById('vfFollowup').value = v ? (v.followup_date || '') : '';
    document.getElementById('btnDeleteVisit').classList.toggle('hidden', !v);

    openSheet('modalVisitForm');
  }

  function updateCopyPrayerPreview() {
    const mask = document.getElementById('chkMaskNames').checked;
    const open = state.prayers.filter((p) => p.status === '진행중');
    if (open.length === 0) {
      document.getElementById('prayerCopyPreview').value = '진행 중인 기도제목이 없습니다.';
      return;
    }
    const lines = [`[${state.churchName} 중보기도제목 - ${todayStr()}]`, ''];
    open.forEach((p, idx) => {
      const m = p.member_id ? getMember(p.member_id) : null;
      const who = m ? (mask ? `${maskName(m.name)} ${m.role}` : `${m.name} ${m.role}`) : '교회 공동체';
      lines.push(`${idx + 1}. (${who}) ${p.content}`);
    });
    document.getElementById('prayerCopyPreview').value = lines.join('\n');
  }

  // ==================== PIN Lock ====================
  function showPinLock() {
    state.pinBuffer = '';
    updatePinDots();
    const errEl = document.getElementById('pinErrorMsg');
    errEl.textContent = '4자리 비밀번호를 입력하세요';
    errEl.classList.remove('error');
    document.getElementById('pinLockOverlay').classList.remove('hidden');
  }

  function updatePinDots() {
    const dots = document.querySelectorAll('#pinDots span');
    dots.forEach((d, i) => d.classList.toggle('filled', i < state.pinBuffer.length));
  }

  function handlePinKey(key) {
    if (key === 'clear') {
      state.pinBuffer = '';
      updatePinDots();
      return;
    }
    if (key === 'back') {
      state.pinBuffer = state.pinBuffer.slice(0, -1);
      updatePinDots();
      return;
    }
    if (state.pinBuffer.length >= 4) return;
    state.pinBuffer += key;
    updatePinDots();

    if (state.pinBuffer.length === 4) {
      const savedPin = localStorage.getItem(STORAGE_PIN_KEY);
      if (state.pinBuffer === savedPin) {
        document.getElementById('pinLockOverlay').classList.add('hidden');
        state.pinBuffer = '';
      } else {
        const errEl = document.getElementById('pinErrorMsg');
        errEl.textContent = '비밀번호가 일치하지 않습니다';
        errEl.classList.add('error');
        setTimeout(() => {
          state.pinBuffer = '';
          updatePinDots();
        }, 350);
      }
    }
  }

  // ==================== Event Bindings ====================
  function bindEvents() {
    // Bottom Nav & Go-Tab shortcuts
    document.querySelectorAll('.nav-item').forEach((btn) => {
      btn.addEventListener('click', () => switchTab(btn.dataset.tab));
    });
    document.querySelectorAll('[data-go-tab]').forEach((btn) => {
      btn.addEventListener('click', () => switchTab(btn.dataset.goTab));
    });

    // Header actions
    document.getElementById('btnOpenSettings').addEventListener('click', () => {
      renderSettingsState();
      openSheet('modalSettings');
    });

    // New Activity Banner & Read-All buttons
    document.getElementById('btnNewsBannerGo').addEventListener('click', () => {
      const unreadP = getUnreadPrayers().length;
      const unreadV = getUnreadVisits().length;
      state.careSubTab = unreadP > 0 ? 'prayer' : (unreadV > 0 ? 'visit' : 'prayer');
      if (state.careSubTab === 'prayer') {
        state.prayerFilter = '진행중';
        document.querySelectorAll('#prayerFilterChips .chip').forEach((c) => c.classList.toggle('active', c.dataset.pfilter === '진행중'));
      }
      renderCare();
      switchTab('care');
    });
    document.getElementById('btnDismissNews').addEventListener('click', () => {
      markAllNewsSeen();
      showToast('새 소식을 모두 확인했습니다');
    });
    document.getElementById('btnMarkPrayersRead').addEventListener('click', () => {
      markPrayersSeen();
      showToast('새 기도제목을 확인했습니다');
    });
    document.getElementById('btnMarkVisitsRead').addEventListener('click', () => {
      markVisitsSeen();
      showToast('새 심방 기록을 확인했습니다');
    });
    document.getElementById('syncStatusPill').addEventListener('click', () => {
      renderSettingsState();
      openSheet('modalSettings');
    });
    document.getElementById('btnQuickLock').addEventListener('click', showPinLock);

    // Demo banner
    document.getElementById('btnBannerCloud').addEventListener('click', () => {
      renderSettingsState();
      openSheet('modalSettings');
    });
    document.getElementById('btnBannerClearDemo').addEventListener('click', () => {
      if (!confirm('체험용 예시 성도 데이터를 모두 지우고 빈 교적부로 시작할까요?')) return;
      state.members = [];
      state.attendance = [];
      state.prayers = [];
      state.visitations = [];
      state.isDemo = false;
      saveLocal();
      renderAll();
      showToast('예시 데이터를 지웠습니다. [성도] 탭에서 등록을 시작해 보세요!');
    });

    // Close modals
    document.getElementById('modalBackdrop').addEventListener('click', closeAllSheets);
    document.querySelectorAll('[data-close-sheet]').forEach((btn) => {
      btn.addEventListener('click', closeAllSheets);
    });

    // Global delegated clicks (member detail, attendance tap, prayer toggle, quick visit/prayer)
    document.addEventListener('click', (e) => {
      const openM = e.target.closest('[data-open-member]');
      if (openM) {
        renderMemberDetail(openM.dataset.openMember);
        openSheet('modalMemberDetail');
        return;
      }
      const attTile = e.target.closest('[data-att-member]');
      if (attTile) {
        toggleAttendance(attTile.dataset.attMember);
        return;
      }
      const toggleP = e.target.closest('[data-toggle-prayer]');
      if (toggleP) {
        togglePrayerAnswered(toggleP.dataset.togglePrayer);
        return;
      }
      const editP = e.target.closest('[data-edit-prayer]');
      if (editP) {
        openPrayerForm(editP.dataset.editPrayer);
        return;
      }
      const quickP = e.target.closest('[data-quick-prayer]');
      if (quickP) {
        openPrayerForm(null, quickP.dataset.quickPrayer);
        return;
      }
      const editV = e.target.closest('[data-edit-visit]');
      if (editV) {
        openVisitForm(editV.dataset.editVisit);
        return;
      }
      const quickV = e.target.closest('[data-quick-visit]');
      if (quickV) {
        openVisitForm(null, quickV.dataset.quickVisit);
        return;
      }
    });

    // Member search & filters
    const searchInput = document.getElementById('memberSearchInput');
    const clearSearchBtn = document.getElementById('btnClearSearch');
    searchInput.addEventListener('input', () => {
      state.memberSearch = searchInput.value;
      clearSearchBtn.classList.toggle('hidden', !state.memberSearch);
      renderMembers();
    });
    clearSearchBtn.addEventListener('click', () => {
      state.memberSearch = '';
      searchInput.value = '';
      clearSearchBtn.classList.add('hidden');
      renderMembers();
    });
    document.getElementById('memberFilterChips').addEventListener('click', (e) => {
      const chip = e.target.closest('.chip');
      if (!chip) return;
      state.memberFilter = chip.dataset.filter;
      document.querySelectorAll('#memberFilterChips .chip').forEach((c) => c.classList.toggle('active', c === chip));
      renderMembers();
    });

    // Add / Edit Member
    document.getElementById('fabAddMember').addEventListener('click', () => openMemberForm());
    document.getElementById('btnAddMemberInline').addEventListener('click', () => openMemberForm());
    document.getElementById('btnEditCurrentMember').addEventListener('click', () => {
      if (state.currentDetailMemberId) openMemberForm(state.currentDetailMemberId);
    });

    document.getElementById('memberForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const id = document.getElementById('mfId').value || uuid();
      const member = {
        id,
        name: document.getElementById('mfName').value.trim(),
        role: document.getElementById('mfRole').value,
        phone: document.getElementById('mfPhone').value.trim(),
        birth_date: document.getElementById('mfBirth').value,
        is_lunar: document.getElementById('mfIsLunar').checked,
        is_newcomer: document.getElementById('mfIsNewcomer').checked,
        is_active: document.getElementById('mfIsActive').checked,
        family_group: document.getElementById('mfFamilyGroup').value.trim(),
        family_relation: document.getElementById('mfFamilyRel').value.trim(),
        address: document.getElementById('mfAddress').value.trim(),
        baptism: document.getElementById('mfBaptism').value,
        registered_on: document.getElementById('mfRegDate').value,
        memo: document.getElementById('mfMemo').value.trim()
      };
      if (!member.name) return;
      state.isDemo = false;
      closeAllSheets();
      await upsertMember(member);
    });

    document.getElementById('btnDeleteMember').addEventListener('click', async () => {
      const id = document.getElementById('mfId').value;
      const m = getMember(id);
      if (!m) return;
      if (!confirm(`${m.name} 성도의 모든 정보(출석·기도·심방 포함)를 삭제할까요?`)) return;
      closeAllSheets();
      await deleteMember(id);
    });

    // Attendance Controls
    document.getElementById('segSunday').addEventListener('click', () => {
      state.attServiceType = '주일';
      state.attDate = latestWeekday(0);
      renderAttendance();
    });
    document.getElementById('segWednesday').addEventListener('click', () => {
      state.attServiceType = '수요';
      state.attDate = latestWeekday(3);
      renderAttendance();
    });
    document.getElementById('btnPrevWeek').addEventListener('click', () => {
      state.attDate = shiftDate(state.attDate, -7);
      renderAttendance();
    });
    document.getElementById('btnNextWeek').addEventListener('click', () => {
      state.attDate = shiftDate(state.attDate, 7);
      renderAttendance();
    });
    document.getElementById('attDatePicker').addEventListener('change', (e) => {
      if (e.target.value) {
        state.attDate = e.target.value;
        renderAttendance();
      }
    });
    document.getElementById('btnToggleUnchecked').addEventListener('click', () => {
      state.attOnlyUnchecked = !state.attOnlyUnchecked;
      renderAttendance();
    });
    document.getElementById('btnToggleTrend').addEventListener('click', () => {
      state.attShowTrend = !state.attShowTrend;
      renderAttendance();
    });

    // Care Tab Controls
    document.getElementById('segCarePrayer').addEventListener('click', () => {
      state.careSubTab = 'prayer';
      renderCare();
    });
    document.getElementById('segCareVisit').addEventListener('click', () => {
      state.careSubTab = 'visit';
      renderCare();
    });
    document.getElementById('prayerFilterChips').addEventListener('click', (e) => {
      const chip = e.target.closest('.chip');
      if (!chip) return;
      state.prayerFilter = chip.dataset.pfilter;
      document.querySelectorAll('#prayerFilterChips .chip').forEach((c) => c.classList.toggle('active', c === chip));
      renderCare();
    });
    document.getElementById('visitFilterChips').addEventListener('click', (e) => {
      const chip = e.target.closest('.chip');
      if (!chip) return;
      state.visitFilter = chip.dataset.vfilter;
      document.querySelectorAll('#visitFilterChips .chip').forEach((c) => c.classList.toggle('active', c === chip));
      renderCare();
    });

    document.getElementById('btnAddPrayer').addEventListener('click', () => openPrayerForm());
    document.getElementById('btnAddVisit').addEventListener('click', () => openVisitForm());
    document.getElementById('btnHomeAddVisit').addEventListener('click', () => openVisitForm());

    // Prayer Form
    document.getElementById('pfStatus').addEventListener('change', (e) => {
      document.getElementById('pfAnswerNoteWrap').classList.toggle('hidden', e.target.value !== '응답됨');
    });
    document.getElementById('prayerForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const status = document.getElementById('pfStatus').value;
      const prayer = {
        id: document.getElementById('pfId').value || uuid(),
        member_id: document.getElementById('pfMemberId').value || '',
        content: document.getElementById('pfContent').value.trim(),
        created_date: document.getElementById('pfDate').value || todayStr(),
        status,
        answered_date: status === '응답됨' ? todayStr() : '',
        answer_note: status === '응답됨' ? document.getElementById('pfAnswerNote').value.trim() : ''
      };
      if (!prayer.content) return;
      closeAllSheets();
      await upsertPrayer(prayer);
    });
    document.getElementById('btnDeletePrayer').addEventListener('click', async () => {
      const id = document.getElementById('pfId').value;
      if (!id || !confirm('이 기도제목을 삭제할까요?')) return;
      closeAllSheets();
      await deletePrayer(id);
    });

    // Copy Prayers Modal
    document.getElementById('btnCopyPrayers').addEventListener('click', () => {
      updateCopyPrayerPreview();
      openSheet('modalCopyPrayers');
    });
    document.getElementById('chkMaskNames').addEventListener('change', updateCopyPrayerPreview);
    document.getElementById('btnDoCopyPrayers').addEventListener('click', async () => {
      const text = document.getElementById('prayerCopyPreview').value;
      try {
        await navigator.clipboard.writeText(text);
        showToast('기도제목 목록을 복사했습니다 📋');
        closeAllSheets();
      } catch {
        document.getElementById('prayerCopyPreview').select();
        document.execCommand('copy');
        showToast('기도제목 목록을 복사했습니다 📋');
      }
    });

    // Visit Form
    document.getElementById('visitForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const visit = {
        id: document.getElementById('vfId').value || uuid(),
        member_id: document.getElementById('vfMemberId').value,
        visit_date: document.getElementById('vfDate').value || todayStr(),
        visit_type: document.getElementById('vfType').value,
        content: document.getElementById('vfContent').value.trim(),
        followup_date: document.getElementById('vfFollowup').value || ''
      };
      if (!visit.member_id || !visit.content) return;
      closeAllSheets();
      await upsertVisit(visit);
    });
    document.getElementById('btnDeleteVisit').addEventListener('click', async () => {
      const id = document.getElementById('vfId').value;
      if (!id || !confirm('이 심방 기록을 삭제할까요?')) return;
      closeAllSheets();
      await deleteVisit(id);
    });

    // Settings: Church Name
    document.getElementById('btnSaveChurchName').addEventListener('click', async () => {
      const name = document.getElementById('setChurchName').value.trim();
      if (!name) return;
      state.churchName = name;
      if (state.mode === 'cloud' && state.supabase) {
        await state.supabase.from('church_settings').upsert({ id: 1, church_name: name });
      } else {
        saveLocal();
      }
      renderHeader();
      showToast(`교회 이름을 "${name}"(으)로 저장했습니다`);
    });

    // Settings: Cloud Login
    document.getElementById('cloudLoginForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      if (!window.supabase) {
        showToast('인터넷 연결 후 클라우드 동기화를 사용할 수 있습니다');
        return;
      }
      const cfg = getSavedSbConfig() || {};
      const url = document.getElementById('sbUrl').value.trim() || cfg.url || '';
      const anonKey = document.getElementById('sbKey').value.trim() || cfg.anonKey || '';
      const email = document.getElementById('sbEmail').value.trim();
      const password = document.getElementById('sbPassword').value;

      if (!url || !anonKey || !email || !password) {
        showToast('URL, Key, 이메일, 비밀번호를 모두 입력해 주세요');
        return;
      }

      const btn = document.getElementById('btnCloudLogin');
      btn.disabled = true;
      btn.textContent = '연결 중...';
      try {
        await signInCloudWithCredentials(url, anonKey, email, password);
        renderSettingsState();
        showToast('클라우드 실시간 동기화가 연결되었습니다 ☁️');
      } catch (err) {
        showToast(`로그인 실패: ${err.message}`);
      } finally {
        btn.disabled = false;
        btn.textContent = '클라우드 연결 및 로그인';
      }
    });

    // Auth Gate Login (for hosted mobile PWA)
    document.getElementById('authGateForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const errEl = document.getElementById('gateErrorMsg');
      errEl.classList.add('hidden');
      if (!window.supabase) {
        errEl.textContent = '인터넷 연결을 확인한 뒤 다시 시도해 주세요.';
        errEl.classList.remove('hidden');
        return;
      }
      const cfg = getSavedSbConfig() || { url: DEFAULT_SB_URL, anonKey: DEFAULT_SB_KEY };
      const email = document.getElementById('gateEmail').value.trim();
      const password = document.getElementById('gatePassword').value;
      const btn = document.getElementById('btnGateSubmit');
      btn.disabled = true;
      btn.textContent = '로그인 중...';
      try {
        await signInCloudWithCredentials(cfg.url, cfg.anonKey, email, password);
        document.getElementById('gatePassword').value = '';
        renderSettingsState();
        showToast('진주동부성결교회 목양수첩에 연결되었습니다 ☁️');
      } catch (err) {
        errEl.textContent = err.message === 'Invalid login credentials'
          ? '이메일 또는 비밀번호가 올바르지 않습니다.'
          : err.message;
        errEl.classList.remove('hidden');
      } finally {
        btn.disabled = false;
        btn.textContent = '로그인';
      }
    });

    document.getElementById('btnCloudRefresh').addEventListener('click', async () => {
      try {
        await loadFromCloud();
        showToast('클라우드에서 최신 데이터를 불러왔습니다');
      } catch (err) {
        showToast(`불러오기 실패: ${err.message}`);
      }
    });

    document.getElementById('btnMigrateToCloud').addEventListener('click', async () => {
      if (state.mode !== 'cloud' || !state.supabase) return;
      const raw = localStorage.getItem(STORAGE_DATA_KEY);
      if (!raw) { showToast('올릴 로컬 데이터가 없습니다'); return; }
      const local = JSON.parse(raw);
      if (!local.members || local.members.length === 0) {
        showToast('올릴 로컬 성도 데이터가 없습니다');
        return;
      }
      if (!confirm(`이 기기에 저장된 성도 ${local.members.length}명과 기록을 클라우드로 올릴까요?`)) return;
      try {
        if (local.members.length) {
          const { error } = await state.supabase.from('members').upsert(local.members);
          if (error) throw error;
        }
        if (local.attendance && local.attendance.length) {
          const { error } = await state.supabase
            .from('attendance')
            .upsert(local.attendance, { onConflict: 'service_date,service_type,member_id' });
          if (error) throw error;
        }
        if (local.prayers && local.prayers.length) {
          const cleanP = local.prayers.map((p) => ({ ...p, member_id: p.member_id || null }));
          const { error } = await state.supabase.from('prayers').upsert(cleanP);
          if (error) throw error;
        }
        if (local.visitations && local.visitations.length) {
          const { error } = await state.supabase.from('visitations').upsert(local.visitations);
          if (error) throw error;
        }
        await loadFromCloud();
        showToast('로컬 데이터를 클라우드로 모두 올렸습니다 ☁️');
      } catch (err) {
        showToast(`업로드 오류: ${err.message}`);
      }
    });

    document.getElementById('btnCloudLogout').addEventListener('click', async () => {
      if (state.supabase) {
        await state.supabase.auth.signOut();
        if (state.realtimeChannel) state.supabase.removeChannel(state.realtimeChannel);
      }
      state.mode = 'local';
      state.user = null;
      state.realtimeChannel = null;
      if (IS_HOSTED) {
        state.members = [];
        state.attendance = [];
        state.prayers = [];
        state.visitations = [];
        closeAllSheets();
        document.getElementById('authGateOverlay').classList.remove('hidden');
        renderAll();
        showToast('로그아웃되었습니다');
      } else {
        loadLocal();
        renderAll();
        renderSettingsState();
        showToast('로그아웃하여 로컬 모드로 전환했습니다');
      }
    });

    // Settings: PIN Lock
    document.getElementById('btnSavePin').addEventListener('click', () => {
      const pin = document.getElementById('setPinInput').value.trim();
      if (!/^\d{4}$/.test(pin)) {
        showToast('숫자 4자리를 입력해 주세요');
        return;
      }
      localStorage.setItem(STORAGE_PIN_KEY, pin);
      renderHeader();
      renderSettingsState();
      showToast('4자리 화면 잠금을 설정했습니다 🔒');
    });
    document.getElementById('btnClearPin').addEventListener('click', () => {
      if (!confirm('화면 잠금을 해제할까요?')) return;
      localStorage.removeItem(STORAGE_PIN_KEY);
      renderHeader();
      renderSettingsState();
      showToast('화면 잠금을 해제했습니다');
    });

    // PIN Keypad
    document.querySelector('.pin-pad').addEventListener('click', (e) => {
      const btn = e.target.closest('button[data-pin]');
      if (btn) handlePinKey(btn.dataset.pin);
    });

    // Backup & Restore
    document.getElementById('btnExportJson').addEventListener('click', () => {
      const data = {
        exportedAt: new Date().toISOString(),
        churchName: state.churchName,
        members: state.members,
        attendance: state.attendance,
        prayers: state.prayers,
        visitations: state.visitations
      };
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `목양수첩_백업_${todayStr()}.json`;
      a.click();
      URL.revokeObjectURL(url);
      showToast('백업 파일(JSON)을 저장했습니다 💾');
    });

    document.getElementById('inputImportJson').addEventListener('change', (e) => {
      const file = e.target.files[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = async () => {
        try {
          const parsed = JSON.parse(reader.result);
          if (!Array.isArray(parsed.members)) throw new Error('유효한 백업 파일이 아닙니다');
          if (!confirm(`성도 ${parsed.members.length}명의 백업 데이터를 복원할까요?`)) return;

          state.churchName = parsed.churchName || state.churchName;
          state.isDemo = false;
          state.members = parsed.members || [];
          state.attendance = parsed.attendance || [];
          state.prayers = parsed.prayers || [];
          state.visitations = parsed.visitations || [];

          if (state.mode === 'local') {
            saveLocal();
          } else if (state.supabase) {
            if (state.members.length) await state.supabase.from('members').upsert(state.members);
            if (state.attendance.length) await state.supabase.from('attendance').upsert(state.attendance, { onConflict: 'service_date,service_type,member_id' });
            if (state.prayers.length) await state.supabase.from('prayers').upsert(state.prayers.map((p) => ({ ...p, member_id: p.member_id || null })));
            if (state.visitations.length) await state.supabase.from('visitations').upsert(state.visitations);
          }
          renderAll();
          closeAllSheets();
          showToast('백업 데이터를 복원했습니다');
        } catch (err) {
          showToast(`복원 실패: ${err.message}`);
        }
        e.target.value = '';
      };
      reader.readAsText(file);
    });

    document.getElementById('btnLoadDemo').addEventListener('click', () => {
      if (state.mode === 'cloud') {
        showToast('클라우드 연결 중에는 예시 데이터를 넣을 수 없습니다');
        return;
      }
      if (!confirm('체험용 예시 성도 6명 데이터를 불러올까요? (현재 로컬 데이터는 교체됩니다)')) return;
      Object.assign(state, createDemoData());
      saveLocal();
      renderAll();
      closeAllSheets();
      showToast('예시 데이터를 불러왔습니다');
    });

    document.getElementById('btnResetLocal').addEventListener('click', () => {
      if (!confirm('이 기기의 로컬 데이터를 모두 비울까요? (클라우드 데이터는 유지됩니다)')) return;
      state.members = [];
      state.attendance = [];
      state.prayers = [];
      state.visitations = [];
      state.isDemo = false;
      saveLocal();
      renderAll();
      closeAllSheets();
      showToast('로컬 데이터를 초기화했습니다');
    });
  }

  // ==================== Boot ====================
  async function boot() {
    if (!IS_HOSTED) {
      loadLocal();
      ensureSeenTimestampsInitialized();
    }
    bindEvents();
    renderAll();

    if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
      navigator.serviceWorker.register('./sw.js').catch(() => {});
    }

    const connected = await initCloudIfConfigured();
    if (IS_HOSTED && !connected) {
      document.getElementById('authGateOverlay').classList.remove('hidden');
    } else if (localStorage.getItem(STORAGE_PIN_KEY)) {
      showPinLock();
    }
    renderAll();
  }

  document.addEventListener('DOMContentLoaded', boot);
})();
