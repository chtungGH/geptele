// modules/reading/script.js
// 雲端克漏字閱讀測驗：IndexedDB 版本化快取 ＋ 全文英文朗讀跟讀 ＋ 頁內批改解析 ＋ 繪本學院風

import {
  DB_PATHS,
  getFirebaseDb,
  escapeHtml,
  speakEnglish,
  stopEnglishSpeech,
  getSpeechRate,
  formatRateLabel,
  SLOW_SPEECH_RATE,
  renderRateSelectHtml
} from "../../assets/js/firebaseConfig.js?v=20261212a";
import { fetchVersionedData } from "../../assets/js/localCache.js?v=20261212a";
import { getAccessLimits, openUpgradeGate } from "../../assets/js/accessGate.js?v=20261212a";

export default {
  id: "reading",

  init: async function (container) {
    const db = getFirebaseDb();
    const store = window.UserStore;
    const currentLicenseKey = store?.getState?.()?.userId || localStorage.getItem("boshen_license_key") || "50TEST";

    container.innerHTML = `
      <div class="space-y-4 pb-10 animate-fade-in">
        <!-- 頂部控制與篩選列 -->
        <div class="academy-card p-4 flex flex-col lg:flex-row items-start lg:items-center justify-between gap-3">
          <div class="flex items-center flex-wrap gap-2">
            <button type="button" id="reading-back-btn" class="px-3.5 py-2 rounded-xl bg-paperDark hover:bg-stone-200 border border-[#CFD9E7] font-bold text-xs text-indigoInk transition cursor-pointer">
              <i class="fa-solid fa-arrow-left mr-1"></i> 返回大廳
            </button>

            <label class="flex items-center gap-2 cursor-pointer bg-paper px-3 py-2 rounded-xl border border-[#CFD9E7] font-bold text-indigoInk text-xs">
              <input type="checkbox" id="reading-mode-checkbox" checked class="w-4 h-4 accent-cinnabar rounded" />
              <span>下拉選單模式</span>
            </label>

            <select id="reading-difficulty-filter" class="px-3 py-2 border border-[#CFD9E7] rounded-xl bg-paper font-bold text-indigoInk text-xs focus:outline-none focus:border-indigoInk cursor-pointer">
              <option value="all">全部難度</option>
              <option value="elem1">elem1（基礎）</option>
              <option value="elem2">elem2（中階）</option>
              <option value="elem3">elem3（進階）</option>
            </select>

            <select id="reading-category-filter" class="px-3 py-2 border border-[#CFD9E7] rounded-xl bg-paper font-bold text-indigoInk text-xs focus:outline-none focus:border-indigoInk cursor-pointer">
              <option value="all">全部主題</option>
            </select>

            <div class="relative">
              <i class="fa-solid fa-magnifying-glass absolute left-2.5 top-1/2 -translate-y-1/2 text-[11px] text-mutedText pointer-events-none"></i>
              <input type="text" id="reading-search-input" placeholder="搜尋標題 / 題號..." class="w-36 sm:w-44 pl-7 pr-2.5 py-2 border border-[#CFD9E7] rounded-xl bg-paper font-bold text-indigoInk text-xs focus:outline-none focus:border-indigoInk" />
            </div>

            <div class="flex items-center gap-1">
              <button type="button" id="reading-prev-btn" title="上一篇" class="px-2.5 py-2 rounded-xl bg-paper hover:bg-paperDark border border-[#CFD9E7] text-indigoInk text-xs font-bold transition cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed">
                <i class="fa-solid fa-chevron-left"></i>
              </button>
              <select id="reading-article-selector" class="w-48 sm:w-64 px-3 py-2 border border-[#CFD9E7] rounded-xl bg-paper font-bold text-indigoInk text-xs focus:outline-none focus:border-indigoInk truncate cursor-pointer">
                <option value="">載入文章清單中...</option>
              </select>
              <button type="button" id="reading-next-btn" title="下一篇" class="px-2.5 py-2 rounded-xl bg-paper hover:bg-paperDark border border-[#CFD9E7] text-indigoInk text-xs font-bold transition cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed">
                <i class="fa-solid fa-chevron-right"></i>
              </button>
              <span id="reading-count-badge" class="text-[11px] font-bold text-mutedText px-1.5 whitespace-nowrap"></span>
            </div>

            ${renderRateSelectHtml("reading-rate-select", getSpeechRate())}
          </div>
          <h2 class="font-serif font-black text-indigoInk text-base shrink-0">
            <i class="fa-solid fa-book-open-reader text-indigoLight mr-1.5"></i>GEPT 克漏字閱讀測驗
          </h2>
        </div>

        <!-- 主閱讀內容區 -->
        <div class="academy-card p-5 sm:p-7 space-y-6">
          <div id="reading-trial-banner" class="hidden flex flex-wrap items-center justify-between gap-2 p-3.5 rounded-2xl bg-amber-50 border border-amber-300 text-xs text-amber-950">
            <span><i class="fa-solid fa-lock text-amber-600 mr-1"></i>試用版開放 2 篇 elem1 基礎閱讀測驗，開通序號可解鎖全部難度與文章</span>
            <button type="button" id="reading-upgrade-btn" class="px-3 py-1.5 rounded-xl bg-cinnabar hover:bg-cinnabarHover text-white font-black shrink-0 cursor-pointer">輸入序號</button>
          </div>
          <div id="reading-content-area" class="space-y-6">
            <div class="text-center text-mutedText py-10 text-sm font-bold">
              <i class="fa-solid fa-spinner fa-spin mr-1.5"></i>正在載入閱讀測驗文章...
            </div>
          </div>
        </div>
      </div>
    `;

    container.querySelector("#reading-back-btn").onclick = () => {
      stopEnglishSpeech();
      window.location.hash = "lobby";
    };

    let allClozeQuizzes = {};
    let filteredArticleKeys = [];
    let currentQuizKey = null;
    const submittedQuizKeys = new Set();

    function shuffleArray(array) {
      const arr = [...array];
      for (let i = arr.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [arr[i], arr[j]] = [arr[j], arr[i]];
      }
      return arr;
    }

    const area = container.querySelector("#reading-content-area");
    const diffFilter = container.querySelector("#reading-difficulty-filter");
    const categoryFilter = container.querySelector("#reading-category-filter");
    const searchInput = container.querySelector("#reading-search-input");
    const articleSelector = container.querySelector("#reading-article-selector");
    const prevBtn = container.querySelector("#reading-prev-btn");
    const nextBtn = container.querySelector("#reading-next-btn");
    const countBadge = container.querySelector("#reading-count-badge");
    const modeCheckbox = container.querySelector("#reading-mode-checkbox");
    const rateSelector = container.querySelector("#reading-rate-select");
    let sessionRate = getSpeechRate();

    function getSortTitle(quiz) {
      return String(quiz?.Title_E || quiz?.Title_C || quiz?.Title_CHT || "").trim();
    }

    function compareByTitleAZ(aKey, bKey) {
      const tA = getSortTitle(allClozeQuizzes[aKey]);
      const tB = getSortTitle(allClozeQuizzes[bKey]);
      const cmp = tA.localeCompare(tB, "en", { sensitivity: "base", numeric: true });
      return cmp !== 0 ? cmp : String(aKey).localeCompare(String(bKey), "en", { numeric: true });
    }

    function updateNavButtons() {
      const idx = filteredArticleKeys.indexOf(currentQuizKey);
      const total = filteredArticleKeys.length;
      if (prevBtn) prevBtn.disabled = idx <= 0;
      if (nextBtn) nextBtn.disabled = idx < 0 || idx >= total - 1;
      if (countBadge) {
        countBadge.textContent = total > 0 ? `${idx + 1} / ${total} 篇` : "0 篇";
      }
    }

    if (rateSelector) {
      rateSelector.onchange = () => {
        sessionRate = Number(rateSelector.value) || 1.1;
        const lbl = container.querySelector("#reading-rate-tag");
        if (lbl) lbl.textContent = formatRateLabel(sessionRate);
      };
    }

    diffFilter.onchange = () => { stopEnglishSpeech(); populateArticleSelector(); };
    if (categoryFilter) categoryFilter.onchange = () => { stopEnglishSpeech(); populateArticleSelector(); };
    if (searchInput) searchInput.oninput = () => { stopEnglishSpeech(); populateArticleSelector(); };
    articleSelector.onchange = (e) => { stopEnglishSpeech(); switchArticle(e.target.value); };
    if (prevBtn) {
      prevBtn.onclick = () => {
        const idx = filteredArticleKeys.indexOf(currentQuizKey);
        if (idx > 0) { stopEnglishSpeech(); switchArticle(filteredArticleKeys[idx - 1]); }
      };
    }
    if (nextBtn) {
      nextBtn.onclick = () => {
        const idx = filteredArticleKeys.indexOf(currentQuizKey);
        if (idx >= 0 && idx < filteredArticleKeys.length - 1) { stopEnglishSpeech(); switchArticle(filteredArticleKeys[idx + 1]); }
      };
    }
    modeCheckbox.onchange = () => {
      stopEnglishSpeech();
      if (currentQuizKey && allClozeQuizzes[currentQuizKey]) {
        renderClozeQuizContent(allClozeQuizzes[currentQuizKey], modeCheckbox.checked);
      }
    };

    try {
      const accessLimits = getAccessLimits();
      const data = await fetchVersionedData(db, {
        cacheKey: "reading_quizzes_v1",
        versionKey: "reading_quizzes",
        dbPath: DB_PATHS.READING_QUIZZES
      });

      if (!data) {
        area.innerHTML = `<p class="text-cinnabar text-center py-6 font-bold">目前雲端尚未找到閱讀測驗資料。</p>`;
        return;
      }

      if (accessLimits.isTrial) {
        const targetDiff = (accessLimits.readingDifficulty || "elem1").toLowerCase();
        const elem1Keys = Object.keys(data)
          .filter((k) => {
            const q = data[k];
            return q && String(q.difficulty || "").toLowerCase() === targetDiff && normalizeQuizQuestions(q).length > 0;
          })
          .sort((a, b) => String(data[a]?.Title_E || "").localeCompare(String(data[b]?.Title_E || ""), "en", { sensitivity: "base", numeric: true }));
        const trialKeys = elem1Keys.slice(0, accessLimits.readingLimit);
        allClozeQuizzes = {};
        trialKeys.forEach((k) => { allClozeQuizzes[k] = data[k]; });

        diffFilter.innerHTML = `<option value="elem1">elem1（試用開放 ${trialKeys.length} 篇）</option>`;
        diffFilter.value = "elem1";
        categoryFilter?.classList.add("hidden");
        searchInput?.parentElement?.classList.add("hidden");
        container.querySelector("#reading-trial-banner")?.classList.remove("hidden");
        const upBtn = container.querySelector("#reading-upgrade-btn");
        if (upBtn) upBtn.onclick = () => openUpgradeGate();
      } else {
        allClozeQuizzes = data;
        if (categoryFilter) {
          const cats = Array.from(new Set(
            Object.values(allClozeQuizzes)
              .filter((q) => normalizeQuizQuestions(q).length > 0)
              .map((q) => String(q?.category || "").trim())
              .filter(Boolean)
          )).sort((a, b) => a.localeCompare(b, "zh-Hant"));
          categoryFilter.innerHTML = `<option value="all">全部主題</option>` +
            cats.map((c) => `<option value="${escapeHtml(c)}">${escapeHtml(c)}</option>`).join("");
        }
      }
      populateArticleSelector();
    } catch (err) {
      area.innerHTML = `<p class="text-cinnabar text-center py-6 font-bold">載入失敗：${escapeHtml(err.message)}</p>`;
    }

    function populateArticleSelector() {
      const level = diffFilter.value;
      const cat = categoryFilter ? categoryFilter.value : "all";
      const kw = (searchInput ? searchInput.value : "").trim().toLowerCase();

      articleSelector.innerHTML = "";
      const keys = Object.keys(allClozeQuizzes).filter((key) => {
        const quiz = allClozeQuizzes[key];
        return normalizeQuizQuestions(quiz).length > 0;
      });
      const filteredKeys = keys
        .filter((key) => {
          const quiz = allClozeQuizzes[key];
          if (level !== "all" && String(quiz?.difficulty || "").toLowerCase() !== level.toLowerCase()) return false;
          if (cat !== "all" && String(quiz?.category || "").trim() !== cat) return false;
          if (kw) {
            const hay = `${key} ${quiz?.quiz_id || ""} ${quiz?.Title_E || ""} ${quiz?.Title_C || ""} ${quiz?.Title_CHT || ""} ${quiz?.category || ""}`.toLowerCase();
            if (!hay.includes(kw)) return false;
          }
          return true;
        })
        .sort(compareByTitleAZ);

      if (filteredKeys.length === 0) {
        filteredArticleKeys = [];
        articleSelector.innerHTML = `<option value="">無符合條件的文章</option>`;
        area.innerHTML = `<p class="text-mutedText text-center py-8 font-bold">找不到符合篩選條件的文章，請放寬難度、主題或搜尋關鍵字。</p>`;
        currentQuizKey = null;
        updateNavButtons();
        return;
      }

      filteredArticleKeys = filteredKeys;

      const groups = new Map();
      filteredKeys.forEach((key) => {
        const title = getSortTitle(allClozeQuizzes[key]);
        const firstChar = title.charAt(0).toUpperCase();
        const groupLabel = /[A-Z]/.test(firstChar) ? firstChar : "#";
        if (!groups.has(groupLabel)) groups.set(groupLabel, []);
        groups.get(groupLabel).push(key);
      });

      groups.forEach((groupKeys, label) => {
        const optgroup = document.createElement("optgroup");
        optgroup.label = `${label}（${groupKeys.length} 篇）`;
        groupKeys.forEach((key) => {
          const quiz = allClozeQuizzes[key];
          const option = document.createElement("option");
          option.value = key;
          const diffTag = quiz.difficulty ? `[${quiz.difficulty}] ` : "";
          option.textContent = diffTag + (quiz.Title_E || quiz.Title_C || quiz.Title_CHT || key);
          optgroup.appendChild(option);
        });
        articleSelector.appendChild(optgroup);
      });

      currentQuizKey = filteredKeys.includes(currentQuizKey) ? currentQuizKey : filteredKeys[0];
      articleSelector.value = currentQuizKey;
      updateNavButtons();
      renderClozeQuizContent(allClozeQuizzes[currentQuizKey], modeCheckbox.checked);
    }

    function switchArticle(quizKey) {
      if (allClozeQuizzes[quizKey]) {
        currentQuizKey = quizKey;
        articleSelector.value = quizKey;
        updateNavButtons();
        renderClozeQuizContent(allClozeQuizzes[currentQuizKey], modeCheckbox.checked);
      }
    }

    function getNextArticleKey() {
      if (filteredArticleKeys.length <= 1) return null;
      const currentIdx = filteredArticleKeys.indexOf(currentQuizKey);
      for (let offset = 1; offset < filteredArticleKeys.length; offset++) {
        const candidateKey = filteredArticleKeys[(currentIdx + offset) % filteredArticleKeys.length];
        if (!submittedQuizKeys.has(`${candidateKey}_dd`) && !submittedQuizKeys.has(`${candidateKey}_mc`)) {
          return candidateKey;
        }
      }
      return filteredArticleKeys[(currentIdx + 1) % filteredArticleKeys.length];
    }

    function getDifficultyLabel(diff) {
      const d = String(diff || "elem1").toLowerCase();
      if (d === "elem1") return "elem1（基礎）";
      if (d === "elem2") return "elem2（中階）";
      if (d === "elem3") return "elem3（進階）";
      return diff || "基礎";
    }

    function normalizeQuizQuestions(quiz) {
      if (!quiz || typeof quiz !== "object") return [];
      if (Array.isArray(quiz.questions) && quiz.questions.length > 0) {
        return quiz.questions
          .map((q, idx) => {
            const id = Number(q?.id) || idx + 1;
            const answer = String(q?.answer || q?.target_word || "").trim();
            const rawOpts = Array.isArray(q?.options)
              ? q.options
              : String(q?.options || "")
                  .split(/[\|,，;；\/]+/)
                  .map((s) => s.trim())
                  .filter(Boolean);
            return {
              id,
              blank_key: String(q?.blank_key || `blank_${id}`),
              answer,
              options: rawOpts.length > 0 ? rawOpts : (answer ? [answer] : []),
              explanation: String(q?.explanation || "").trim()
            };
          })
          .filter((q) => q.answer || q.options.length > 0);
      }

      const out = [];
      for (let n = 1; n <= 10; n++) {
        const ans = String(quiz[`q${n}_word`] ?? quiz[`q${n}_answer`] ?? quiz[`answer_${n}`] ?? quiz[`word_${n}`] ?? "").trim();
        if (!ans) continue;
        const rawOpts = quiz[`q${n}_options`] ?? quiz[`options_${n}`] ?? "";
        const opts = Array.isArray(rawOpts)
          ? rawOpts.map((s) => String(s || "").trim()).filter(Boolean)
          : String(rawOpts)
              .split(/[\|,，;；\/]+/)
              .map((s) => s.trim())
              .filter(Boolean);
        out.push({
          id: n,
          blank_key: `blank_${n}`,
          answer: ans,
          options: opts.length > 0 ? opts : [ans],
          explanation: String(quiz[`q${n}_explanation`] ?? quiz[`explanation_${n}`] ?? "").trim()
        });
      }
      return out;
    }

    function buildFullCompletedEssay(quiz) {
      let full = String(quiz?.essay || "");
      const questions = normalizeQuizQuestions(quiz);
      questions.forEach((q) => {
        full = full.replace(`{${q.blank_key}}`, String(q.answer || "").trim());
      });
      return full.replace(/\s+/g, " ").trim();
    }

    function renderClozeQuizContent(quiz, isDropdownMode) {
      let formattedPassage = quiz.essay || "";
      let interactiveQuestionsHtml = "";
      const questions = normalizeQuizQuestions(quiz);
      const hasQuestions = questions.length > 0;

      if (!hasQuestions) {
        formattedPassage = formattedPassage.replace(
          /\{blank_(\d+)\}/g,
          (_, num) => `<span class="font-black text-cinnabar px-1.5 py-0.5 rounded bg-amber-100/80 border-b-2 border-cinnabar">(${num}) ______</span>`
        );
      } else if (isDropdownMode) {
        questions.forEach((q) => {
          let optionsHtml = `<span class="inline-flex items-center flex-wrap gap-1 align-middle"><select id="ans_${q.id}" class="mx-1 px-2.5 py-1 border-2 border-[#B8C6DA] rounded-lg bg-white font-bold text-indigoInk focus:outline-none focus:border-cinnabar shadow-sm cursor-pointer">`;
          optionsHtml += `<option value="">(${q.id}) 請選擇</option>`;
          if (Array.isArray(q.options)) {
            shuffleArray(q.options).forEach((opt) => {
              optionsHtml += `<option value="${escapeHtml(opt)}">${escapeHtml(opt)}</option>`;
            });
          }
          optionsHtml += `</select><span id="ans_badge_${q.id}" class="hidden text-xs font-black px-2 py-0.5 rounded-md"></span></span>`;
          formattedPassage = formattedPassage.replace(`{${q.blank_key}}`, optionsHtml);
        });
      } else {
        questions.forEach((q) => {
          formattedPassage = formattedPassage.replace(
            `{${q.blank_key}}`,
            `<span class="font-black text-cinnabar px-1.5 py-0.5 rounded bg-amber-100/80 border-b-2 border-cinnabar">(${q.id}) ______</span>`
          );
        });
        questions.forEach((q) => {
          const shuffledOpts = Array.isArray(q.options) ? shuffleArray(q.options) : [];
          const optionsHtml = shuffledOpts.map((opt, optIdx) => `
            <label class="reading-radio-opt flex items-center p-3 rounded-xl border-2 border-[#CFD9E7] hover:border-indigoInk/60 cursor-pointer transition font-bold text-sm bg-white text-inkText" data-qid="${q.id}" data-val="${escapeHtml(opt)}">
              <input type="radio" name="question_${q.id}" value="${escapeHtml(opt)}" class="w-4 h-4 accent-cinnabar shrink-0" />
              <span class="ml-2.5">(${String.fromCharCode(65 + optIdx)}) ${escapeHtml(opt)}</span>
            </label>
          `).join("");
          interactiveQuestionsHtml += `
            <div class="space-y-3 p-4 sm:p-5 bg-paperDark/55 rounded-2xl border border-[#D8E0EB]" data-question-box="${q.id}">
              <div class="font-black text-indigoInk text-sm sm:text-base">第 ${q.id} 題：請選出最適當的答案</div>
              <div class="grid grid-cols-1 sm:grid-cols-2 gap-2.5">${optionsHtml}</div>
            </div>
          `;
        });
      }

      const processedPassageHtml = formattedPassage
        .split("\n")
        .filter((p) => p.trim())
        .map((p) => `<p class="mb-3" style="text-indent: 2em; line-height: 2.2;">${p.trim()}</p>`)
        .join("");

      const hasNextArticle = Boolean(getNextArticleKey());

      area.innerHTML = `
        <div class="space-y-6">
          <div class="flex flex-wrap items-start justify-between gap-3 pb-3 border-b border-[#E9EFF6]">
            <div>
              <span class="seal-stamp text-[11px] px-2.5 py-0.5">${escapeHtml(getDifficultyLabel(quiz.difficulty))}</span>
              <h3 class="font-serif text-xl sm:text-2xl font-black text-indigoInk mt-1.5">${escapeHtml(quiz.Title_E || "閱讀克漏字測驗")}</h3>
              <p class="text-xs text-mutedText mt-0.5 font-bold">中文標題：${escapeHtml(quiz.Title_C || quiz.Title_CHT || "未提供")}</p>
            </div>
            <div class="flex flex-wrap items-center gap-2">
              <button type="button" id="reading-speak-full-btn" class="hidden speak-btn px-3 py-1.5 rounded-full bg-white hover:bg-amber-50 border border-[#CFD9E7] text-xs font-bold text-indigoInk shadow-sm cursor-pointer">
                <i class="fa-solid fa-volume-high mr-1"></i>朗讀全文 (<span id="reading-rate-tag">${formatRateLabel(sessionRate)}</span>)
              </button>
              <button type="button" id="reading-speak-slow-btn" class="hidden speak-btn px-3 py-1.5 rounded-full bg-white hover:bg-amber-50 border border-[#CFD9E7] text-xs font-bold text-indigoInk shadow-sm cursor-pointer">
                <i class="fa-solid fa-ear-listen mr-1"></i>慢速跟讀 (${formatRateLabel(SLOW_SPEECH_RATE)})
              </button>
              <button type="button" id="reading-stop-speak-btn" class="hidden px-3 py-1.5 rounded-full bg-rose-50 hover:bg-rose-100 border border-rose-200 text-xs font-bold text-cinnabar cursor-pointer">
                <i class="fa-solid fa-stop mr-1"></i>停止
              </button>
            </div>
          </div>

          <div class="space-y-2">
            <h4 class="font-black text-indigoInk text-sm flex items-center gap-1.5">
              <i class="fa-solid fa-book-open text-cinnabar"></i> 閱讀文章
            </h4>
            <div class="text-inkText leading-relaxed text-base sm:text-lg bg-paperDark/45 p-5 sm:p-6 rounded-2xl border border-[#CFD9E7] shadow-inner">
              ${processedPassageHtml}
            </div>
          </div>

          ${!hasQuestions ? `
            <div class="p-4 rounded-2xl bg-amber-50 border border-amber-300 text-xs sm:text-sm text-amber-950 font-bold">
              <i class="fa-solid fa-triangle-exclamation text-amber-600 mr-1.5"></i>此篇目目前缺少雲端題組資料（questions），請更新試算表同步腳本後執行「同步閱讀測驗」以恢復克漏字選項與解析。
            </div>
          ` : (!isDropdownMode ? `
            <div class="space-y-4 pt-1">
              <h4 class="font-black text-indigoInk text-sm"><i class="fa-solid fa-pen-to-square text-jade mr-1.5"></i>題目作答</h4>
              ${interactiveQuestionsHtml}
            </div>
          ` : "")}

          <div id="reading-submit-bar" class="flex justify-end border-t border-[#E9EFF6] pt-4 ${hasQuestions ? "" : "hidden"}">
            <button type="button" id="submit-reading-btn" class="w-full sm:w-auto px-8 py-3.5 bg-cinnabar hover:bg-cinnabarHover text-white font-black rounded-xl shadow transition cursor-pointer btn-storybook">
              <i class="fa-solid fa-check-circle mr-1.5"></i>送出交卷並看解析
            </button>
          </div>

          <!-- 頁內成績結算卡 -->
          <div id="reading-score-card" class="hidden p-5 rounded-2xl border-2 border-jade/40 bg-emerald-50/80 shadow-sm space-y-2">
            <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <span class="inline-block px-2.5 py-0.5 rounded-full text-[11px] font-black bg-emerald-100 text-jade border border-emerald-300">本篇測驗結算</span>
                <div id="reading-score-display" class="text-xl font-black text-indigoInk mt-1"></div>
              </div>
              <span id="reading-sync-badge" class="text-xs font-bold text-jade bg-white border border-emerald-200 px-3 py-1 rounded-full self-start sm:self-center">
                ✓ 成績已同步
              </span>
            </div>
            <p class="text-xs text-mutedText">交卷後已開放右上角「朗讀全文／慢速跟讀」，可邊看解析邊練聽力！</p>
          </div>

          <!-- 逐題解析、中文翻譯與收尾列 -->
          <div id="reading-explanation-container" class="hidden space-y-6 pt-1">
            <div>
              <h4 class="font-serif text-lg font-black text-indigoInk mb-3"><i class="fa-solid fa-list-check text-cinnabar mr-1.5"></i>逐題解析</h4>
              <div id="reading-explanation-list" class="space-y-3"></div>
            </div>
            <div class="border-t border-[#E9EFF6] pt-4">
              <h4 class="font-serif text-lg font-black text-indigoInk mb-2"><i class="fa-solid fa-language text-jade mr-1.5"></i>中文翻譯</h4>
              <div class="text-inkText bg-paperDark/55 p-5 rounded-2xl whitespace-pre-line border border-[#D8E0EB] leading-relaxed text-sm sm:text-base">${escapeHtml(quiz.CHTessay || "暫無中文翻譯")}</div>
            </div>
            <div class="border-t border-[#E9EFF6] pt-5 flex flex-col sm:flex-row items-stretch sm:items-center justify-end gap-3">
              <button type="button" id="reading-lobby-btn" class="px-5 py-3 rounded-xl bg-paperDark hover:bg-stone-200 border border-[#CFD9E7] text-indigoInk font-bold text-sm transition cursor-pointer">
                <i class="fa-solid fa-house mr-1"></i>返回學習大廳
              </button>
              <button type="button" id="reading-retry-btn" class="px-5 py-3 rounded-xl bg-amber-50 hover:bg-amber-100 border border-amber-300 text-amber-900 font-bold text-sm transition cursor-pointer">
                <i class="fa-solid fa-rotate-right mr-1"></i>重做本篇
              </button>
              ${hasNextArticle ? `
                <button type="button" id="reading-next-article-btn" class="px-6 py-3 rounded-xl bg-indigoInk hover:bg-indigoLight text-white font-black text-sm shadow transition cursor-pointer btn-storybook">
                  繼續挑戰下一篇 <i class="fa-solid fa-arrow-right ml-1"></i>
                </button>
              ` : ""}
            </div>
          </div>
        </div>
      `;

      const fullText = buildFullCompletedEssay(quiz);
      const speakFullBtn = container.querySelector("#reading-speak-full-btn");
      const speakSlowBtn = container.querySelector("#reading-speak-slow-btn");
      const stopSpeakBtn = container.querySelector("#reading-stop-speak-btn");

      if (speakFullBtn) {
        speakFullBtn.onclick = () => speakEnglish(fullText, { rate: sessionRate, triggerEl: speakFullBtn, userInitiated: true });
      }
      if (speakSlowBtn) {
        speakSlowBtn.onclick = () => speakEnglish(fullText, { rate: SLOW_SPEECH_RATE, triggerEl: speakSlowBtn, userInitiated: true });
      }
      if (stopSpeakBtn) {
        stopSpeakBtn.onclick = () => stopEnglishSpeech();
      }

      container.querySelector("#submit-reading-btn").onclick = () => submitReadingQuiz(quiz, isDropdownMode);
      container.querySelector("#reading-lobby-btn").onclick = () => { stopEnglishSpeech(); window.location.hash = "lobby"; };
      container.querySelector("#reading-retry-btn").onclick = () => {
        stopEnglishSpeech();
        renderClozeQuizContent(quiz, modeCheckbox.checked);
        window.scrollTo({ top: 0, behavior: "smooth" });
      };
      const nextBtn = container.querySelector("#reading-next-article-btn");
      if (nextBtn) {
        nextBtn.onclick = () => {
          stopEnglishSpeech();
          const nextKey = getNextArticleKey();
          if (nextKey) {
            switchArticle(nextKey);
            window.scrollTo({ top: 0, behavior: "smooth" });
          }
        };
      }
    }

    async function submitReadingQuiz(quiz, isDropdownMode) {
      const questions = normalizeQuizQuestions(quiz);
      if (!Array.isArray(questions) || questions.length === 0) return;

      let unansweredCount = 0;
      questions.forEach((q) => {
        if (isDropdownMode) {
          const sel = container.querySelector(`#ans_${q.id}`);
          if (!sel || !sel.value) unansweredCount++;
        } else if (!container.querySelector(`input[name="question_${q.id}"]:checked`)) {
          unansweredCount++;
        }
      });

      if (unansweredCount > 0) {
        const proceed = window.confirm(`還有 ${unansweredCount} 題尚未作答，確定要直接交卷看解析嗎？`);
        if (!proceed) return;
      }

      container.querySelector("#reading-submit-bar")?.classList.add("hidden");
      container.querySelector("#reading-speak-full-btn")?.classList.remove("hidden");
      container.querySelector("#reading-speak-slow-btn")?.classList.remove("hidden");
      container.querySelector("#reading-stop-speak-btn")?.classList.remove("hidden");

      let quizScore = 0;
      let correctCount = 0;
      const totalQuestions = questions.length;
      const pointsPerQuestion = Math.round(100 / totalQuestions);
      let explanationHtml = "";

      questions.forEach((q) => {
        const correctAns = String(q.answer || "").trim();
        let userSelect = "";

        if (isDropdownMode) {
          const sel = container.querySelector(`#ans_${q.id}`);
          const badge = container.querySelector(`#ans_badge_${q.id}`);
          userSelect = sel ? sel.value : "";
          const isCorrect = userSelect.trim().toLowerCase() === correctAns.toLowerCase();
          if (sel) {
            sel.disabled = true;
            sel.classList.remove("border-[#B8C6DA]", "text-indigoInk");
            sel.classList.add(isCorrect ? "border-jade" : "border-cinnabar", isCorrect ? "bg-emerald-50" : "bg-rose-50", isCorrect ? "text-emerald-900" : "text-rose-900");
          }
          if (badge) {
            badge.classList.remove("hidden");
            badge.textContent = isCorrect ? "✓" : `正解：${correctAns}`;
            badge.className = isCorrect
              ? "text-xs font-black px-1.5 py-0.5 rounded-md bg-emerald-100 border border-emerald-300 text-jade"
              : "text-xs font-black px-2 py-0.5 rounded-md bg-emerald-100 border border-emerald-300 text-emerald-900";
          }
        } else {
          const radios = container.querySelectorAll(`input[name="question_${q.id}"]`);
          const selected = container.querySelector(`input[name="question_${q.id}"]:checked`);
          userSelect = selected ? selected.value : "";
          const isCorrect = userSelect.trim().toLowerCase() === correctAns.toLowerCase();
          radios.forEach((r) => {
            r.disabled = true;
            const label = r.closest(".reading-radio-opt");
            if (!label) return;
            const optVal = String(r.value || "").trim().toLowerCase();
            label.classList.remove("border-[#CFD9E7]", "hover:border-indigoInk/60");
            if (optVal === correctAns.toLowerCase()) label.classList.add("border-jade", "bg-emerald-50", "text-emerald-950");
            else if (r.checked && !isCorrect) label.classList.add("border-cinnabar", "bg-rose-50", "text-rose-950");
            else label.classList.add("border-[#D8E0EB]", "opacity-70");
          });
        }

        const isCorrect = userSelect.trim().toLowerCase() === correctAns.toLowerCase();
        if (isCorrect) {
          quizScore += pointsPerQuestion;
          correctCount++;
        }

        explanationHtml += `
          <div class="p-4 rounded-2xl border ${isCorrect ? "bg-emerald-50/70 border-emerald-200" : "bg-rose-50/70 border-rose-200"}">
            <div class="font-bold mb-1 flex items-center flex-wrap gap-2 text-sm">
              <span class="text-indigoInk">第 ${q.id} 題：正確答案為「<strong class="text-jade font-black">${escapeHtml(correctAns)}</strong>」</span>
              ${isCorrect
                ? `<span class="text-jade font-black text-xs px-2 py-0.5 rounded-full bg-emerald-100">✓ 答對</span>`
                : `<span class="text-cinnabar font-black text-xs px-2 py-0.5 rounded-full bg-rose-100">✗ 你的答案：${escapeHtml(userSelect || "未作答")}</span>`}
            </div>
            <div class="text-mutedText text-xs sm:text-sm leading-relaxed">${escapeHtml(q.explanation || "暫無詳細解析")}</div>
          </div>
        `;
      });

      if (correctCount === totalQuestions && totalQuestions > 0) quizScore = 100;
      if (quizScore >= 60) window.SoundFX?.playVictory?.();
      else window.SoundFX?.playWrong?.();

      const level = quiz.difficulty || "elem1";
      const fallbackPoints = store?.calcPracticePoints ? store.calcPracticePoints("reading", correctCount, { level }) : correctCount * 5;
      let earnedPoints = 0;
      const sessionKey = `${currentQuizKey || quiz.Title_E || "article"}_${isDropdownMode ? "dd" : "mc"}`;
      const alreadySubmitted = submittedQuizKeys.has(sessionKey);

      if (!alreadySubmitted) {
        submittedQuizKeys.add(sessionKey);
        earnedPoints = fallbackPoints;
        try {
          if (typeof window.recordPracticeResult === "function") {
            const res = await window.recordPracticeResult("reading", { correctCount, level }, { resetStreakBefore: true });
            if (res && typeof res.earnedPoints === "number") earnedPoints = res.earnedPoints;
          }
          const activeId = store?.getState?.()?.userId || currentLicenseKey;
          const latestPoints = store?.getState?.()?.profile?.points;
          if (activeId && activeId !== "GUEST" && activeId !== "50TEST" && typeof latestPoints === "number") {
            await db.ref(`licenses/${activeId}`).update({ coins: latestPoints }).catch(() => {});
          }
          window.forceSyncHeaderFromStore?.();
        } catch (err) {
          console.error("閱讀測驗同步失敗:", err);
        }
      }

      const pointsLabel = alreadySubmitted ? "本篇已計分，重複練習 +0 點" : `獲得 +${earnedPoints} 點`;
      const scoreCard = container.querySelector("#reading-score-card");
      const scoreDisplay = container.querySelector("#reading-score-display");
      const syncBadge = container.querySelector("#reading-sync-badge");

      if (scoreDisplay) {
        scoreDisplay.innerHTML = `${quizScore} 分 <span class="text-sm font-bold text-mutedText ml-1">（答對 ${correctCount} / ${totalQuestions} 題｜<span class="text-cinnabar font-black">${pointsLabel}</span>）</span>`;
      }
      if (syncBadge) syncBadge.textContent = alreadySubmitted ? "✓ 重複練習模式" : "✓ 成績與點數已同步";
      scoreCard?.classList.remove("hidden");

      container.querySelector("#reading-explanation-list").innerHTML = explanationHtml;
      container.querySelector("#reading-explanation-container").classList.remove("hidden");
      scoreCard?.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  },

  destroy: function () {
    stopEnglishSpeech();
  }
};
