// assets/js/boggleEngine.js?v=20261210m
// GEPT Oxford Club — 經典 3×3 / 4×4 Boggle 尋字引擎
// Wordshake 風格：單字母 Q、8 方向相鄰連線、22,623 字孩童友善標準英文詞典 ＋ GEPT 優先埋字 ＋ Trie+DFS 毫秒級全盤掃描

import { getWordText, getWordPos } from "./wordMastery.js?v=20261210d";

export const BOGGLE_SIZES = [
  { key: 3, size: 3, label: "3×3 入門盤" },
  { key: 4, size: 4, label: "4×4 標準盤" }
];

export const BOGGLE_TIME_MODES = [
  { key: "120", label: "⏱️ 限時 2 分鐘", seconds: 120 },
  { key: "180", label: "⏱️ 限時 3 分鐘", seconds: 180 },
  { key: "0", label: "♾️ 不限時自由找", seconds: 0 }
];

const EXTERNAL_DICT_URL = "./assets/data/boggle_words_en.txt?v=20261210g";

// 極精簡離線保底字表（僅於外部詞典檔暫時無法 fetch 時啟用）
const FALLBACK_MIN_WORDS = (
  "ace act add age ago aid aim air all and ant any ape are arm art ask ate " +
  "bad bag bar bat bed bee beep beet big bin bit box boy bus but buy " +
  "can cap car cat cow cup cut dad day did dig dog dry ear eat egg end eye " +
  "fan far fat fed few fig fin fit fix fly fog for fox fun gap gas get got gum gun " +
  "had ham has hat hay hen her hid him hip his hit hop hot how hug hum hut ice ill ink " +
  "jam jar jaw jet job jog joy jug key kid kit lab lap law lay led leg let lid lie lip lit log lot low " +
  "mad man map mat may men met mix mob mom mop mud mug nap net new nod not now nut oak oar oat odd off oil old one our out owl own " +
  "pad pal pan pat paw pay pea pen pet pie pig pin pit pop pot pub pup put " +
  "rag ram ran rap rat raw ray red rib rid rig rim rip rob rod rot row rub rug rum run " +
  "sad sag sat saw say sea see set sew she shy sin sip sir sit six ski sky sly sob son sow spy sub sue sum sun " +
  "tab tag tan tap tar tax tea ten the tie tin tip toe ton too top tow toy try tub tug two " +
  "use van vat vet vow war was wax way web wed wet who why wig win wit won woo wow yak yam yap yes yet yew zip zoo " +
  "able acid area army away baby back bake ball band bank bare bark base bath bead beak beam bean bear beat beef been beer bell belt bend best bike bill bind bird bite blow blue boat body boil bold bone book boom boot bore born boss both bowl " +
  "cafe cage cake call calm came camp card care cart case cash cast cats cave cell cent chat chef chew chin chip chop city clap claw clay clip club clue coal coat code coil coin cold comb come cone cook cool cope copy cord core cork corn cost cozy crab crew crib crop crow cube cuff cure curl cute " +
  "dark date dawn dead deal dean dear debt deck deed deep deer desk dial dice diet dime dine dirt dish disk dive dock dogs doll dome done doom door dose down drag draw drew drip drop drum dual duck dude duet duke dull dumb dump dune dusk dust duty " +
  "each earl earn ears ease east easy eats echo edge edit else envy epic even ever evil exam exit face fact fade fail fair fake fall fame fang fare farm fast fate fear feat feed feel feet fell felt fend fern file fill film find fine fire firm fish fist five flag flap flat flaw flea fled flee flew flip flow foam fold folk fond font food fool foot ford fork form fort foul four fowl free frog from fuel full fume fund fury fuse fuss " +
  "gain gale game gang gate gave gaze gear gene germ gift girl gist give glad glee glow glue goal goat gold golf gone gong good gown grab grad gram gray grew grey grid grim grin grip grit grow grub gulf gull gulp guru gush gust " +
  "hail hair half hall halo halt hand hang hard hare harm harp hart hash hate haul have hawk haze head heal heap hear heat heed heel heir held hell helm help herb herd here hero hide high hike hill hilt hind hint hire hive hold hole holy home hone hood hoof hook hoop hoot hope horn hose host hour howl huge hull hump hung hunt hurl hurt hush husk " +
  "icon idea idle idol inch info into iron isle itch item jack jade jail jamb jazz jean jeep jeer jerk jest jibe jilt jive jobs join joke jolt judo jump junk jury just " +
  "kale keel keen keep kelp kept kick kids kill kiln kilo kilt kind king kiss kite kiwi knee knew knit knob knot know " +
  "lace lack lacy lady laid lain lair lake lamb lame lamp land lane lank lard lark lash lass last late lava lawn laws lazy lead leaf leak lean leap left legs lend lens lent less lest liar lice lick lids lied lies life lift like lily limb lime limp line ling link lint lion lips lisp list live load loaf loam loan lobe lock lode loft logo lone long look loom loon loop loot lord lore lose loss lost lots loud lout love luck luge lull lump luna lung lure lurk lush lust lute lynx lyre " +
  "mace made maid mail maim main make male mall malt mama mane many maps mare mark mars mart mash mask mass mast mate math maul maze mead meal mean meat meek meet meld melt meme memo mend menu mere mesh mess meta mete mica mice mild mile milk mill mime mind mine mini mink mint mire miss mist mite mitt moan moat mock mode mold mole molt monk mood moon moor moot mope more morn moss most mote moth move mown much muck muff mule mull musk must mute mutt myth " +
  "nail name nape navy near neat neck need neon nerd ness nest news newt next nice nick nigh nine node noon norm nose nosy note noun nova nude nuke null numb " +
  "oath obey oboe odds odor okay okra omen omit once only onto onus onyx ooze opal open oral orca oval oven over ovum oxen " +
  "pace pack pact page paid pail pain pair pale pall palm pane pang pant papa pare park part pass past pate path pave pawl pawn peak peal pear peas peat peck peek peel peep peer pelt pend pens pent peon perk perm pest pets phew pick pied pier pigs pike pile pill pine ping pink pint pion pipe pita pith pity plan play plea pled plod plop plot plow ploy plug plum plus poem poet poke pole poll polo pomp pond pony pool poor pope pore pork porn port pose posh post pour pout pram pray prep prey prig prim prod prof prom prop prow puff pull pulp puma pump punk punt puny pupa pure purl purr push putt pyre " +
  "quad quay quid quin quip quit quiz race rack racy raft rage raid rail rain rake ramp rang rank rant rapt rare rash rasp rate rave raze read real ream reap rear reed reef reek reel rein rely rend rent rest rice rich rick ride rife riff rift rile rill rime rind ring rink riot ripe rise risk rite road roam roan roar robe rock rode role roll romp rood roof rook room root rope rosy rota rote rout rove ruby ruck rude ruff ruin rule rump rune rung runs runt ruse rush rusk rust ruth " +
  "sack safe saga sage sago said sail sake sale salt same sand sane sang sank sari sash sate save sawn scab scam scan scar scat scow scud scum seal seam sear seat sect seed seek seem seen seep seer self sell semi send sent sept sera serf seta sham shaw shed shim shin ship shoe shoo shop shot show shun shut sick side sift sigh sign silk sill silo silt sine sing sink sire site size skew skid skim skin skip skit slab slag slam slap slat slaw slay sled slew slid slim slip slit slob sloe slog slop slot slow slug slum slur smog smug snag snap snip snit snob snot snow snub snug soak soap soar soba sock soda sofa soft soil sola sold sole solo soma some song soon soot sore sort soul soup sour sown spam span spar spat spay spec sped spew spin spit spot spry spud spun spur stab stag star stat stay stem step stew stir stop stow stub stud stum stun stye such suck suds suet suit sulk sumo sump sung sunk sure surf swab swag swam swan swap swat sway swig swim swob swop swot swum sync " +
  "tabs tabu tack taco tact tail take talc tale talk tall tame tamp tang tank tape tare tarn taro tarp tart task taxi teak teal team tear teat tech teem teen tell temp tend tent term tern test text than that thaw thee them then they thin this thou thud thug thus tick tide tidy tied tier tiff tile till tilt time tine ting tint tiny tips tire toad tody toff tofu toga toil toke told toll tomb tome tone tong tony took tool toot tope topi tore torn tort tory toss tote tour tout town toys tram trap tray tree trek trig trim trio trip trod trop trot trow true tuba tube tuck tuff tuft tule tump tuna tune turf turn tusk tutu twig twin twit type typo tyre " +
  "ugly undo unit unto upon urge uric urns used user vain vale vamp vane vary vase vast veal veer veil vein veld vend vent verb vert very vest veto vial vibe vice view vile vill vine viol visa vise vita viva void vole volt vote " +
  "wade waft wage waif wail wain wait wake wale walk wall wand wane want ward ware warm warn warp wart wary wash wasp wast watt wave wavy waxy weak weal wean wear weed week weep weft weir weld well welt wend went wept were west what whee when whet whey whim whip whir whit whiz whoa whom wick wide wife wild wile will wilt wily wimp wind wine wing wink wino wipe wire wiry wise wish wisp wist with wive woke wold wolf womb wont wood woof wool word wore work worm worn wort wove wrap wren writ " +
  "yack yank yard yare yarn yawl yawn yeah yean year yell yelp yeti yoga yogi yoke yond yore your yuan yuck yule yurt zany zeal zebu zero zest zinc zine zing ziti zone zonk zoom"
).toUpperCase().split(/\s+/).filter((w) => w.length >= 3);

