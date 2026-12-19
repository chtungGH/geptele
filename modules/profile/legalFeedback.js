// modules/profile/legalFeedback.js?v=20261210p
// 個人資料最底部兩大獨立區塊（完整移植成語網頁之 FAQ 含方案與購買 ＋ 意見回饋與題庫勘誤）：
// 1. 常見問題（FAQ）：分類頁籤（含題數徽章）＋ 方案價格表／購買須知／退費政策 ＋ 多題獨立折疊展開
// 2. 意見回饋與題庫勘誤：獨立卡片（回饋表單 ＋ 官方 LINE 客服）

import {
  escapeHtml,
  FEEDBACK_FORM_URL,
  LINE_SUPPORT_ID,
  LINE_SUPPORT_URL
} from "../../assets/js/firebaseConfig.js?v=20261212a";

export const FAQ_CATEGORIES = [
  { key: "ALL", label: "全部" },
  { key: "pricing", label: "方案與購買" },
  { key: "account", label: "帳號同步" },
  { key: "points", label: "點數簽到" },
  { key: "library", label: "題庫熟練" },
  { key: "audio", label: "發音介面" },
  { key: "games", label: "遊戲共學" },
  { key: "cards", label: "卡牌圖鑑" }
];

export const FAQ_ITEMS = [
  {
    id: "faq-pricing-table",
    cat: "pricing",
    catLabel: "方案與購買",
    q: "會員方案與價格表（免費體驗／學期衝刺／學年主力）",
    aHtml: `
      <div class="space-y-3 ui-desc text-inkText">
        <p class="leading-relaxed">
          所有付費方案均採<strong>「單次付費」</strong>，絕無自動續約或隱性扣款風險。建議先使用<strong>免費 50 字試用版</strong>，確認孩子操作順手、題庫與發音體驗合適後，再聯繫官方 LINE（<strong class="text-jade">${LINE_SUPPORT_ID}</strong>）購買專屬序號開通。
        </p>
        <div class="overflow-x-auto rounded-2xl border border-[#CFD9E7] bg-white">
          <table class="w-full min-w-[540px] text-left border-collapse text-xs sm:text-sm">
            <thead>
              <tr class="bg-paperDark border-b border-[#CFD9E7]">
                <th class="py-3 px-3.5 font-black text-indigoInk w-[24%]">方案項目</th>
                <th class="py-3 px-3.5 font-black text-mutedText text-center w-[24%]">免費體驗版</th>
                <th class="py-3 px-3.5 font-black text-indigoInk text-center w-[25%]">學期衝刺版</th>
                <th class="py-3 px-3.5 font-black text-cinnabar text-center bg-amber-50/80 w-[27%]">
                  學年主力版
                  <span class="inline-block ml-1 px-1.5 py-0.5 rounded bg-cinnabar text-white text-[10px] font-black align-middle">最超值</span>
                </th>
              </tr>
            </thead>
            <tbody class="divide-y divide-[#E9EFF6]">
              <tr>
                <td class="py-2.5 px-3.5 font-bold text-indigoInk bg-paper/70">方案價格</td>
                <td class="py-2.5 px-3.5 text-center font-black text-inkText">NT$ 0</td>
                <td class="py-2.5 px-3.5 text-center">
                  <div class="font-black text-indigoInk">優惠價 NT$ 399</div>
                  <div class="text-[11px] text-mutedText line-through">原價 NT$ 700</div>
                </td>
                <td class="py-2.5 px-3.5 text-center bg-amber-50/45">
                  <div class="font-black text-cinnabar text-sm sm:text-base">優惠價 NT$ 599</div>
                  <div class="text-[11px] text-mutedText line-through">原價 NT$ 1,200</div>
                </td>
              </tr>
              <tr>
                <td class="py-2.5 px-3.5 font-bold text-indigoInk bg-paper/70">平均每月花費</td>
                <td class="py-2.5 px-3.5 text-center text-mutedText">免費體驗</td>
                <td class="py-2.5 px-3.5 text-center font-bold text-inkText">約 NT$ 66／月</td>
                <td class="py-2.5 px-3.5 text-center font-black text-cinnabar bg-amber-50/45">約 NT$ 49／月</td>
              </tr>
              <tr>
                <td class="py-2.5 px-3.5 font-bold text-indigoInk bg-paper/70">使用效期</td>
                <td class="py-2.5 px-3.5 text-center text-mutedText leading-snug">
                  <div>無時間限制</div>
                  <div class="text-[11px]">（50 字體驗）</div>
                </td>
                <td class="py-2.5 px-3.5 text-center leading-snug">
                  <div class="font-bold">180 天</div>
                  <div class="text-[11px] text-mutedText">（自開通日起算）</div>
                </td>
                <td class="py-2.5 px-3.5 text-center bg-amber-50/45 leading-snug">
                  <div class="font-bold">365 天</div>
                  <div class="text-[11px] text-mutedText">（自開通日起算）</div>
                </td>
              </tr>
              <tr>
                <td class="py-2.5 px-3.5 font-bold text-indigoInk bg-paper/70">開放題庫數</td>
                <td class="py-2.5 px-3.5 text-center text-mutedText leading-snug">
                  <div>初級核心單字 50 字</div>
                  <div class="text-[11px]">＋2 篇閱讀測驗</div>
                </td>
                <td class="py-2.5 px-3.5 text-center leading-snug">
                  <div class="font-bold">完整 GEPT 初級單字</div>
                  <div class="text-[11px] text-mutedText">＋情境句與閱讀測驗</div>
                </td>
                <td class="py-2.5 px-3.5 text-center bg-amber-50/45 leading-snug">
                  <div class="font-bold">完整 GEPT 初級單字</div>
                  <div class="text-[11px] text-mutedText">＋後續新增題庫與篇目</div>
                </td>
              </tr>
              <tr>
                <td class="py-2.5 px-3.5 font-bold text-indigoInk bg-paper/70">個人智慧錯題本</td>
                <td class="py-2.5 px-3.5 text-center text-mutedText">僅本機瀏覽器暫存</td>
                <td class="py-2.5 px-3.5 text-center">個人雲端錯題、特訓與 A4 列印</td>
                <td class="py-2.5 px-3.5 text-center font-bold bg-amber-50/45">個人雲端錯題、特訓與 A4 列印</td>
              </tr>
              <tr>
                <td class="py-2.5 px-3.5 font-bold text-indigoInk bg-paper/70">自然發音與遊戲</td>
                <td class="py-2.5 px-3.5 text-center text-mutedText leading-snug">
                  <div>多段語速・美英口音</div>
                  <div class="text-[11px]">四大單字遊戲試玩</div>
                </td>
                <td class="py-2.5 px-3.5 text-center leading-snug">
                  <div>多段語速・美英口音</div>
                  <div class="text-[11px] text-mutedText">完整四大單字遊戲</div>
                </td>
                <td class="py-2.5 px-3.5 text-center font-bold bg-amber-50/45 leading-snug">
                  <div>多段語速・美英口音</div>
                  <div class="text-[11px] text-mutedText font-medium">完整四大單字遊戲</div>
                </td>
              </tr>
              <tr>
                <td class="py-2.5 px-3.5 font-bold text-indigoInk bg-paper/70">自訂題庫</td>
                <td class="py-2.5 px-3.5 text-center text-mutedText">僅本機體驗</td>
                <td class="py-2.5 px-3.5 text-center">自訂題庫（單字搜尋加入）</td>
                <td class="py-2.5 px-3.5 text-center font-bold bg-amber-50/45 leading-snug">
                  <div>最多 20 組自訂題庫</div>
                  <div class="text-[11px] text-cinnabar font-black">＋批次貼上匯入與 A4 列印</div>
                </td>
              </tr>
              <tr>
                <td class="py-2.5 px-3.5 font-bold text-indigoInk bg-paper/70">同時登入裝置數</td>
                <td class="py-2.5 px-3.5 text-center text-mutedText">不限（單機體驗）</td>
                <td class="py-2.5 px-3.5 text-center font-black text-jade">同時 2 處裝置</td>
                <td class="py-2.5 px-3.5 text-center font-black text-jade bg-amber-50/45">同時 2 處裝置</td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
    `
  },
  {
    id: "faq-purchase-policy",
    cat: "pricing",
    catLabel: "方案與購買",
    q: "購買須知與帳號使用規範",
    aHtml: `
      <div class="space-y-3 ui-desc text-inkText leading-relaxed">
        <p class="text-mutedText">為了維護系統穩定與全體會員權益，購買前請詳閱以下規範：</p>
        <ol class="space-y-2.5 list-decimal pl-5">
          <li>
            <strong class="text-indigoInk">開通方式與效期計算：</strong>
            <ul class="list-disc pl-5 mt-1 space-y-1">
              <li>完成付款與資料核對後，系統將於 24 小時內（通常為當日）為您開通專屬授權序號，並於開通當日起算使用天數。</li>
              <li>本站採「單次買斷效期制」，效期屆滿後系統將自動停用該序號（雲端學習紀錄仍會保留），絕不會在未經您同意的情況下自動續約或扣款。</li>
            </ul>
          </li>
          <li>
            <strong class="text-indigoInk">雙裝置同時登入與帳號共用限制：</strong>
            <ul class="list-disc pl-5 mt-1 space-y-1">
              <li>單一正式授權序號支援<strong class="text-cinnabar font-black">同時 2 處</strong>裝置在線登入，方便家長於手機端查看學習進度，同時孩子於平板或電腦端進行練習。</li>
              <li>由於系統之「錯題本、熟練進度、自訂題庫、連續簽到與卡牌圖鑑」皆綁定單一序號計算，若家中有兩位以上孩子需獨立追蹤學習成效，建議分別購買序號開通。</li>
              <li>嚴禁將序號公開分享、轉售、出租或使用自動化程式擷取題庫資料。若系統偵測到異常多地頻繁切換或超額裝置異常行為，本站有權暫停該序號之使用權限。</li>
            </ul>
          </li>
          <li>
            <strong class="text-indigoInk">支援裝置與網路環境：</strong>
            <ul class="list-disc pl-5 mt-1 space-y-1">
              <li>本平台支援電腦（Windows / Mac）、平板（iPad / Android）與智慧型手機之主流瀏覽器（建議使用最新版 Chrome、Safari 或 Edge），免下載安裝 App，開啟網頁即可使用。</li>
            </ul>
          </li>
        </ol>
      </div>
    `
  },
  {
    id: "faq-refund-policy",
    cat: "pricing",
    catLabel: "方案與購買",
    q: "退費政策與消費者權益說明",
    aHtml: `
      <div class="space-y-3 ui-desc text-inkText leading-relaxed">
        <p class="p-3 rounded-xl bg-amber-50/90 border border-amber-200 text-xs sm:text-sm text-amber-950">
          依據《消費者保護法》第 19 條及行政院《通訊交易解除權合理例外情事適用準則》第 2 條第 5 款規定，「非以有形媒介提供之數位內容或一經提供即為完成之線上服務，經消費者事先同意始提供者」，<strong class="text-cinnabar font-black">不適用七日無條件退費（鑑賞期）</strong>之規定。
        </p>
        <p>本平台（智柏數位教育｜GEPT 初級英檢學院）由<strong>「智柏數位教育工作室」</strong>營運管理，為保障您的消費權益，提供以下明確機制：</p>
        <ol class="space-y-2.5 list-decimal pl-5">
          <li>
            <strong class="text-indigoInk">先試用、再購買：</strong>
            本站提供免序號 50 字免費試用模式（無時間限制），購買前請務必先讓孩子實際操作、確認題庫難度、英文發音與裝置相容性符合需求。
          </li>
          <li>
            <strong class="text-indigoInk">開通後原則上不予退費：</strong>
            授權序號一經開通提供，即視為數位內容與線上服務已開始提供，恕不接受以「孩子沒時間寫」、「操作不習慣」、「買錯方案」等個人因素申請退費或折現。
          </li>
          <li>
            <strong class="text-indigoInk">例外退費條件：</strong>
            <ul class="list-disc pl-5 mt-1 space-y-1">
              <li>若因<strong>重複刷卡／重複匯款</strong>（同一序號誤付兩次相同費用），請於付款後 7 日內聯繫官方 LINE 客服，核對無誤後將全額退還溢付款項（若產生跨行轉帳手續費將依金流規範處理）。</li>
              <li>若因本站伺服器發生重大技術故障，導致<strong>連續 72 小時以上</strong>無法正常登入使用，且經技術團隊確認無法排除時，將依「未使用之剩餘天數比例」扣除手續費後辦理退費。</li>
            </ul>
          </li>
        </ol>
      </div>
    `
  },
  {
    id: "faq-trial-vs-license",
    cat: "account",
    catLabel: "帳號同步",
    q: "「50 字試用模式」和「正式授權序號」差在哪裡？",
    a: "試用模式固定開放前 50 個 GEPT 初級核心單字與 2 篇 elem1 閱讀測驗，進度僅保存在目前裝置的瀏覽器；輸入正式授權序號後，即可解鎖完整單字庫、全部生活情境句與閱讀題庫，並啟用雲端跨裝置同步。"
  },
  {
    id: "faq-cross-device",
    cat: "account",
    catLabel: "帳號同步",
    q: "換手機、平板或電腦使用，點數、熟練紀錄和卡牌會不見嗎？",
    a: "正式授權帳號會自動同步至雲端，只要在新裝置輸入同一組序號登入，即可無縫延續積點、每日簽到、熟練名單、自訂題庫、錯題本與卡牌圖鑑；試用帳號（50TEST）則僅存在單一瀏覽器本機，清除瀏覽器資料會重置。"
  },
  {
    id: "faq-expiry-support",
    cat: "account",
    catLabel: "帳號同步",
    q: "授權到期或忘記序號怎麼辦？",
    a: "雲端的學習進度、點數與已收集卡牌都會完整保留。若授權到期需要續約，或忘記原有序號，請直接點擊下方「官方 LINE 客服」或寄信至客服信箱 robertung.edu@gmail.com 聯繫查詢。"
  },
  {
    id: "faq-zero-points",
    cat: "points",
    catLabel: "點數簽到",
    q: "為什麼剛做完測驗或遊戲，點數沒有增加（顯示 +0 點）？",
    a: "常見原因有兩個：① 該單元已達到「今日點數上限」（每天午夜 00:00 自動重置，達上限後仍可繼續練習但不重複給點）；② 單次測驗正確率未達最低給點門檻。"
  },
  {
    id: "faq-daily-checkin",
    cat: "points",
    catLabel: "點數簽到",
    q: "每日簽到點數怎麼領？",
    a: "每天皆可至「首頁」或「個人資料」點開「每日簽到月曆」完成當日打卡，每日限領 1 次，簽到成功即可獲得 +10 積點並累積連續簽到天數。"
  },
  {
    id: "faq-sys-vs-custom",
    cat: "library",
    catLabel: "題庫熟練",
    q: "「全系統題庫」和「自訂題庫」有什麼差別？熟練紀錄會互相影響嗎？",
    a: "每個題庫（包含全系統題庫與最多 20 組自訂題庫）皆獨立計算熟練次數、獨立設定熟練門檻與獨立重置。例如把學校段考 Unit 1～3 建一組自訂題庫特訓，就算重置進度，也完全不會影響全系統題庫的熟練紀錄。"
  },
  {
    id: "faq-mastered-review",
    cat: "library",
    catLabel: "題庫熟練",
    q: "單字什麼時候會被移入「熟練庫」不再出題？之後想複習怎麼辦？",
    a: "為了避免誤觸，測驗題目旁不設立即排除鈕。每輪測驗結算時會列出「本回合彙整勾選表」，達門檻的單字會自動預先勾選，經您確認後才移入該題庫熟練庫；日後隨時可到「個人資料 → 題庫設定」一鍵移回重考或重置進度。"
  },
  {
    id: "faq-autofill-vs-manual",
    cat: "library",
    catLabel: "題庫熟練",
    q: "自訂題庫的「自動從全系統題庫補滿」和「純手動範圍」差在哪裡？可以批次貼上單字嗎？",
    a: "「自動補滿」適合長期漸進背誦：當庫內有單字熟練移出時，系統會自動從全系統題庫補進新字維持固定字數；「純手動範圍」則完整保留您挑選的名單，適合考前刷題。您也可點「批次貼上單字匯入」一次貼上整份單字表，拼錯還會自動提供近似字建議。"
  },
  {
    id: "faq-wrong-book",
    cat: "library",
    catLabel: "題庫熟練",
    q: "錯題本裡的單字答對後，會自動刪除嗎？",
    a: "不會直接刪除。答錯的單字會自動收進「認讀錯題」或「拼寫錯題」；進入錯題特訓答對後，結算視窗會列出本次答對項目，由您親自勾選確認已徹底掌握的單字再移出，避免剛好猜對就被移掉。"
  },
  {
    id: "faq-audio-rate",
    cat: "audio",
    catLabel: "發音介面",
    q: "英文朗讀語速與口音可以調整嗎？如何查看單字完整情境例句？",
    a: "可以！支援 0.7x～1.3x 多段語速（預設 1.1x，慢速 0.7x）與美式 US／英式 UK 口音，可在右上角頭像抽屜、個人偏好設定設為預設值，或在測驗中即時調整。點擊任一單字旁的「詳解」按鈕，即可隨時開啟完整解說視窗查看詞性、釋義與全部生活情境例句。"
  },
  {
    id: "faq-audio-mute",
    cat: "audio",
    catLabel: "發音介面",
    q: "為什麼點發音按鈕沒有聲音？",
    a: "請先確認頁面右上角頭像選單內的「聲音」是否為開啟狀態（若為靜音點一下即可恢復），並確認手機／平板未開啟側邊實體靜音開關或媒體音量未歸零。"
  },
  {
    id: "faq-games-groups",
    cat: "games",
    catLabel: "遊戲共學",
    q: "四大「單字遊戲」與「共學小組」怎麼玩？孩子使用安全嗎？",
    a: "「單字遊戲」收錄縱橫填字（Crossword）、字母尋字（Boggle 3×3／4×4）、字海尋寶（Word Search，含 A4 列印）與單字配對消消樂（Word Match：中英快配／聽音配對／記憶翻牌），皆連動您的題庫且通關送積點。「共學小組」提供同卷測驗、線上合作 Boggle、排行榜、預設加油貼圖與卡牌互助，全區嚴格禁止自由打字聊天，讓孩子安心共學！"
  },
  {
    id: "faq-cards-gacha",
    cat: "cards",
    catLabel: "卡牌圖鑑",
    q: "抽卡包需要幾點？抽到重複的卡牌可以怎麼運用？",
    a: "累積測驗、簽到與單字遊戲積點滿 30 點，即可至「卡牌圖鑑」開啟三連抽神秘卡包，收集 N / R / SR / SSR 全系列原創圖鑑；若抽到重複的卡牌，可在「共學小組 → 卡牌互助中心」與同學或家人許願交換（系統會自動為您保留至少 1 張不重複送出）。"
  }
];

