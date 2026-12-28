"use strict";

const $ = (id) => document.getElementById(id);
const STORE_KEY = "zh-conv-trainer-v1";

/* ================= 保存データ ================= */
const store = (() => {
  let data = {};
  try { data = JSON.parse(localStorage.getItem(STORE_KEY)) || {}; } catch (_) { data = {}; }
  data.weak = data.weak || { ja2zh: [], zh2ja: [] };
  data.settings = data.settings || {};
  const save = () => { try { localStorage.setItem(STORE_KEY, JSON.stringify(data)); } catch (_) {} };
  return { data, save };
})();

/* ================= 音声合成 ================= */
const tts = {
  voices: [],
  token: 0, // 停止用
  current: null,

  loadVoices() {
    const all = speechSynthesis.getVoices();
    const zh = all.filter((v) => /^zh|cmn/i.test(v.lang.replace("_", "-")));
    const rank = (v) => {
      const l = v.lang.replace("_", "-").toLowerCase();
      let s = 0;
      if (l === "zh-cn" || l.startsWith("cmn")) s += 10;
      else if (l === "zh-tw") s += 3;
      else if (l.startsWith("zh-hk")) s -= 5; // 広東語は避ける
      if (/natural|neural|premium|enhanced|google/i.test(v.name)) s += 2;
      return s;
    };
    this.voices = zh.sort((a, b) => rank(b) - rank(a));
    $("ttsWarning").classList.toggle("hidden", this.voices.length > 0 || all.length === 0);
  },

  // speaker: 0 = A, 1 = B
  speak(text, { rate = 1, speaker = 0 } = {}) {
    return new Promise((resolve) => {
      if (!("speechSynthesis" in window)) return resolve();
      const u = new SpeechSynthesisUtterance(text);
      u.lang = "zh-CN";
      u.rate = rate;
      if (this.voices.length) {
        const distinct = this.voices.length > 1 && speaker === 1;
        u.voice = distinct ? this.voices[1] : this.voices[0];
        // 同じ声しかない場合は声の高さで話者を区別
        if (!distinct) u.pitch = speaker === 1 ? 0.8 : 1.1;
      }
      let done = false;
      const finish = () => { if (!done) { done = true; resolve(); } };
      u.onend = finish;
      u.onerror = finish;
      this.current = u; // GC で onend が発火しない Chrome の不具合対策
      speechSynthesis.speak(u);
      // 念のためのタイムアウト（onend が来ない環境向け）
      setTimeout(finish, Math.max(4000, (text.length * 450) / rate + 2000));
    });
  },

  stop() {
    this.token++;
    if ("speechSynthesis" in window) speechSynthesis.cancel();
  },
};

if ("speechSynthesis" in window) {
  tts.loadVoices();
  speechSynthesis.onvoiceschanged = () => tts.loadVoices();
} else {
  $("ttsWarning").classList.remove("hidden");
}

const speechText = (line) => line.tts || line.zh;

/* ================= タブ ================= */
document.querySelectorAll(".tab").forEach((btn) => {
  btn.addEventListener("click", () => {
    tts.stop();
    ytPause();
    document.querySelectorAll(".tab").forEach((b) => b.classList.toggle("active", b === btn));
    document.querySelectorAll(".view").forEach((v) => v.classList.toggle("active", v.id === "view-" + btn.dataset.view));
    if (btn.dataset.view === "quiz") updateWeakInfo();
  });
});

/* ================= リスニング（YouTube） ================= */
const dlgSelect = $("dlgSelect");
DIALOGUES.forEach((d, i) => {
  const o = document.createElement("option");
  o.value = i;
  o.textContent = `${i + 1}. ${d.title}（${d.cn}）`;
  dlgSelect.appendChild(o);
});

// 設定の復元
const persisted = ["rate", "ytRate", "loopSeg", "autoNext", "showZh", "showPy", "showJa"];
persisted.forEach((id) => {
  const el = $(id);
  const v = store.data.settings[id];
  if (v !== undefined) {
    if (el.type === "checkbox") el.checked = v; else el.value = v;
  }
  el.addEventListener("change", () => {
    store.data.settings[id] = el.type === "checkbox" ? el.checked : el.value;
    store.save();
    if (id.startsWith("show")) renderLines();
    if (id === "ytRate") applyRate();
  });
});
dlgSelect.value = Math.min(Number(store.data.settings.dlg) || 0, DIALOGUES.length - 1);

function currentDlg() { return Number(dlgSelect.value); }