// 高連線率英文輔助字母池（無 Q，避免產生孤立死格）
const WEIGHTED_FILL_LETTERS = "EEEEEEEEEEEEAAAAAAAAARRRRRRRRTTTTTTTSSSSSSNNNNNNIIIIIIOOOOOOLLLLLLDDDDCCCPPPPMMMHHGGGBBWWYYFFVVKK";

const DIRS_8 = [
  [-1, -1], [-1, 0], [-1, 1],
  [0, -1],           [0, 1],
  [1, -1],  [1, 0],  [1, 1]
];

const NON_GRADABLE_ADJ = new Set([
  "ALIKE", "ALIVE", "ALONE", "AWAKE", "AWARE", "AFRAID", "ASLEEP", "AHEAD", "APART",
  "OTHER", "EVERY", "FIRST", "THIRD", "FIFTH", "SIXTH", "WHOLE", "EQUAL", "LOCAL",
  "FINAL", "LEGAL", "MORAL", "ROYAL", "RURAL", "TOTAL", "URBAN", "USUAL", "VALID", "VITAL",
  "BASIC", "MAGIC", "FIXED", "MIXED", "SIZED", "TIRED", "WRONG", "RIGHT", "READY", "SORRY"
]);

let cachedExternalWordsPromise = null;
let cachedExternalWordsList = null;