export function renderFaqSection(container) {
  if (!container) return;
  let activeCat = "ALL";
  const openFaqIds = new Set();

  const draw = () => {
    const filtered = activeCat === "ALL" ? FAQ_ITEMS : FAQ_ITEMS.filter((it) => it.cat === activeCat);
    container.innerHTML = `
      <div class="space-y-3.5">
        <div class="flex flex-wrap gap-1.5 sm:gap-2">
          ${FAQ_CATEGORIES.map((c) => {
            const cnt = c.key === "ALL"
              ? FAQ_ITEMS.length
              : FAQ_ITEMS.filter((it) => it.cat === c.key).length;
            return `
              <button type="button" data-faq-cat="${c.key}" class="px-3 py-1.5 rounded-xl text-xs font-black border transition cursor-pointer ${
                activeCat === c.key
                  ? "bg-indigoInk text-white border-indigoInk shadow-sm"
                  : "bg-white hover:bg-amber-50 text-inkText border-[#CFD9E7]"
              }">${escapeHtml(c.label)}（${cnt}）</button>
            `;
          }).join("")}
        </div>

        <div class="space-y-2">
          ${filtered.map((item, idx) => {
            const isOpen = openFaqIds.has(item.id);
            return `
              <div class="rounded-2xl border transition overflow-hidden ${
                isOpen
                  ? "border-amber-400 bg-white shadow-sm"
                  : "border-[#D8E0EB] bg-white/95 hover:border-amber-300"
              }">
                <button type="button" data-faq-item="${item.id}" aria-expanded="${isOpen ? "true" : "false"}" class="w-full px-4 py-3 sm:py-3.5 text-left flex items-center justify-between gap-3 cursor-pointer">
                  <div class="flex items-start sm:items-center gap-2.5 min-w-0">
                    <span class="px-2 py-0.5 rounded-md bg-amber-100 text-amber-900 text-[10px] font-black shrink-0">${escapeHtml(item.catLabel)}</span>
                    <span class="text-xs sm:text-sm font-black text-indigoInk leading-snug">Q${idx + 1}. ${escapeHtml(item.q)}</span>
                  </div>
                  <i class="fa-solid fa-chevron-down text-xs text-mutedText shrink-0 transition-transform duration-200 ${isOpen ? "rotate-180 text-amber-700" : ""}"></i>
                </button>
                ${isOpen ? `
                  <div class="px-4 pb-4 pt-2.5 border-t border-amber-100/80 bg-amber-50/20 text-xs sm:text-sm text-inkText leading-relaxed space-y-2 animate-fade-in">
                    ${item.aHtml ? item.aHtml : `<p class="leading-relaxed">${escapeHtml(item.a || "")}</p>`}
                  </div>
                ` : ""}
              </div>
            `;
          }).join("")}
        </div>
      </div>
    `;

    container.querySelectorAll("[data-faq-cat]").forEach((btn) => {
      btn.onclick = () => {
        activeCat = btn.getAttribute("data-faq-cat") || "ALL";
        window.SoundFX?.playTap?.();
        draw();
      };
    });

    container.querySelectorAll("[data-faq-item]").forEach((btn) => {
      btn.onclick = () => {
        const id = btn.getAttribute("data-faq-item");
        if (openFaqIds.has(id)) openFaqIds.delete(id);
        else openFaqIds.add(id);
        window.SoundFX?.playTap?.();
        draw();
      };
    });
  };

  draw();
}

