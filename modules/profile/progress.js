// modules/profile/progress.js
// 學習進度統計子模組（繪本學院風）

export function renderProgressSection(container, state) {
  if (!container) return;

  const userData = state?.userData || {};
  const storeProfile = window.UserStore?.getState?.()?.profile || null;
  const progress = userData.progress || {};
  const qStats = storeProfile?.questionStats || userData.questionStats || {};
  const pStats = storeProfile?.practiceStats || userData.practiceStats || {};

  const vocabCount = Number(qStats.vocabulary ?? progress.vocab ?? pStats.vocabulary ?? 0) || 0;
  const sentenceCount = Number(qStats.sentences ?? progress.sentence ?? pStats.sentences ?? 0) || 0;
  const clozeCount = Number(qStats.cloze ?? pStats.cloze ?? progress.cloze ?? 0) || 0;
  const readingCount = Number(pStats.reading ?? qStats.reading ?? progress.reading ?? 0) || 0;

  const summedItems = vocabCount + sentenceCount + clozeCount + readingCount;
  const totalCount = Number(pStats.totalCount ?? userData.totalPractice ?? summedItems) || summedItems;

  container.innerHTML = `
    <section class="academy-card p-5 space-y-4">
      <div class="flex items-center justify-between pb-3 border-b border-[#E9EFF6]">
        <div>
          <h3 class="font-serif font-black text-base text-indigoInk">
            <i class="fa-solid fa-chart-simple text-jade mr-1.5"></i>學習進度統計
          </h3>
          <p class="text-xs text-mutedText mt-0.5">各單元已累計完成的答對題數與閱讀篇數</p>
        </div>
        <div class="text-right">
          <span class="text-[11px] font-bold text-mutedText block">累計總練習</span>
          <span id="prof-total-practices" class="text-lg font-black text-cinnabar">${totalCount} 回合</span>
        </div>
      </div>

      <div class="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <div class="bg-paperDark/65 p-3.5 rounded-2xl border border-[#D8E0EB] space-y-1">
          <div class="text-xs font-bold text-cinnabar"><i class="fa-solid fa-bullseye mr-1"></i>單字選擇</div>
          <div class="text-xl font-black text-indigoInk">${vocabCount} <span class="text-xs font-bold text-mutedText">題</span></div>
        </div>
        <div class="bg-paperDark/65 p-3.5 rounded-2xl border border-[#D8E0EB] space-y-1">
          <div class="text-xs font-bold text-jade"><i class="fa-solid fa-comments mr-1"></i>情境句子</div>
          <div class="text-xl font-black text-indigoInk">${sentenceCount} <span class="text-xs font-bold text-mutedText">題</span></div>
        </div>
        <div class="bg-paperDark/65 p-3.5 rounded-2xl border border-[#D8E0EB] space-y-1">
          <div class="text-xs font-bold text-gilded"><i class="fa-solid fa-pen-nib mr-1"></i>克漏字拼寫</div>
          <div class="text-xl font-black text-indigoInk">${clozeCount} <span class="text-xs font-bold text-mutedText">題</span></div>
        </div>
        <div class="bg-paperDark/65 p-3.5 rounded-2xl border border-[#D8E0EB] space-y-1">
          <div class="text-xs font-bold text-indigoLight"><i class="fa-solid fa-book-open-reader mr-1"></i>閱讀測驗</div>
          <div class="text-xl font-black text-indigoInk">${readingCount} <span class="text-xs font-bold text-mutedText">篇</span></div>
        </div>
      </div>
    </section>
  `;
}

export function bindProgressSection() {}