/**
 * 一次性載入 22,623 字標準孩童友善英文詞典（僅純英文單字，約 159KB，載入後常駐記憶體）
 */
export async function loadExternalBoggleWords() {
  if (cachedExternalWordsList) return cachedExternalWordsList;
  if (!cachedExternalWordsPromise) {
    cachedExternalWordsPromise = (async () => {
      try {
        const res = await fetch(EXTERNAL_DICT_URL);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const text = await res.text();
        const arr = text
          .split(/\r?\n/)
          .map((w) => w.trim().toUpperCase())
          .filter((w) => /^[A-Z]{3,8}$/.test(w));
        if (arr.length >= 5000) {
          cachedExternalWordsList = arr;
          return arr;
        }
      } catch (err) {
        console.warn("[BoggleEngine] 無法載入完整英文詞典，暫時降級使用內建字表:", err);
      }
      cachedExternalWordsList = FALLBACK_MIN_WORDS;
      return FALLBACK_MIN_WORDS;
    })();
  }
  return cachedExternalWordsPromise;
}

export function calcBoggleWordScore(word = "") {
  const len = String(word || "").trim().length;
  if (len <= 2) return 0;
  if (len === 3) return 1;
  if (len === 4) return 2;
  if (len === 5) return 4;
  if (len === 6) return 6;
  return 10;
}