// 各会話の区間（次の会話の開始までを1区間とする）
function segment(i) {
  return { start: DIALOGUES[i].start, end: i + 1 < DIALOGUES.length ? DIALOGUES[i + 1].start : null };
}

function renderLines() {
  const d = DIALOGUES[currentDlg()];
  const showZh = $("showZh").checked;
  const showJa = $("showJa").checked;
  const showPy = $("showPy").checked;
  const ol = $("lines");
  ol.innerHTML = "";
  d.lines.forEach((line, i) => {
    const li = document.createElement("li");
    const sp = i % 2 === 0 ? "A" : "B";
    li.className = "line " + sp;
    li.innerHTML = `
      <div class="speaker">${sp}</div>
      <div class="line-body">
        <p class="zh ${showZh ? "" : "masked"}"></p>
        <p class="py ${showPy ? "" : "masked"}"></p>
        <p class="ja ${showJa ? "" : "masked"}"></p>
      </div>`;
    li.querySelector(".zh").textContent = line.zh;
    li.querySelector(".py").textContent = line.py;
    li.querySelector(".ja").textContent = line.ja;
    li.querySelector(".line-body").addEventListener("click", () => li.classList.toggle("peek"));
    ol.appendChild(li);
  });
  $("ytLink").href = `https://www.youtube.com/watch?v=${VIDEO_ID}&t=${d.start}s`;
}

const yt = { player: null, ready: false, failed: false };

function applyRate() {
  if (yt.ready) yt.player.setPlaybackRate(Number($("ytRate").value));
}

function ytPlaySegment() {
  if (!yt.ready) return;
  yt.player.seekTo(segment(currentDlg()).start, true);
  yt.player.playVideo();
}

function ytPause() {
  if (yt.ready && yt.player.pauseVideo) yt.player.pauseVideo();
}

function selectDlg(i, play = false) {
  dlgSelect.value = (i + DIALOGUES.length) % DIALOGUES.length;
  store.data.settings.dlg = dlgSelect.value;
  store.save();
  renderLines();
  if (!yt.ready) return;
  if (play) ytPlaySegment();
  else yt.player.cueVideoById({ videoId: VIDEO_ID, startSeconds: segment(currentDlg()).start });
}

dlgSelect.addEventListener("change", () => selectDlg(currentDlg()));
$("prevDlg").addEventListener("click", () => selectDlg(currentDlg() - 1));
$("nextDlg").addEventListener("click", () => selectDlg(currentDlg() + 1));
$("playSeg").addEventListener("click", ytPlaySegment);
$("pauseSeg").addEventListener("click", ytPause);

// 区間の終わりを監視して、停止・くり返し・次の会話へ
setInterval(() => {
  if (!yt.ready || yt.player.getPlayerState() !== 1) return; // 1 = 再生中
  const i = currentDlg();
  const { start, end } = segment(i);
  const t = yt.player.getCurrentTime();
  if (end === null || t < end - 0.2) return;
  if (t > end + 3) return; // 手動で先へ進めた場合は何もしない
  if ($("loopSeg").checked) yt.player.seekTo(start, true);
  else if ($("autoNext").checked) selectDlg(i + 1, true);
  else yt.player.pauseVideo();
}, 250);

function ytFallback() {
  if (yt.player || yt.failed) return;
  yt.failed = true;
  $("player").outerHTML = `<div class="video-msg"><p>この画面では動画を埋め込めませんでした。<br>
    下の「YouTubeアプリ／サイトで開く」から再生してください。</p></div>`;
  ["playSeg", "pauseSeg", "ytRate", "loopSeg", "autoNext"].forEach((id) => ($(id).disabled = true));
}

function loadYouTube() {
  window.onYouTubeIframeAPIReady = () => {
    yt.player = new YT.Player("player", {
      videoId: VIDEO_ID,
      playerVars: { start: segment(currentDlg()).start, rel: 0, playsinline: 1 },
      events: {
        onReady: () => { yt.ready = true; },
        onStateChange: (e) => { if (e.data === 1) applyRate(); },
      },
    });
  };
  const s = document.createElement("script");
  s.src = "https://www.youtube.com/iframe_api";
  s.onerror = ytFallback;
  document.head.appendChild(s);
  setTimeout(() => { if (!window.YT || !window.YT.Player) ytFallback(); }, 8000);
}

renderLines();
loadYouTube();