export function renderFeedbackCardHtml() {
  return `
    <section id="p-feedback-card" class="academy-card p-5 sm:p-6 space-y-4 border-2 border-indigo-200/80 bg-gradient-to-br from-white to-indigo-50/40">
      <div>
        <h2 class="font-serif font-black ui-section-title text-indigoInk flex items-center gap-2">
          <i class="fa-solid fa-comment-dots text-indigoInk"></i> 意見回饋與題庫勘誤
        </h2>
        <p class="ui-desc text-mutedText mt-0.5">
          若發現單字中文釋義、英文例句、發音或拼字有誤，或有新功能／英文遊戲許願，歡迎填寫意見回饋表單或聯繫官方 LINE 告訴我們！
        </p>
      </div>

      <div class="flex flex-wrap items-center gap-3">
        <a href="${escapeHtml(FEEDBACK_FORM_URL)}" target="_blank" rel="noopener noreferrer" class="inline-flex items-center gap-2 px-6 py-3 rounded-xl bg-indigoInk hover:bg-indigoLight text-white font-black text-xs sm:text-sm shadow transition btn-storybook">
          <i class="fa-solid fa-up-right-from-square"></i>
          <span>前往填寫意見回饋表單</span>
        </a>
        <a href="${escapeHtml(LINE_SUPPORT_URL)}" target="_blank" rel="noopener noreferrer" class="inline-flex items-center gap-1.5 px-5 py-3 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-black text-xs sm:text-sm shadow-sm transition btn-storybook">
          <i class="fa-brands fa-line text-base"></i>
          <span>官方 LINE 客服 ${escapeHtml(LINE_SUPPORT_ID)}</span>
        </a>
      </div>
    </section>
  `;
}

// 向下相容舊名稱
export function renderLegalFeedbackSection(container) { renderFaqSection(container); }
export function bindLegalFeedbackSection() {}