export function calcBoggleRewardPoints(totalScore = 0, foundCount = 0) {
  if (foundCount <= 0 || totalScore <= 0) return 0;
  const raw = Math.round(Number(totalScore || 0) * 0.8);
  return Math.min(40, Math.max(foundCount >= 3 ? 5 : 2, raw));
}

function generateInflectionsForWord(upper, posRaw = "") {
  const out = [];
  const pos = String(posRaw || "").toLowerCase();
  if (upper.length < 3 || upper.length > 9) return out;

  // 使用詞界比對，避免 "adv." 誤判成 "v."
  const isVerb = /(?:^|[\s/,;（(])(?:v\.|vt\.|vi\.)/i.test(pos);
  const isNoun = /(?:^|[\s/,;（(])n\./i.test(pos);
  const isAdj = /(?:^|[\s/,;（(])adj\./i.test(pos);

  if (isNoun || isVerb) {
    if (/(S|X|Z|CH|SH)$/.test(upper)) {
      out.push(`${upper}ES`);
    } else if (/[^AEIOU]Y$/.test(upper)) {
      out.push(`${upper.slice(0, -1)}IES`);
    } else {
      out.push(`${upper}S`);
    }
  }

  if (isVerb) {
    if (upper.endsWith("E")) {
      out.push(`${upper}D`);
      if (!upper.endsWith("EE")) out.push(`${upper.slice(0, -1)}ING`);
      else out.push(`${upper}ING`);
    } else if (/[^AEIOU]Y$/.test(upper)) {
      out.push(`${upper.slice(0, -1)}IED`);
      out.push(`${upper}ING`);
    } else {
      out.push(`${upper}ED`);
      out.push(`${upper}ING`);
    }
  }

  if (isAdj && upper.length <= 5 && !NON_GRADABLE_ADJ.has(upper) && !/(AL|IC|ED|LY|FUL|OUS|IVE)$/.test(upper)) {
    if (upper.endsWith("E")) {
      out.push(`${upper}R`, `${upper}ST`);
    } else if (/[^AEIOU]Y$/.test(upper)) {
      out.push(`${upper.slice(0, -1)}IER`, `${upper.slice(0, -1)}IEST`);
    } else {
      out.push(`${upper}ER`, `${upper}EST`);
    }
  }

  return out.filter((w) => w.length >= 3 && w.length <= 10);
}

/**
 * 同步建構 Boggle 詞典與 Trie（接收外部標準英文詞典陣列 ＋ GEPT 核心單字）
 */
export function buildBoggleDictionary(wordBank = [], baseEnglishWords = null) {
  const entries = new Map();
  const baseWords = Array.isArray(baseEnglishWords) && baseEnglishWords.length > 0
    ? baseEnglishWords
    : (cachedExternalWordsList || FALLBACK_MIN_WORDS);

  // 1. 載入完整標準英文常用詞典（22,623 字：確保 beep, beet, pizza, zoom 等全部承認！）
  for (let i = 0; i < baseWords.length; i++) {
    const w = baseWords[i];
    if (!entries.has(w)) {
      entries.set(w, {
        upper: w,
        display: w.toLowerCase(),
        isGeptCore: false,
        item: null,
        baseWord: ""
      });
    }
  }

  // 2. 疊加 GEPT 核心單字（標記 isGeptCore: true 並綁定 item 供「詳解」與中文提示）
  for (const item of wordBank || []) {
    const raw = getWordText(item).trim();
    if (!/^[a-zA-Z]+$/.test(raw)) continue;
    const upper = raw.toUpperCase();
    if (upper.length < 3 || upper.length > 10) continue;

    entries.set(upper, {
      upper,
      display: raw,
      isGeptCore: true,
      item,
      baseWord: raw
    });

    // 將規則變化形回連至原型 GEPT 單字（點詳解可看原型單字！）
    const pos = getWordPos(item);
    for (const inf of generateInflectionsForWord(upper, pos)) {
      const existing = entries.get(inf);
      if (existing) {
        if (!existing.item) {
          existing.item = item;
          existing.baseWord = raw;
        }
      } else {
        entries.set(inf, {
          upper: inf,
          display: inf.toLowerCase(),
          isGeptCore: false,
          item,
          baseWord: raw
        });
      }
    }
  }

  // 3. 建立 Trie 加速 4×4 DFS 全盤搜尋
  const trieRoot = { children: Object.create(null), word: null };
  for (const upper of entries.keys()) {
    let node = trieRoot;
    for (let i = 0; i < upper.length; i++) {
      const ch = upper[i];
      if (!node.children[ch]) node.children[ch] = { children: Object.create(null), word: null };
      node = node.children[ch];
    }
    node.word = upper;
  }

  return { entries, trieRoot, dictSize: entries.size };
}

/**
 * 非同步建構完整 Boggle 詞典（會自動先載入 22,623 字標準英文詞典）
 */
export async function buildBoggleDictionaryAsync(wordBank = []) {
  const baseWords = await loadExternalBoggleWords();
  return buildBoggleDictionary(wordBank, baseWords);
}

/**
 * 8 方向 DFS 掃描 4×4 盤面上所有合法單字與對應路徑
 */
export function solveBoggleBoard(grid, trieRoot) {
  const size = grid.length;
  const foundPaths = new Map();
  const visited = Array.from({ length: size }, () => Array(size).fill(false));
  const path = [];

  function dfs(r, c, node) {
    const ch = grid[r][c];
    const next = node.children[ch];
    if (!next) return;

    visited[r][c] = true;
    path.push({ r, c });

    if (next.word && !foundPaths.has(next.word)) {
      foundPaths.set(next.word, path.map((p) => ({ r: p.r, c: p.c })));
    }

    for (let d = 0; d < DIRS_8.length; d++) {
      const nr = r + DIRS_8[d][0];
      const nc = c + DIRS_8[d][1];
      if (nr >= 0 && nr < size && nc >= 0 && nc < size && !visited[nr][nc]) {
        dfs(nr, nc, next);
      }
    }

    path.pop();
    visited[r][c] = false;
  }

  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      dfs(r, c, trieRoot);
    }
  }

  return foundPaths;
}

/**
 * 尋找指定英文字串（支援打字即時高亮）在盤面上的第一條合法 8 方向路徑
 */
export function findPathForPrefixOnBoard(grid, rawStr) {
  const target = String(rawStr || "").toUpperCase().replace(/[^A-Z]/g, "");
  if (!target) return [];
  const size = grid.length;
  const visited = Array.from({ length: size }, () => Array(size).fill(false));
  const path = [];

  function dfs(r, c, idx) {
    if (grid[r][c] !== target[idx]) return false;
    visited[r][c] = true;
    path.push({ r, c });
    if (idx === target.length - 1) return true;

    for (let d = 0; d < DIRS_8.length; d++) {
      const nr = r + DIRS_8[d][0];
      const nc = c + DIRS_8[d][1];
      if (nr >= 0 && nr < size && nc >= 0 && nc < size && !visited[nr][nc]) {
        if (dfs(nr, nc, idx + 1)) return true;
      }
    }

    path.pop();
    visited[r][c] = false;
    return false;
  }

  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      if (dfs(r, c, 0)) return path;
    }
  }
  return [];
}

