// modules/profile/checkin.js
// 連續登入與迷你簽到日曆子模組（繪本學院風 ＋ SoundFX 金幣音效）

function formatDateStr(dt) {
  const y = dt.getFullYear();
  const m = String(dt.getMonth() + 1).padStart(2, "0");
  const d = String(dt.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function getTodayStr() { return formatDateStr(new Date()); }
function getYesterdayStr() {
  const dt = new Date();
  dt.setDate(dt.getDate() - 1);
  return formatDateStr(dt);
}

function parseDateStr(dateStr) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return null;
  const [y, m, d] = dateStr.split("-").map(Number);
  return new Date(y, m - 1, d);
}

function getActiveStreakDateSet(streak, anchorDateStr, checkinHistory) {
  const streakSet = new Set();
  const n = Number(streak) || 0;
  if (n <= 0 || !anchorDateStr) return streakSet;
  const anchor = parseDateStr(anchorDateStr);
  if (!anchor) return streakSet;
  for (let i = 0; i < n; i++) {
    const dt = new Date(anchor);
    dt.setDate(anchor.getDate() - i);
    const key = formatDateStr(dt);
    if (checkinHistory[key] || i === 0) streakSet.add(key);
  }
  return streakSet;
}

function buildMiniMonthCalendar(checkinHistory, streakDateSet, todayStr) {
  const now = new Date();
  const year = now.getFullYear();
  const month = now.getMonth();
  const firstDayWeekday = new Date(year, month, 1).getDay();
  const daysInMonth = new Date(year, month + 1, 0).getDate();

  const weekHeaders = ["日", "一", "二", "三", "四", "五", "六"];
  let html = weekHeaders.map((w) => `<div class="text-[10px] font-bold text-mutedText text-center py-1">${w}</div>`).join("");

  for (let empty = 0; empty < firstDayWeekday; empty++) {
    html += `<div class="h-8 rounded-lg bg-paperDark/30"></div>`;
  }

  for (let day = 1; day <= daysInMonth; day++) {
    const dateStr = `${year}-${String(month + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
    const isChecked = Boolean(checkinHistory[dateStr]);
    const isInStreak = streakDateSet.has(dateStr);
    const isToday = dateStr === todayStr;

    let cellClass = "bg-white border-[#D8E0EB] text-mutedText";
    let streakDot = "";

    if (isChecked || isInStreak) {
      cellClass = isInStreak
        ? "bg-emerald-100 border-jade text-emerald-900 font-black shadow-sm"
        : "bg-emerald-50 border-emerald-300 text-jade font-bold";
      if (isInStreak) streakDot = `<span class="w-1 h-1 rounded-full bg-cinnabar mt-0.5"></span>`;
    } else if (isToday) {
      cellClass = "bg-amber-50 border-gilded text-amber-900 font-black";
    }

    const todayRing = isToday ? "ring-2 ring-gilded/60" : "";
    const tipText = `${dateStr}${isInStreak ? "（連續登入）" : isChecked ? "（已簽到）" : isToday ? "（今日待簽到）" : ""}`;

    html += `
      <div title="${tipText}" class="h-8 rounded-lg border flex flex-col items-center justify-center text-[11px] leading-none select-none transition ${cellClass} ${todayRing}">
        <span>${day}</span>
        ${streakDot}
      </div>
    `;
  }

  return { monthLabel: `${year} 年 ${month + 1} 月`, gridHtml: html };
}

export function renderCheckinSection(container, state) {
  if (!container) return;

  const userData = state.userData || {};
  const today = getTodayStr();
  const streak = Number(userData.streak) || 0;
  const shields = Number(userData.streakShields) || 0;
  const latestLoginDate = userData.latestLoginDate || userData.lastCheckinDate || "";
  const checkinHistory = { ...(userData.checkinHistory || {}) };
  if (latestLoginDate && !checkinHistory[latestLoginDate]) checkinHistory[latestLoginDate] = true;

  const isCheckedToday = Boolean(checkinHistory[today]) || latestLoginDate === today;
  const totalCheckinDays = Object.keys(checkinHistory).length;
  const streakDateSet = getActiveStreakDateSet(streak, latestLoginDate, checkinHistory);
  const { monthLabel, gridHtml } = buildMiniMonthCalendar(checkinHistory, streakDateSet, today);
  const rewardCoins = window.UserStore ? Number(window.UserStore.getRule("daily_checkin_bonus", 10)) : 10;

  container.innerHTML = `
    <div class="academy-card overflow-hidden">
      <div class="px-4 py-3.5 bg-paperDark/65 border-b border-[#D8E0EB] flex items-center justify-between gap-2">
        <div>
          <div class="flex items-center gap-2">
            <span class="font-serif text-sm font-black text-indigoInk"><i class="fa-solid fa-calendar-days text-jade mr-1"></i>${monthLabel}</span>
            <span class="px-2 py-0.5 rounded-full text-[10px] font-black bg-emerald-100 text-jade border border-emerald-300">
              連續 ${streak} 天
            </span>
          </div>
          <div class="flex items-center gap-2 mt-1 text-[11px] text-mutedText font-bold">
            <span>累計 <strong class="text-indigoInk">${totalCheckinDays}</strong> 天</span>
            <span>·</span>
            <span>最近 <strong class="font-mono text-indigoInk">${latestLoginDate || "無"}</strong></span>
            ${shields > 0 ? `<span>· 🛡️ ${shields}</span>` : ""}
          </div>
        </div>

        <button type="button" id="daily-checkin-btn" ${isCheckedToday ? "disabled" : ""}
          class="px-3.5 py-2 rounded-xl text-xs font-black transition cursor-pointer shrink-0 ${
            isCheckedToday
              ? "bg-emerald-100 text-jade border border-emerald-300 cursor-default"
              : "bg-cinnabar hover:bg-cinnabarHover text-white shadow btn-storybook"
          }">
          ${isCheckedToday ? "✓ 今日已簽" : `打卡 +${rewardCoins}`}
        </button>
      </div>

      <div class="p-3.5 space-y-2.5">
        <div class="grid grid-cols-7 gap-1">${gridHtml}</div>
        <div class="flex items-center justify-between text-[10px] text-mutedText font-bold pt-1.5 border-t border-[#E9EFF6]">
          <div class="flex items-center gap-3">
            <span class="flex items-center gap-1"><span class="w-2.5 h-2.5 rounded-sm bg-emerald-100 border border-jade inline-block"></span>簽到日</span>
            <span class="flex items-center gap-1"><span class="w-1.5 h-1.5 rounded-full bg-cinnabar inline-block"></span>連續中</span>
          </div>
          <span>金框＝今日</span>
        </div>
      </div>
    </div>
  `;
}

export function bindCheckinSection(container, ctx) {
  if (!container) return;
  const btn = container.querySelector("#daily-checkin-btn");
  if (!btn) return;

  btn.onclick = async () => {
    const { licenseKey, userData } = ctx.getState();
    const today = getTodayStr();
    const yesterday = getYesterdayStr();
    const checkinHistory = { ...(userData.checkinHistory || {}) };
    const lastDate = userData.latestLoginDate || userData.lastCheckinDate || "";

    if (checkinHistory[today] || lastDate === today) return;

    btn.disabled = true;
    btn.textContent = "打卡中...";

    const rewardCoins = window.UserStore ? Number(window.UserStore.getRule("daily_checkin_bonus", 10)) : 10;
    const nextStreak = (lastDate === yesterday || checkinHistory[yesterday]) ? (Number(userData.streak) || 0) + 1 : 1;
    checkinHistory[today] = true;

    try {
      let actualEarned = rewardCoins;
      if (window.UserStore?.awardPoints) {
        const awardRes = await window.UserStore.awardPoints("checkin", rewardCoins);
        actualEarned = Number(awardRes?.earnedPoints ?? rewardCoins);
      }
      const storePoints = window.UserStore?.getState?.()?.profile?.points;
      const baseCoins = Number(storePoints ?? userData.points ?? userData.coins ?? 0) || 0;
      const nextCoins = window.UserStore?.awardPoints ? baseCoins : (baseCoins + actualEarned);

      if (licenseKey && licenseKey !== "GUEST" && licenseKey !== "50TEST") {
        await ctx.db.ref(`licenses/${licenseKey}`).update({
          coins: nextCoins,
          streak: nextStreak,
          lastCheckinDate: today,
          latestLoginDate: today,
          checkinHistory
        });
      }

      await ctx.updateUserData({
        points: nextCoins,
        coins: nextCoins,
        streak: nextStreak,
        lastCheckinDate: today,
        latestLoginDate: today,
        checkinHistory
      });
      window.SoundFX?.playCoin?.();
      window.showToast?.(
        actualEarned > 0
          ? `簽到成功！獲得 +${actualEarned} 點（已連續 ${nextStreak} 天）`
          : `簽到成功（已連續 ${nextStreak} 天；今日全站點數已達上限）`,
        "success"
      );
    } catch (err) {
      window.showToast?.(`打卡儲存失敗：${err.message}`, "error");
      btn.disabled = false;
      btn.textContent = `打卡 +${rewardCoins}`;
    }
  };
}
