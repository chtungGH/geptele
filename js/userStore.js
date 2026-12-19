// gept-local-test/js/userStore.js
const UserStore = (() => {
  const ACTIVE_ID_KEY = 'boshen_active_user_id';
  const LEGACY_KEY = 'boshen_license_key';
  const PROFILE_PREFIX = 'boshen_profile_';
  const RULES_CACHE_KEY = 'boshen_game_rules_cache_v2';
  const THEME_KEY = 'boshen_active_theme';
  const FONT_SCALE_KEY = 'boshen_font_scale';
  const DEFAULT_THEME = 'academy';
  const DEFAULT_FONT_SCALE = 'standard';
  const listeners = new Set();

  // 預設積點與商城規則（離線或尚未從 Google Sheets 同步時的保底值）
  const DEFAULT_RULES = {
    vocab_per_correct: 5,
    cloze_per_correct: 5,
    sentences_per_correct: 5,
    reading_elem1_per_correct: 5,
    reading_elem2_per_correct: 10,
    reading_elem3_per_correct: 15,
    daily_checkin_bonus: 10,
    streak_point_cap: 100,
    hearts_per_correct: 5,
    hearts_milestone_every: 10,
    hearts_milestone_bonus: 10,
    hearts_daily_max_runs: 3,
    daily_quiz_point_cap: 150,
    daily_game_point_cap: 60,
    daily_coop_point_cap: 50,
    daily_cheer_point_cap: 10,
    daily_total_point_cap: 250,
    gacha_single_cost: 50,
    gacha_pack_cost: 140,
    gacha_pack_size: 3,
    archive_single_cost: 75,
    archive_pack_cost: 210,
    card_recycle_points: 25,
    secret_card_unlock_count: 12,
    secret_card_weight: 5,
    skin_tier1_cost: 300,
    skin_tier2_cost: 500
  };

  function getTaipeiDateKey(ts = Date.now()) {
    return new Date(Number(ts) + 8 * 60 * 60 * 1000).toISOString().slice(0, 10);
  }

  function createEmptyDailyQuota(dateKey = getTaipeiDateKey()) {
    return {
      date: dateKey,
      quiz: 0,
      game: 0,
      coop: 0,
      cheer: 0,
      checkin: 0,
      total: 0,
      heartsRuns: 0
    };
  }

  function normalizeDailyQuota(rawQuota) {
    const today = getTaipeiDateKey();
    if (!rawQuota || typeof rawQuota !== 'object' || rawQuota.date !== today) {
      return createEmptyDailyQuota(today);
    }
    return {
      date: today,
      quiz: Math.max(0, Number(rawQuota.quiz || 0)),
      game: Math.max(0, Number(rawQuota.game || 0)),
      coop: Math.max(0, Number(rawQuota.coop || 0)),
      cheer: Math.max(0, Number(rawQuota.cheer || 0)),
      checkin: Math.max(0, Number(rawQuota.checkin || 0)),
      total: Math.max(0, Number(rawQuota.total || 0)),
      heartsRuns: Math.max(0, Number(rawQuota.heartsRuns || 0))
    };
  }

  function mergeDailyQuota(a, b) {
    const qa = normalizeDailyQuota(a);
    const qb = normalizeDailyQuota(b);
    return {
      date: qa.date,
      quiz: Math.max(qa.quiz, qb.quiz),
      game: Math.max(qa.game, qb.game),
      coop: Math.max(qa.coop, qb.coop),
      cheer: Math.max(qa.cheer, qb.cheer),
      checkin: Math.max(qa.checkin, qb.checkin),
      total: Math.max(qa.total, qb.total),
      heartsRuns: Math.max(qa.heartsRuns, qb.heartsRuns)
    };
  }

  let dbRefFactory = null;
  let dbOps = null;
  let activeFirebaseUnsub = null;
  let rulesFirebaseUnsub = null;
  let firebaseSyncPromise = null;
  let syncedUserId = null;
  let updateQueue = Promise.resolve();

  function readCachedRules() {
    const raw = localStorage.getItem(RULES_CACHE_KEY);
    if (!raw) return { ...DEFAULT_RULES };
    try {
      return { ...DEFAULT_RULES, ...JSON.parse(raw) };
    } catch {
      return { ...DEFAULT_RULES };
    }
  }

  let gameRules = readCachedRules();

  function normalizeTheme(themeId) {
    const clean = String(themeId || '').trim();
    if (!clean) return DEFAULT_THEME;
    if (typeof window !== 'undefined' && window.ThemeManager && typeof window.ThemeManager.isValidTheme === 'function') {
      return window.ThemeManager.isValidTheme(clean) ? clean : DEFAULT_THEME;
    }
    return clean;
  }

  function readCachedTheme() {
    return normalizeTheme(localStorage.getItem(THEME_KEY) || DEFAULT_THEME);
  }

  const defaultQuestionStats = () => ({
    vocabulary: 0,
    sentences: 0,
    cloze: 0,
    reading: 0
  });

  const defaultProfile = (userId) => ({
    userId,
    name: userId === 'GUEST' ? '訪客學員' : userId,
    points: 150,
    streakPoints: 0,
    dailyQuota: createEmptyDailyQuota(),
    cardsResetAppliedAt: 0,
    theme: readCachedTheme(),
    cards: {},
    practiceStats: {
      vocabulary: 0,
      reading: 0,
      cloze: 0,
      clozeReading: 0,
      sentences: 0,
      totalCount: 0
    },
    questionStats: defaultQuestionStats(),
    updatedAt: 0
  });

  const initialId = String(
    localStorage.getItem(ACTIVE_ID_KEY) ||
    localStorage.getItem(LEGACY_KEY) ||
    '50TEST'
  ).trim().toUpperCase();

  function isLocalOnlyUser(uid) {
    return uid === 'GUEST' || uid === '50TEST';
  }

  function getStorageKey(uid = state.userId) {
    return `${PROFILE_PREFIX}${uid}`;
  }

  function normalizeProfile(uid, rawObj = {}) {
    const base = defaultProfile(uid);
    return {
      ...base,
      ...rawObj,
      theme: normalizeTheme(rawObj?.theme || base.theme),
      streakPoints: Number(rawObj?.streakPoints || 0),
      dailyQuota: normalizeDailyQuota(rawObj?.dailyQuota),
      cardsResetAppliedAt: Number(rawObj?.cardsResetAppliedAt || 0),
      practiceStats: {
        ...base.practiceStats,
        ...(rawObj?.practiceStats || {})
      },
      questionStats: {
        ...base.questionStats,
        ...(rawObj?.questionStats || {})
      }
    };
  }

  function readFromLocal(uid) {
    const raw = localStorage.getItem(getStorageKey(uid));
    if (!raw) return null;
    try {
      return normalizeProfile(uid, JSON.parse(raw));
    } catch {
      return null;
    }
  }

  function saveToLocal(uid, profileData) {
    localStorage.setItem(getStorageKey(uid), JSON.stringify(profileData));
    if (uid === state.userId && profileData?.theme) {
      localStorage.setItem(THEME_KEY, normalizeTheme(profileData.theme));
    }
  }

  let state = {
    userId: initialId,
    profile: readFromLocal(initialId) || defaultProfile(initialId)
  };
  localStorage.setItem(ACTIVE_ID_KEY, initialId);
  localStorage.setItem(LEGACY_KEY, initialId);
  localStorage.setItem(THEME_KEY, normalizeTheme(state.profile.theme));

  function getTheme() {
    return normalizeTheme(state.profile?.theme || localStorage.getItem(THEME_KEY) || DEFAULT_THEME);
  }

  function syncThemeToDOM(themeId = getTheme()) {
    const safeTheme = normalizeTheme(themeId);
    if (typeof document !== 'undefined' && document.documentElement) {
      if (document.documentElement.dataset.theme !== safeTheme) {
        document.documentElement.dataset.theme = safeTheme;
      }
    }
    if (typeof window !== 'undefined' && typeof window.applyTheme === 'function') {
      window.applyTheme(safeTheme, document);
    }
  }

  function getState() {
    return {
      userId: state.userId,
      profile: structuredClone(state.profile),
      rules: { ...gameRules }
    };
  }

  // 取得單一規則數值（例如 UserStore.getRule('streak_point_cap') -> 200）
  function getRule(ruleKey, fallbackValue) {
    if (ruleKey in gameRules && typeof gameRules[ruleKey] === 'number' && !Number.isNaN(gameRules[ruleKey])) {
      return gameRules[ruleKey];
    }
    return fallbackValue !== undefined ? fallbackValue : (DEFAULT_RULES[ruleKey] || 0);
  }

  function getAllRules() {
    return { ...gameRules };
  }

  // 依模組與等級計算本次練習應得點數
  // options.level 支援 'elem1' | 'elem2' | 'elem3'
  function calcPracticePoints(moduleName, correctCount, options = {}) {
    const count = Math.max(0, Number(correctCount) || 0);
    if (count === 0) return 0;

    if (options.isHeartsMode) {
      return calcHeartsPoints(count).total;
    }

    let ruleKey = `${moduleName}_per_correct`;
    if (moduleName === 'vocabulary') {
      ruleKey = 'vocab_per_correct';
    } else if ((moduleName === 'reading' || moduleName === 'clozeReading') && options.level) {
      const lvl = String(options.level).trim().toLowerCase();
      ruleKey = `reading_${lvl}_per_correct`;
    }

    return count * getRule(ruleKey, 5);
  }

  // 三愛心無限闖關（方案 B）計分：每題 +5，每滿 10 題加碼 +10，單場封頂 100
  function calcHeartsPoints(correctCount) {
    const count = Math.max(0, Number(correctCount) || 0);
    const perCorrect = Math.max(1, Number(getRule('hearts_per_correct', 5)) || 5);
    const milestoneEvery = Math.max(1, Number(getRule('hearts_milestone_every', 10)) || 10);
    const milestoneBonus = Math.max(0, Number(getRule('hearts_milestone_bonus', 10)) || 10);
    const runCap = Math.max(1, Number(getRule('streak_point_cap', 100)) || 100);
    const base = count * perCorrect;
    const milestones = Math.floor(count / milestoneEvery);
    const bonus = milestones * milestoneBonus;
    const rawTotal = base + bonus;
    const total = Math.min(runCap, rawTotal);
    return {
      total,
      rawTotal,
      base,
      bonus,
      milestones,
      runCap,
      cappedByRun: rawTotal > runCap
    };
  }

  function getChannelCap(channel) {
    if (channel === 'quiz') return Math.max(0, Number(getRule('daily_quiz_point_cap', 150)) || 150);
    if (channel === 'game') return Math.max(0, Number(getRule('daily_game_point_cap', 60)) || 60);
    if (channel === 'coop') return Math.max(0, Number(getRule('daily_coop_point_cap', 50)) || 50);
    if (channel === 'cheer') return Math.max(0, Number(getRule('daily_cheer_point_cap', 10)) || 10);
    if (channel === 'checkin') return Math.max(0, Number(getRule('daily_checkin_bonus', 10)) || 10);
    return Infinity;
  }

  function getDailyQuotaStatus(profileOverride = null) {
    const p = profileOverride || state.profile || {};
    const q = normalizeDailyQuota(p.dailyQuota);
    const totalCap = Math.max(0, Number(getRule('daily_total_point_cap', 250)) || 250);
    const quizCap = getChannelCap('quiz');
    const gameCap = getChannelCap('game');
    const coopCap = getChannelCap('coop');
    const cheerCap = getChannelCap('cheer');
    const heartsMaxRuns = Math.max(1, Number(getRule('hearts_daily_max_runs', 3)) || 3);
    return {
      date: q.date,
      used: q,
      caps: {
        quiz: quizCap,
        game: gameCap,
        coop: coopCap,
        cheer: cheerCap,
        total: totalCap,
        heartsRuns: heartsMaxRuns
      },
      remaining: {
        quiz: Math.max(0, Math.min(quizCap - q.quiz, totalCap - q.total)),
        game: Math.max(0, Math.min(gameCap - q.game, totalCap - q.total)),
        coop: Math.max(0, Math.min(coopCap - q.coop, totalCap - q.total)),
        cheer: Math.max(0, Math.min(cheerCap - q.cheer, totalCap - q.total)),
        total: Math.max(0, totalCap - q.total),
        heartsRuns: Math.max(0, heartsMaxRuns - q.heartsRuns)
      }
    };
  }

  function refreshDOM() {
    const { userId, profile } = getState();
    const totalCards = Object.values(profile.cards || {}).reduce((sum, n) => sum + Number(n || 0), 0);
    const uniqueCards = Object.values(profile.cards || {}).filter((n) => Number(n || 0) > 0).length;

    const map = {
      'user.id': userId,
      'user.name': profile.name,
      'user.points': profile.points ?? 0,
      'user.totalCards': totalCards,
      'user.uniqueCards': uniqueCards,
      'user.totalPractice': profile.practiceStats?.totalCount || 0,
      'rule.gachaCost': getRule('gacha_pack_cost', 140)
    };

    document.querySelectorAll('[data-bind]').forEach((el) => {
      const key = el.getAttribute('data-bind');
      if (key in map) {
        el.textContent = map[key];
      }
    });

    if (typeof window.__setTopBarStatus === 'function') {
      const displayName = String(profile.name || '').trim() || (userId === '50TEST' ? '試用學員' : userId);
      window.__setTopBarStatus({
        id: userId,
        displayName,
        avatarUrl: profile.avatarUrl || profile.avatar || '',
        points: Number(profile.points ?? 0),
        uniqueCards,
        totalCards,
        practiceCount: Number(profile.practiceStats?.totalCount || 0)
      });
    }

    if (typeof document !== 'undefined' && document.documentElement) {
      const targetTheme = normalizeTheme(profile.theme);
      if (document.documentElement.dataset.theme !== targetTheme) {
        syncThemeToDOM(targetTheme);
      }
      const targetFont = getFontScale();
      if (document.documentElement.dataset.fontScale !== targetFont) {
        document.documentElement.dataset.fontScale = targetFont;
      }
    }
  }

  function emit(eventName, payload = null) {
    const snapshot = getState();
    refreshDOM();
    listeners.forEach((cb) => {
      try {
        cb(eventName, snapshot, payload);
      } catch (err) {
        console.error('[UserStore] listener error:', err);
      }
    });
  }

  // 掛載 Firebase game_config/rules 即時監聽（試算表同步後前端自動套用新費率）
  function attachGameRulesListener() {
    if (!dbRefFactory || !dbOps) return;

    if (typeof rulesFirebaseUnsub === 'function') {
      rulesFirebaseUnsub();
      rulesFirebaseUnsub = null;
    }

    const rulesRef = dbRefFactory('game_config/rules');
    rulesFirebaseUnsub = dbOps.onValue(rulesRef, (snapshot) => {
      if (!snapshot.exists()) return;
      const raw = snapshot.val() || {};
      const nextRules = { ...DEFAULT_RULES };

      Object.keys(raw).forEach((k) => {
        const item = raw[k];
        const pts = typeof item === 'number' ? item : Number(item?.points);
        if (!Number.isNaN(pts)) {
          nextRules[k] = pts;
        }
      });

      gameRules = nextRules;
      localStorage.setItem(RULES_CACHE_KEY, JSON.stringify(gameRules));
      emit('rules:updated', { rules: { ...gameRules } });
    });
  }

  // 支援 Modular SDK ({ db, ref, get, set, onValue }) 或 Compat SDK ({ compatDb })
  function initFirebase(config = {}) {
    if (config.compatDb) {
      const cdb = config.compatDb;
      dbRefFactory = (path) => cdb.ref(path);
      dbOps = {
        get: (r) => r.once('value'),
        set: (r, val) => r.set(val),
        onValue: (r, cb) => {
          const handler = (snap) => cb(snap);
          r.on('value', handler);
          return () => r.off('value', handler);
        }
      };
    } else if (config.db && config.ref && config.get && config.set && config.onValue) {
      dbRefFactory = (path) => config.ref(config.db, path);
      dbOps = {
        get: config.get,
        set: config.set,
        onValue: config.onValue
      };
    } else {
      console.warn('[UserStore] initFirebase 缺少必要參數');
      return Promise.resolve(getState());
    }

    attachGameRulesListener();
    return switchUser(state.userId);
  }

  // 自動偵測全域 firebase compat 實例（各模組載入 firebase-database-compat 後自動接軌）
  function tryAutoBindCompatFirebase(skipInitialSwitch = false) {
    if (dbRefFactory && dbOps) return true;
    if (typeof window !== 'undefined' && window.firebase && typeof window.firebase.database === 'function') {
      try {
        if (!window.firebase.apps.length) {
          window.firebase.initializeApp({
            databaseURL: 'https://chtreadingcompre-default-rtdb.firebaseio.com/'
          });
        }
        const cdb = window.firebase.database();
        if (skipInitialSwitch) {
          dbRefFactory = (path) => cdb.ref(path);
          dbOps = {
            get: (r) => r.once('value'),
            set: (r, val) => r.set(val),
            onValue: (r, cb) => {
              const handler = (snap) => cb(snap);
              r.on('value', handler);
              return () => r.off('value', handler);
            }
          };
          attachGameRulesListener();
        } else {
          initFirebase({ compatDb: cdb });
        }
        return true;
      } catch (err) {
        console.error('[UserStore] Auto-bind Firebase failed:', err);
      }
    }
    return false;
  }

  // 確保在寫入雲端前，已完成目前帳號的首次 Firebase 同步（避免尚未讀雲端就被本地預設值覆蓋）
  async function ensureFirebaseSynced() {
    const bound = tryAutoBindCompatFirebase();
    if (!bound || !dbRefFactory || !dbOps || isLocalOnlyUser(state.userId)) return;
    if (firebaseSyncPromise) {
      await firebaseSyncPromise;
    } else if (syncedUserId !== state.userId) {
      await switchUser(state.userId);
    }
  }

  function seedProfileFromLicense(targetProfile, licVal = {}) {
    if (!licVal || typeof licVal !== 'object') return;
    const hasLocalUpdates = Number(targetProfile.updatedAt || 0) > 0;

    if (!hasLocalUpdates && licVal.coins !== undefined && licVal.coins !== null && !Number.isNaN(Number(licVal.coins))) {
      targetProfile.points = Number(licVal.coins);
    }
    if (licVal.cards && typeof licVal.cards === 'object') {
      targetProfile.cards = {
        ...licVal.cards,
        ...(targetProfile.cards || {})
      };
    }
    if (licVal.dailyQuota && typeof licVal.dailyQuota === 'object') {
      targetProfile.dailyQuota = mergeDailyQuota(targetProfile.dailyQuota, licVal.dailyQuota);
    }
    if (licVal.buyer || licVal.name) {
      targetProfile.name = licVal.buyer || licVal.name;
    }
    if (Array.isArray(licVal.ownedSkins) && !Array.isArray(targetProfile.ownedSkins)) {
      targetProfile.ownedSkins = [...licVal.ownedSkins];
    }
    if (licVal.activeSkin && !targetProfile.activeSkin) {
      targetProfile.activeSkin = licVal.activeSkin;
    }
    if (!hasLocalUpdates && licVal.theme) {
      targetProfile.theme = normalizeTheme(licVal.theme);
    }

    const licPStats = licVal.practiceStats || {};
    const licQStats = licVal.questionStats || {};
    const licProgress = licVal.progress || {};

    ['vocabulary', 'reading', 'cloze', 'clozeReading', 'sentences', 'totalCount'].forEach((k) => {
      const localVal = Number(targetProfile.practiceStats?.[k] || 0);
      const remoteVal = Number(licPStats[k] || 0);
      targetProfile.practiceStats[k] = Math.max(localVal, remoteVal);
    });

    if (licVal.totalPractice !== undefined && licVal.totalPractice !== null) {
      targetProfile.practiceStats.totalCount = Math.max(
        Number(targetProfile.practiceStats.totalCount || 0),
        Number(licVal.totalPractice || 0)
      );
    }

    const qFallbackMap = {
      vocabulary: licQStats.vocabulary ?? licProgress.vocab ?? 0,
      sentences: licQStats.sentences ?? licProgress.sentence ?? 0,
      cloze: licQStats.cloze ?? licProgress.cloze ?? 0,
      reading: licQStats.reading ?? licProgress.reading ?? 0
    };
    Object.keys(qFallbackMap).forEach((k) => {
      const localVal = Number(targetProfile.questionStats?.[k] || 0);
      const remoteVal = Number(qFallbackMap[k] || 0);
      targetProfile.questionStats[k] = Math.max(localVal, remoteVal);
    });
  }

  function buildLicenseMirrorPayload(profile) {
    const pStats = profile.practiceStats || {};
    const qStats = profile.questionStats || {};
    return {
      coins: Number(profile.points ?? 0),
      cards: profile.cards || {},
      dailyQuota: normalizeDailyQuota(profile.dailyQuota),
      theme: normalizeTheme(profile.theme),
      practiceStats: {
        vocabulary: Number(pStats.vocabulary || 0),
        reading: Number(pStats.reading || 0),
        cloze: Number(pStats.cloze || 0),
        clozeReading: Number(pStats.clozeReading || 0),
        sentences: Number(pStats.sentences || 0),
        totalCount: Number(pStats.totalCount || 0)
      },
      questionStats: {
        vocabulary: Number(qStats.vocabulary || 0),
        sentences: Number(qStats.sentences || 0),
        cloze: Number(qStats.cloze || 0),
        reading: Number(qStats.reading || 0)
      },
      totalPractice: Number(pStats.totalCount || 0),
      progress: {
        vocab: Number(qStats.vocabulary || 0),
        sentence: Number(qStats.sentences || 0),
        cloze: Number(pStats.cloze || 0),
        reading: Number(pStats.reading || 0)
      }
    };
  }

  async function switchUser(newUserId) {
    tryAutoBindCompatFirebase(true);

    const targetId = String(newUserId || '50TEST')
      .trim()
      .toUpperCase()
      .replace(/[.#$\[\]\/]/g, '_');

    if (typeof activeFirebaseUnsub === 'function') {
      activeFirebaseUnsub();
      activeFirebaseUnsub = null;
    }

    state.userId = targetId;
    localStorage.setItem(ACTIVE_ID_KEY, targetId);
    localStorage.setItem(LEGACY_KEY, targetId);

    state.profile = readFromLocal(targetId) || defaultProfile(targetId);
    emit('user:switched', { userId: targetId });

    // 試用帳號 50TEST：僅在本地尚未建立紀錄時讀取一次雲端 licenses/50TEST 當初始值，之後進度僅存本機避免多人互蓋
    if (dbRefFactory && dbOps && targetId === '50TEST') {
      if (Number(state.profile.updatedAt || 0) === 0) {
        try {
          const licSnap = await dbOps.get(dbRefFactory(`licenses/${targetId}`));
          if (state.userId === targetId && licSnap.exists()) {
            seedProfileFromLicense(state.profile, licSnap.val());
            saveToLocal(targetId, state.profile);
            emit('profile:synced', { source: 'trial-seed' });
          }
        } catch (err) {
          console.warn('[UserStore] Trial 50TEST initial seed failed:', err);
        }
      }
      syncedUserId = targetId;
      return getState();
    }

    if (dbRefFactory && dbOps && !isLocalOnlyUser(targetId)) {
      const userRef = dbRefFactory(`users/${targetId}/profile`);
      const syncTask = (async () => {
        try {
          const snap = await dbOps.get(userRef);
          if (state.userId !== targetId) return;

          if (snap.exists()) {
            const remoteData = normalizeProfile(targetId, snap.val());
            if ((remoteData.updatedAt || 0) >= (state.profile.updatedAt || 0)) {
              state.profile = remoteData;
              saveToLocal(targetId, state.profile);
              emit('profile:synced', { source: 'firebase' });
            } else {
              await dbOps.set(userRef, state.profile);
            }
          } else {
            // 若 users/{uid}/profile 尚未建立，先嘗試從 licenses/{uid} 承接既有積點、卡牌與練習進度作為初始值
            try {
              const licSnap = await dbOps.get(dbRefFactory(`licenses/${targetId}`));
              if (state.userId !== targetId) return;
              if (licSnap.exists()) {
                seedProfileFromLicense(state.profile, licSnap.val());
              }
            } catch (licErr) {
              console.warn('[UserStore] Seed from licenses failed:', licErr);
            }

            if (state.userId !== targetId) return;
            state.profile.updatedAt = Date.now();
            saveToLocal(targetId, state.profile);
            await dbOps.set(userRef, state.profile);
            emit('profile:synced', { source: 'firebase-seed' });
          }

          if (state.userId === targetId) {
            const unsubscribe = dbOps.onValue(userRef, (snapshot) => {
              if (!snapshot.exists() || state.userId !== targetId) return;
              const incoming = normalizeProfile(targetId, snapshot.val());
              if ((incoming.updatedAt || 0) > (state.profile.updatedAt || 0)) {
                state.profile = incoming;
                saveToLocal(targetId, state.profile);
                emit('profile:synced', { source: 'firebase-realtime' });
              }
            });
            activeFirebaseUnsub = unsubscribe;
            syncedUserId = targetId;
          }
        } catch (err) {
          console.error('[UserStore] Firebase sync failed:', err);
          // 若 users/{uid}/profile 讀取受限，降級改從 licenses/{uid} 承接既有資料
          try {
            const licSnap = await dbOps.get(dbRefFactory(`licenses/${targetId}`));
            if (state.userId === targetId && licSnap.exists()) {
              seedProfileFromLicense(state.profile, licSnap.val());
              saveToLocal(targetId, state.profile);
              emit('profile:synced', { source: 'firebase-license-fallback' });
            }
          } catch (licErr) {
            console.warn('[UserStore] License fallback sync failed:', licErr);
          } finally {
            if (state.userId === targetId) {
              syncedUserId = targetId;
            }
          }
        } finally {
          if (firebaseSyncPromise === syncTask) {
            firebaseSyncPromise = null;
          }
        }
      })();

      firebaseSyncPromise = syncTask;
      await syncTask;
    }

    return getState();
  }

  function updateProfile(updaterFn) {
    const task = updateQueue.then(async () => {
      await ensureFirebaseSynced();

      const uid = state.userId;
      const draft = normalizeProfile(uid, structuredClone(state.profile));
      const next = updaterFn(draft) || draft;
      const normalizedNext = normalizeProfile(uid, next);
      normalizedNext.userId = uid;
      normalizedNext.updatedAt = Date.now();

      state.profile = normalizedNext;
      saveToLocal(uid, state.profile);
      emit('profile:updated');

      if (dbRefFactory && dbOps && !isLocalOnlyUser(uid)) {
        try {
          const userRef = dbRefFactory(`users/${uid}/profile`);
          await dbOps.set(userRef, state.profile);
        } catch (err) {
          console.error('[UserStore] Firebase users write failed:', err);
        }

        if (typeof window !== 'undefined' && window.firebase && typeof window.firebase.database === 'function') {
          try {
            await window.firebase.database().ref(`licenses/${uid}`).update(
              buildLicenseMirrorPayload(state.profile)
            );
          } catch (err) {
            console.error('[UserStore] Firebase licenses mirror write failed:', err);
          }
        }
      }

      return getState();
    });

    updateQueue = task.catch(() => {});
    return task;
  }

  // 重置單波連續取分累積（例如開始新回合或分批 10 題重啟時可呼叫）
  async function resetStreakPoints() {
    return updateProfile((profile) => {
      profile.streakPoints = 0;
    });
  }

  function getFontScale() {
    try {
      const local = localStorage.getItem(FONT_SCALE_KEY);
      if (local === 'large' || local === 'standard') return local;
    } catch {}
    return state?.profile?.fontScale === 'large' ? 'large' : DEFAULT_FONT_SCALE;
  }

  async function setFontScale(scale) {
    const safe = String(scale || '').trim().toLowerCase() === 'large' ? 'large' : DEFAULT_FONT_SCALE;
    try { localStorage.setItem(FONT_SCALE_KEY, safe); } catch {}
    if (typeof document !== 'undefined' && document.documentElement) {
      document.documentElement.dataset.fontScale = safe;
    }
    state.profile.fontScale = safe;
    await updateProfile((profile) => {
      profile.fontScale = safe;
    });
    emit('fontScale:updated', { fontScale: safe });
    return safe;
  }

  // 切換全站主題（同步更新 localStorage、Firebase 與跨分頁）
  async function setTheme(themeId) {
    const nextTheme = normalizeTheme(themeId);
    localStorage.setItem(THEME_KEY, nextTheme);
    state.profile.theme = nextTheme;
    syncThemeToDOM(nextTheme);

    await updateProfile((profile) => {
      profile.theme = nextTheme;
    });

    emit('theme:updated', { theme: nextTheme });
    return nextTheme;
  }

  // 統一每日限額給點閘門（channel: 'quiz' | 'game' | 'coop' | 'cheer' | 'checkin' | 'exempt'）
  async function awardPoints(channel, rawPoints, opts = {}) {
    await ensureFirebaseSynced();
    const safeChannel = ['quiz', 'game', 'coop', 'cheer', 'checkin', 'exempt'].includes(channel)
      ? channel
      : 'game';
    const want = Math.max(0, Math.floor(Number(rawPoints) || 0));
    const isHeartsMode = Boolean(opts.isHeartsMode);

    let actualEarned = 0;
    let capped = false;
    let capReason = '';
    let snapshotQuota = null;

    await updateProfile((profile) => {
      const q = normalizeDailyQuota(profile.dailyQuota);
      const totalCap = Math.max(0, Number(getRule('daily_total_point_cap', 250)) || 250);

      if (safeChannel === 'exempt') {
        actualEarned = want;
        profile.points = Number(profile.points || 0) + actualEarned;
        profile.dailyQuota = q;
        snapshotQuota = getDailyQuotaStatus(profile);
        return;
      }

      if (safeChannel === 'quiz' && isHeartsMode) {
        const maxRuns = Math.max(1, Number(getRule('hearts_daily_max_runs', 3)) || 3);
        if (q.heartsRuns >= maxRuns) {
          actualEarned = 0;
          capped = true;
          capReason = 'hearts_runs_limit';
          profile.dailyQuota = q;
          snapshotQuota = getDailyQuotaStatus(profile);
          return;
        }
        q.heartsRuns += 1;
      }

      const channelCap = getChannelCap(safeChannel);
      const channelUsed = Number(q[safeChannel] || 0);
      const remChannel = Math.max(0, channelCap - channelUsed);
      const remTotal = Math.max(0, totalCap - q.total);
      const allowed = Math.min(remChannel, remTotal);

      actualEarned = Math.min(want, allowed);
      if (actualEarned < want) {
        capped = true;
        capReason = remTotal <= remChannel ? 'daily_total_cap' : `daily_${safeChannel}_cap`;
      }

      if (actualEarned > 0) {
        profile.points = Number(profile.points || 0) + actualEarned;
        q[safeChannel] = channelUsed + actualEarned;
        q.total = Number(q.total || 0) + actualEarned;
      }
      profile.dailyQuota = q;
      snapshotQuota = getDailyQuotaStatus(profile);
    });

    return {
      earnedPoints: actualEarned,
      rawPoints: want,
      capped,
      capReason,
      quota: snapshotQuota || getDailyQuotaStatus(),
      state: getState()
    };
  }

  // 共用練習結算函式：
  // 寫法 1（依動態規則自動算點）：recordPracticeResult('reading', { correctCount: 8, level: 'elem3' })
  // 寫法 2（三愛心模式）：recordPracticeResult('vocabulary', { correctCount: 15, isHeartsMode: true })
  // 寫法 3（直接傳固定點數）：recordPracticeResult('cloze', 50)
  async function recordPracticeResult(moduleName, scoreOrOptions = 10, opts = {}) {
    await ensureFirebaseSynced();

    const validKey = ['vocabulary', 'reading', 'cloze', 'clozeReading', 'sentences'].includes(moduleName)
      ? moduleName
      : 'vocabulary';

    let rawPoints = 0;
    let answeredCount = 0;
    let isHeartsMode = Boolean(opts.isHeartsMode);
    let heartsBreakdown = null;

    if (typeof scoreOrOptions === 'object' && scoreOrOptions !== null) {
      const { correctCount = 0, level, minPoints = 0 } = scoreOrOptions;
      if (scoreOrOptions.isHeartsMode) isHeartsMode = true;
      answeredCount = Math.max(0, Number(correctCount) || 0);
      if (isHeartsMode) {
        heartsBreakdown = calcHeartsPoints(answeredCount);
        rawPoints = Math.max(minPoints, heartsBreakdown.total);
      } else {
        rawPoints = Math.max(minPoints, calcPracticePoints(validKey, answeredCount, { level }));
      }
    } else {
      rawPoints = Math.max(0, Number(scoreOrOptions) || 0);
    }

    let actualEarned = 0;
    let capped = false;
    let capReason = '';
    let snapshotQuota = null;

    await updateProfile((profile) => {
      const q = normalizeDailyQuota(profile.dailyQuota);
      const totalCap = Math.max(0, Number(getRule('daily_total_point_cap', 250)) || 250);
      const quizCap = getChannelCap('quiz');
      const maxHeartsRuns = Math.max(1, Number(getRule('hearts_daily_max_runs', 3)) || 3);

      let allowScoring = true;
      if (isHeartsMode) {
        if (q.heartsRuns >= maxHeartsRuns) {
          allowScoring = false;
          capped = true;
          capReason = 'hearts_runs_limit';
        } else {
          q.heartsRuns += 1;
        }
      }

      if (allowScoring) {
        const remQuiz = Math.max(0, quizCap - q.quiz);
        const remTotal = Math.max(0, totalCap - q.total);
        const allowed = Math.min(remQuiz, remTotal);
        actualEarned = Math.min(rawPoints, allowed);
        if (actualEarned < rawPoints) {
          capped = true;
          capReason = remTotal <= remQuiz ? 'daily_total_cap' : 'daily_quiz_cap';
        } else if (heartsBreakdown?.cappedByRun) {
          capped = true;
          capReason = 'hearts_run_cap';
        }
        if (actualEarned > 0) {
          profile.points = Number(profile.points || 0) + actualEarned;
          q.quiz = Number(q.quiz || 0) + actualEarned;
          q.total = Number(q.total || 0) + actualEarned;
        }
      } else {
        actualEarned = 0;
      }

      profile.streakPoints = q.quiz;
      profile.dailyQuota = q;

      profile.practiceStats[validKey] = Number(profile.practiceStats[validKey] || 0) + 1;
      profile.practiceStats.totalCount = Number(profile.practiceStats.totalCount || 0) + 1;

      if (validKey === 'reading' || validKey === 'clozeReading') {
        profile.questionStats.reading = Number(profile.questionStats.reading || 0) + 1;
      } else if (validKey in profile.questionStats) {
        profile.questionStats[validKey] = Number(profile.questionStats[validKey] || 0) + answeredCount;
      }

      snapshotQuota = getDailyQuotaStatus(profile);
    });

    return {
      earnedPoints: actualEarned,
      rawPoints,
      capped,
      capReason,
      heartsBreakdown,
      quota: snapshotQuota || getDailyQuotaStatus(),
      state: getState()
    };
  }

  window.addEventListener('storage', (e) => {
    if (e.key === ACTIVE_ID_KEY && e.newValue && e.newValue !== state.userId) {
      switchUser(e.newValue);
      return;
    }

    if (e.key === THEME_KEY && e.newValue) {
      const nextTheme = normalizeTheme(e.newValue);
      if (state.profile.theme !== nextTheme) {
        state.profile.theme = nextTheme;
        syncThemeToDOM(nextTheme);
        emit('theme:updated', { theme: nextTheme, source: 'cross-tab' });
      }
      return;
    }

    if (e.key === RULES_CACHE_KEY && e.newValue) {
      try {
        gameRules = { ...DEFAULT_RULES, ...JSON.parse(e.newValue) };
        emit('rules:updated', { rules: { ...gameRules } });
      } catch (err) {
        console.error('[UserStore] Cross-tab rules parse error:', err);
      }
      return;
    }

    if (e.key === getStorageKey(state.userId) && e.newValue) {
      try {
        const incoming = normalizeProfile(state.userId, JSON.parse(e.newValue));
        if ((incoming.updatedAt || 0) >= (state.profile.updatedAt || 0)) {
          state.profile = incoming;
          localStorage.setItem(THEME_KEY, normalizeTheme(state.profile.theme));
          syncThemeToDOM(state.profile.theme);
          emit('profile:synced', { source: 'cross-tab' });
        }
      } catch (err) {
        console.error('[UserStore] Cross-tab parse error:', err);
      }
    }
  });

  function subscribe(callback) {
    tryAutoBindCompatFirebase();
    listeners.add(callback);
    refreshDOM();
    callback('init', getState(), null);
    return () => listeners.delete(callback);
  }

  return {
    DEFAULT_RULES,
    initFirebase,
    getRule,
    getAllRules,
    getTaipeiDateKey,
    getDailyQuotaStatus,
    getTheme,
    setTheme,
    getFontScale,
    setFontScale,
    calcPracticePoints,
    calcHeartsPoints,
    awardPoints,
    resetStreakPoints,
    switchUser,
    updateProfile,
    recordPracticeResult,
    refreshDOM,
    subscribe,
    getState
  };
})();

window.UserStore = UserStore;
window.recordPracticeResult = (moduleName, scoreOrOptions, opts) =>
  UserStore.recordPracticeResult(moduleName, scoreOrOptions, opts);