function shuffle(arr) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function tryPlantWord(grid, wordUpper) {
  const size = grid.length;
  const letters = [...wordUpper];
  const starts = [];
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      if (grid[r][c] === null || grid[r][c] === letters[0]) {
        starts.push({ r, c, bonus: grid[r][c] === letters[0] ? 1 : 0 });
      }
    }
  }
  starts.sort((a, b) => (b.bonus - a.bonus) || (Math.random() - 0.5));

  const visited = Array.from({ length: size }, () => Array(size).fill(false));
  const placedPath = [];

  function walk(r, c, idx) {
    if (grid[r][c] !== null && grid[r][c] !== letters[idx]) return false;
    visited[r][c] = true;
    placedPath.push({ r, c });
    if (idx === letters.length - 1) return true;

    const nextDirs = shuffle(DIRS_8);
    for (const [dr, dc] of nextDirs) {
      const nr = r + dr;
      const nc = c + dc;
      if (nr >= 0 && nr < size && nc >= 0 && nc < size && !visited[nr][nc]) {
        if (walk(nr, nc, idx + 1)) return true;
      }
    }
    placedPath.pop();
    visited[r][c] = false;
    return false;
  }

  for (const st of starts.slice(0, 8)) {
    if (walk(st.r, st.c, 0)) {
      for (let i = 0; i < placedPath.length; i++) {
        grid[placedPath[i].r][placedPath[i].c] = letters[i];
      }
      return true;
    }
  }
  return false;
}