/* ================= 翻訳クイズ ================= */
const ALL_ITEMS = [];
DIALOGUES.forEach((d, di) => d.lines.forEach((l, li) => ALL_ITEMS.push({ key: `${di}-${li}`, di, li, ...l })));
const itemByKey = Object.fromEntries(ALL_ITEMS.map((it) => [it.key, it]));

const scopeSel = $("scope");
function buildScopeOptions() {
  const keep = scopeSel.value;
  scopeSel.innerHTML = "";
  const add = (v, t) => { const o = document.createElement("option"); o.value = v; o.textContent = t; scopeSel.appendChild(o); };
  add("all", `すべての会話（${ALL_ITEMS.length}文）`);
  add("weak", `苦手な文だけ（${store.data.weak[getDir()].length}文）`);
  for (let s = 0; s < DIALOGUES.length; s += 10) add(`range-${s}`, `会話 ${s + 1}〜${Math.min(s + 10, DIALOGUES.length)}`);
  DIALOGUES.forEach((d, i) => add(`dlg-${i}`, `${i + 1}. ${d.title}`));
  if ([...scopeSel.options].some((o) => o.value === keep)) scopeSel.value = keep;
}

function getDir() { return document.querySelector('input[name="dir"]:checked').value; }

function updateWeakInfo() {
  buildScopeOptions();
  const w = store.data.weak;
  $("weakInfo").textContent = `苦手リスト：日→中 ${w.ja2zh.length}文 ／ 中→日 ${w.zh2ja.length}文（「できなかった」で追加、「できた」で削除されます）`;
  $("audioOnlyWrap").classList.toggle("hidden", getDir() !== "zh2ja");
}
document.querySelectorAll('input[name="dir"]').forEach((r) => r.addEventListener("change", updateWeakInfo));

// 保存されたクイズ設定
["scope", "count", "shuffle", "audioOnly"].forEach((id) => {
  const el = $(id);
  el.addEventListener("change", () => {
    store.data.settings["q_" + id] = el.type === "checkbox" ? el.checked : el.value;
    store.save();
  });
});
(() => {
  const s = store.data.settings;
  if (s.q_dir) { const r = document.querySelector(`input[name="dir"][value="${s.q_dir}"]`); if (r) r.checked = true; }
  updateWeakInfo();
  if (s.q_scope && [...scopeSel.options].some((o) => o.value === s.q_scope)) scopeSel.value = s.q_scope;
  if (s.q_count !== undefined) $("count").value = s.q_count;
  if (s.q_shuffle !== undefined) $("shuffle").checked = s.q_shuffle;
  if (s.q_audioOnly !== undefined) $("audioOnly").checked = s.q_audioOnly;
})();
document.querySelectorAll('input[name="dir"]').forEach((r) =>
  r.addEventListener("change", () => { store.data.settings.q_dir = getDir(); store.save(); }));

const quiz = { items: [], idx: 0, right: 0, wrong: [], dir: "ja2zh", audioOnly: false, answered: false };

function shuffle(arr) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function showQuizPanel(name) {
  ["quizSetup", "quizCard", "quizDone"].forEach((id) => $(id).classList.toggle("hidden", id !== name));
  window.scrollTo({ top: 0 });
}

function startQuiz(items) {
  tts.stop();
  quiz.dir = getDir();
  quiz.audioOnly = quiz.dir === "zh2ja" && $("audioOnly").checked;
  quiz.items = items;
  quiz.idx = 0;
  quiz.right = 0;
  quiz.wrong = [];
  showQuizPanel("quizCard");
  showQuestion();
}

$("startQuiz").addEventListener("click", () => {
  const scope = scopeSel.value;
  let pool;
  if (scope === "all") pool = ALL_ITEMS;
  else if (scope === "weak") pool = store.data.weak[getDir()].map((k) => itemByKey[k]).filter(Boolean);
  else if (scope.startsWith("range-")) {
    const s = Number(scope.slice(6));
    pool = ALL_ITEMS.filter((it) => it.di >= s && it.di < s + 10);
  } else pool = ALL_ITEMS.filter((it) => it.di === Number(scope.slice(4)));

  if (!pool.length) { $("weakInfo").textContent = "⚠ この範囲には出題できる文がありません。"; return; }
  if ($("shuffle").checked) pool = shuffle(pool);
  const n = Number($("count").value);
  if (n > 0) pool = pool.slice(0, n);
  startQuiz(pool);
});

function playQuestionAudio() {
  const it = quiz.items[quiz.idx];
  tts.stop();
  tts.speak(speechText(it), { rate: Number($("rate").value) });
}

