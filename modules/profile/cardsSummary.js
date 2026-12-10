// modules/profile/cardsSummary.js
// 資源與卡牌收藏摘要子模組（繪本學院風）

export function renderCardsSummarySection(container, state) {
  if (!container) return;

  const userData = state?.userData || {};
  const storeProfile = window.UserStore?.getState?.()?.profile || null;
  const coins = Number(storeProfile?.points ?? userData.points ?? userData.coins ?? 0) || 0;
  const totalMetaCards = Number(state?.totalMetaCards) || 0;
  const cardsObj = { ...(userData.cards || {}), ...(storeProfile?.cards || {}) };

  let unlockedTypes = 0;
  let duplicateCopies = 0;
  Object.values(cardsObj).forEach((qty) => {
    const n = Number(qty) || 0;
    if (n > 0) {
      unlockedTypes++;
      if (n > 1) duplicateCopies += n - 1;
    }
  });

  container.innerHTML = `
    <div class="academy-card p-5 space-y-4">
      <div class="flex items-center justify-between gap-2 pb-2 border-b border-[#E9EFF6]">
        <h3 class="font-serif font-black text-base text-indigoInk">
          <i class="fa-solid fa-wand-magic-sparkles text-cinnabar mr-1.5"></i>資源與卡牌收藏摘要
        </h3>
        <button type="button" id="goto-card-btn" class="px-3.5 py-1.5 bg-indigoInk hover:bg-indigoLight text-white font-bold text-xs rounded-xl transition cursor-pointer shrink-0">
          前往卡牌圖鑑 →
        </button>
      </div>

      <div class="grid grid-cols-3 gap-3 text-center">
        <div class="bg-paperDark/65 p-3 rounded-2xl border border-[#D8E0EB]">
          <div class="text-[11px] font-bold text-mutedText">持有積點</div>
          <div class="text-lg font-black text-gilded mt-0.5"><i class="fa-solid fa-coins mr-1"></i><span id="prof-coins">${coins}</span></div>
        </div>
        <div class="bg-paperDark/65 p-3 rounded-2xl border border-[#D8E0EB]">
          <div class="text-[11px] font-bold text-mutedText">圖鑑解鎖</div>
          <div id="prof-card-unlocked" class="text-lg font-black text-indigoInk mt-0.5">${unlockedTypes} / ${totalMetaCards}</div>
        </div>
        <div class="bg-paperDark/65 p-3 rounded-2xl border border-[#D8E0EB]">
          <div class="text-[11px] font-bold text-mutedText">重複收藏張數</div>
          <div class="text-lg font-black text-jade mt-0.5"><span id="prof-card-dups">${duplicateCopies}</span> <span class="text-xs font-bold">張</span></div>
        </div>
      </div>
    </div>
  `;
}

export function bindCardsSummarySection(container) {
  if (!container) return;
  const gotoCardBtn = container.querySelector("#goto-card-btn");
  if (gotoCardBtn) {
    gotoCardBtn.onclick = () => {
      window.SoundFX?.playTap?.();
      window.location.hash = "card";
    };
  }
}