function pickFillLetter() {
  return WEIGHTED_FILL_LETTERS[Math.floor(Math.random() * WEIGHTED_FILL_LETTERS.length)];
}

/**
 * 產生高密度黃金 3×3 或 4×4 Boggle 盤面（優先埋入 GEPT／自訂題庫單字，並挑選涵蓋多字長的好盤）
 */
export function generateBoggleBoard(wordBank = [], dict = null, { priorityWords = null, size = 4 } = {}) {
  const resolvedDict = dict || buildBoggleDictionary(wordBank);
  const { entries, trieRoot } = resolvedDict;
  const gridSize = Number(size) === 3 ? 3 : 4;

  const seedPoolLong = [];
  const seedPoolMed = [];
  const prioritySet = new Set();

  const sourceList = Array.isArray(priorityWords) && priorityWords.length > 0 ? priorityWords : wordBank;
  const maxLongLen = gridSize === 3 ? 6 : 7;
  for (const item of sourceList || []) {
    const raw = getWordText(item).trim();
    if (!/^[a-zA-Z]+$/.test(raw)) continue;
    const up = raw.toUpperCase();
    if (up.length >= 5 && up.length <= maxLongLen) seedPoolLong.push(up);
    else if (up.length >= 3 && up.length <= 4) seedPoolMed.push(up);
    if (Array.isArray(priorityWords) && priorityWords.length > 0) prioritySet.add(up);
  }

  if (seedPoolLong.length < 15) {
    for (const w of FALLBACK_MIN_WORDS) {
      if (w.length >= 5 && w.length <= maxLongLen) seedPoolLong.push(w);
    }
  }
  if (seedPoolMed.length < 20) {
    for (const w of FALLBACK_MIN_WORDS) {
      if (w.length === 4) seedPoolMed.push(w);
    }
  }

  let bestBoard = null;
  let bestRank = -1;
  const attempts = 28;
  const targetLongPlant = gridSize === 3 ? 1 : 2;
  const targetMedPlant = gridSize === 3 ? 2 : 4;
  const minAcceptWords = gridSize === 3 ? 10 : 15;

  for (let a = 0; a < attempts; a++) {
    const grid = Array.from({ length: gridSize }, () => Array(gridSize).fill(null));
    const longCands = shuffle(seedPoolLong).slice(0, 3);
    const medCands = shuffle(seedPoolMed).slice(0, 5);

    let plantedLong = 0;
    for (const lw of longCands) {
      if (plantedLong >= targetLongPlant) break;
      if (tryPlantWord(grid, lw)) plantedLong++;
    }
    let plantedMed = 0;
    for (const mw of medCands) {
      if (plantedMed >= targetMedPlant) break;
      if (tryPlantWord(grid, mw)) plantedMed++;
    }

    for (let r = 0; r < gridSize; r++) {
      for (let c = 0; c < gridSize; c++) {
        if (grid[r][c] === null) grid[r][c] = pickFillLetter();
      }
    }

    const solutionsMap = solveBoggleBoard(grid, trieRoot);
    const totalCount = solutionsMap.size;
    if (totalCount < minAcceptWords) continue;

    let longCount = 0;
    let geptCount = 0;
    let priorityHits = 0;
    for (const word of solutionsMap.keys()) {
      if (word.length >= 5) longCount++;
      if (entries.get(word)?.isGeptCore) geptCount++;
      if (prioritySet.has(word)) priorityHits++;
    }

    const sweetSpotBonus = gridSize === 3
      ? (totalCount >= 18 && totalCount <= 65 ? 140 : (totalCount > 65 ? 70 : 0))
      : (totalCount >= 40 && totalCount <= 140 ? 140 : (totalCount > 140 ? 70 : 0));
    const rank = sweetSpotBonus + Math.min(totalCount, 120) * 2 + longCount * 10 + geptCount * 8 + priorityHits * 40;

    if (rank > bestRank) {
      bestRank = rank;
      bestBoard = { grid, solutionsMap };
    }
  }

  if (!bestBoard) {
    const fallbackGrid = gridSize === 3
      ? [
          ["S", "T", "A"],
          ["P", "E", "R"],
          ["L", "N", "D"]
        ]
      : [
          ["S", "T", "A", "R"],
          ["P", "E", "N", "D"],
          ["L", "A", "I", "O"],
          ["C", "R", "E", "T"]
        ];
    bestBoard = {
      grid: fallbackGrid,
      solutionsMap: solveBoggleBoard(fallbackGrid, trieRoot)
    };
  }

  return buildBoardMetadata(bestBoard.grid, bestBoard.solutionsMap, entries);
}