function showQuestion() {
  const it = quiz.items[quiz.idx];
  const total = quiz.items.length;
  quiz.answered = false;
  $("qProgress").textContent = `${quiz.idx + 1} / ${total}`;
  $("qScore").textContent = `○ ${quiz.right}　× ${quiz.wrong.length}`;
  $("qBar").style.width = `${(quiz.idx / total) * 100}%`;
  $("qSource").textContent = `会話${it.di + 1}「${DIALOGUES[it.di].title}」 ${it.li + 1}文目`;

  const prompt = $("qPrompt");
  $("qPromptPy").textContent = it.py;
  $("qPromptPy").classList.add("hidden");
  $("qPyHint").classList.toggle("hidden", quiz.dir !== "zh2ja");
  if (quiz.dir === "ja2zh") {
    $("qLabel").textContent = "中国語に訳してください";
    prompt.textContent = it.ja;
    prompt.className = "q-prompt";
    $("qPlay").classList.add("hidden");
    $("qInput").placeholder = "中国語で入力（入力しなくても「答えを見る」で確認できます）";
    $("qInput").lang = "zh-CN";
  } else {
    $("qLabel").textContent = quiz.audioOnly ? "音声を聞いて日本語に訳してください" : "日本語に訳してください";
    prompt.textContent = quiz.audioOnly ? "🎧" : it.zh;
    prompt.className = "q-prompt zh-text";
    $("qPlay").classList.remove("hidden");
    $("qPlay").textContent = quiz.audioOnly ? "🔊 もう一度聞く" : "🔊 音声を聞く";
    $("qInput").placeholder = "日本語で入力（任意）";
    $("qInput").lang = "ja";
    if (quiz.audioOnly) setTimeout(playQuestionAudio, 300);
  }

  $("qInput").value = "";
  $("qMic").classList.toggle("hidden", !(recognition && !micBlocked && quiz.dir === "ja2zh"));
  $("answerArea").classList.remove("hidden");
  $("qResult").classList.add("hidden");
}