function buildBoardMetadata(grid, solutionsMap, entries) {
  const byLength = { 3: 0, 4: 0, 5: 0, 6: 0, 7: 0 };
  let maxPossibleScore = 0;

  for (const upper of solutionsMap.keys()) {
    const bucket = Math.min(7, Math.max(3, upper.length));
    byLength[bucket]++;
    maxPossibleScore += calcBoggleWordScore(upper);
  }

  return {
    size: grid.length,
    grid,
    solutionsMap,
    entries,
    totalWords: solutionsMap.size,
    byLength,
    maxPossibleScore
  };
}

export function rotateBoggleBoardCW(board) {
  const size = board.size;
  const nextGrid = Array.from({ length: size }, () => Array(size).fill(""));
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      nextGrid[c][size - 1 - r] = board.grid[r][c];
    }
  }
  const nextSolutions = new Map();
  for (const [word, path] of board.solutionsMap.entries()) {
    nextSolutions.set(
      word,
      path.map((p) => ({ r: p.c, c: size - 1 - p.r }))
    );
  }
  return buildBoardMetadata(nextGrid, nextSolutions, board.entries);
}

export function areCellsAdjacent(a, b) {
  if (!a || !b) return false;
  const dr = Math.abs(a.r - b.r);
  const dc = Math.abs(a.c - b.c);
  return (dr <= 1 && dc <= 1) && !(dr === 0 && dc === 0);
}