/* --- 判定（日→中で入力があった場合のみ） --- */
const normalize = (s) => s.replace(/[\s，。？！、,.?!…·:：;；"“”'‘’()（）%％～~—-]/g, "");

// LCS による文字単位の差分
function diffChars(user, ans) {
  const n = user.length, m = ans.length;
  const dp = Array.from({ length: n + 1 }, () => new Array(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i--)
    for (let j = m - 1; j >= 0; j--)
      dp[i][j] = user[i] === ans[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
  const out = [];
  let i = 0, j = 0;
  while (i < n || j < m) {
    if (i < n && j < m && user[i] === ans[j]) { out.push({ t: "same", c: ans[j] }); i++; j++; }
    else if (j < m && (i >= n || dp[i][j + 1] >= dp[i + 1][j])) { out.push({ t: "miss", c: ans[j] }); j++; }
    else { out.push({ t: "extra", c: user[i] }); i++; }
  }
  return out;
}

const esc = (s) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

function reveal() {
  if (quiz.answered) return;
  quiz.answered = true;
  stopRecognition();
  const it = quiz.items[quiz.idx];
  const userRaw = $("qInput").value.trim();
  const judge = $("qJudge");
  judge.classList.add("hidden");

  if (quiz.dir === "ja2zh") {
    $("qAnswer").textContent = it.zh;
    $("qAnswer").className = "q-answer zh-text";
    $("qAnswerPy").textContent = it.py;
    $("qAnswerSub").textContent = it.ja;
    if (userRaw) {
      const u = normalize(userRaw), a = normalize(it.zh);
      judge.classList.remove("hidden");
      if (u === a) {
        judge.className = "judge ok";
        judge.textContent = "🎉 完全一致！";
      } else {
        const d = diffChars(u, a);
        const same = d.filter((x) => x.t === "same").length;
        const pct = Math.round((same / a.length) * 100);
        judge.className = "judge ng";
        judge.innerHTML = `一致率 ${pct}%（言い回しが違っても意味が合っていれば○でOK）
          <div class="diff">${d.map((x) =>
            x.t === "same" ? esc(x.c) : `<span class="${x.t}">${esc(x.c)}</span>`).join("")}</div>
          <div class="diff-legend"><span class="diff"><span class="miss">赤</span></span>＝足りない文字　<span class="diff"><span class="extra">灰</span></span>＝余分な文字</div>`;
      }
    }
    playQuestionAudio();
  } else {
    $("qAnswer").textContent = it.ja;
    $("qAnswer").className = "q-answer";
    $("qAnswerPy").textContent = "";
    $("qAnswerSub").textContent = `${it.zh}　${it.py}`;
    if (userRaw) {
      judge.classList.remove("hidden");
      judge.className = "judge";
      judge.style.background = "var(--bg)";
      judge.textContent = `あなたの答え：${userRaw}`;
    }
  }
  $("answerArea").classList.add("hidden");
  $("qResult").classList.remove("hidden");
}

function grade(ok) {
  const it = quiz.items[quiz.idx];
  const weak = store.data.weak[quiz.dir];
  const pos = weak.indexOf(it.key);
  if (ok) {
    quiz.right++;
    if (pos >= 0) weak.splice(pos, 1);
  } else {
    quiz.wrong.push(it);
    if (pos < 0) weak.push(it.key);
  }
  store.save();
  quiz.idx++;
  $("qJudge").style.background = "";
  if (quiz.idx >= quiz.items.length) finishQuiz();
  else showQuestion();
}

function finishQuiz() {
  tts.stop();
  const total = quiz.items.length;
  $("doneScore").textContent = `${quiz.right} / ${total}（${Math.round((quiz.right / total) * 100)}%）`;
  const ul = $("doneWrong");
  ul.innerHTML = "";
  quiz.wrong.forEach((it) => {
    const li = document.createElement("li");
    li.innerHTML = `<p class="zh"></p><p class="py"></p><p class="ja"></p>`;
    li.querySelector(".zh").textContent = it.zh;
    li.querySelector(".py").textContent = it.py;
    li.querySelector(".ja").textContent = it.ja;
    li.addEventListener("click", () => { tts.stop(); tts.speak(speechText(it), { rate: Number($("rate").value) }); });
    ul.appendChild(li);
  });
  $("doneWrongWrap").classList.toggle("hidden", quiz.wrong.length === 0);
  $("retryWrong").parentElement.classList.toggle("hidden", quiz.wrong.length === 0);
  showQuizPanel("quizDone");
}

$("qReveal").addEventListener("click", reveal);
$("qInput").addEventListener("keydown", (e) => {
  if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); reveal(); }
});
$("qPlay").addEventListener("click", playQuestionAudio);
$("qPyHint").addEventListener("click", () => $("qPromptPy").classList.toggle("hidden"));
$("qPlayAnswer").addEventListener("click", playQuestionAudio);
$("qRight").addEventListener("click", () => grade(true));
$("qWrong").addEventListener("click", () => grade(false));
$("quitQuiz").addEventListener("click", () => {
  if (quiz.idx > 0) finishQuiz(); else { tts.stop(); showQuizPanel("quizSetup"); updateWeakInfo(); }
});
$("retryWrong").addEventListener("click", () => {
  const items = shuffle(quiz.wrong);
  quiz.dir = quiz.dir; // 同じ方向で再挑戦
  document.querySelector(`input[name="dir"][value="${quiz.dir}"]`).checked = true;
  startQuiz(items);
});
$("backSetup").addEventListener("click", () => { showQuizPanel("quizSetup"); updateWeakInfo(); });

/* --- 音声入力（対応ブラウザのみ） --- */
const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
let recognition = null;
let listening = false;
let micBlocked = false;
if (SR) {
  recognition = new SR();
  recognition.lang = "zh-CN";
  recognition.interimResults = true;
  recognition.continuous = false;
  recognition.onresult = (e) => {
    let text = "";
    for (let i = 0; i < e.results.length; i++) text += e.results[i][0].transcript;
    $("qInput").value = text;
  };
  recognition.onend = () => { listening = false; $("qMic").textContent = "🎤 話して答える"; };
  recognition.onerror = (e) => {
    if (e.error === "not-allowed" || e.error === "service-not-allowed") {
      $("qMic").classList.add("hidden");
      micBlocked = true;
      $("qInput").placeholder = "マイクが使えないため、文字で入力してください";
    }
  };
}
function stopRecognition() { if (recognition && listening) recognition.stop(); }
$("qMic").addEventListener("click", () => {
  if (!recognition) return;
  if (listening) { recognition.stop(); return; }
  tts.stop();
  try {
    recognition.start();
    listening = true;
    $("qMic").textContent = "⏹ 話し終えたらタップ";
  } catch (_) { /* すでに開始済み */ }
});
