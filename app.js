const STATUS_KEY = "koyori-call-practice:progress:v1";
const MODE_HINTS = {
  review: "コールを見ながら、タイミングを確認しましょう。",
  memory: "現在のコールだけを隠しています。一覧を見ながら思い出しましょう。",
  practice: "コールをすべて隠して、本番のつもりで練習しましょう。"
};
const CALL_AMOUNT_LABELS = { low: "少ない", medium: "普通", high: "多い" };
const PREDICTION_LABELS = { likely: "来そう", possible: "来るかも", unlikely: "来ないかも" };
const LEGACY_SONG_ID = "oshitara-hikenai-koi-deshita";
const PI_PRACTICE_SONG_ID = "otomeyo-motomeyo-qed";
const PI_DIGITS = "3.141592653589793238462643383279502884197".replace(".", "");
const state = { songs: [], data: null, song: null, player: null, playerReady: false, playerRequested: false, mode: "review", selectedSection: "all", currentSectionId: null, activeCallId: null, ticker: null, progressBySong: {}, loadToken: 0 };
const $ = (selector) => document.querySelector(selector);

function formatTime(seconds) {
  const value = Math.max(0, Math.floor(seconds));
  return `${String(Math.floor(value / 60)).padStart(2, "0")}:${String(value % 60).padStart(2, "0")}`;
}

function readSavedProgress() {
  try {
    const saved = JSON.parse(localStorage.getItem(STATUS_KEY) || "{}");
    return saved && typeof saved === "object" && !Array.isArray(saved) ? saved : {};
  } catch {
    return {};
  }
}

function isProgressMap(value) {
  return value && typeof value === "object" && !Array.isArray(value) && Object.values(value).every((status) => typeof status === "string");
}

function migrateProgress() {
  const saved = readSavedProgress();
  const values = Object.values(saved);
  const alreadyGrouped = values.some((value) => value && typeof value === "object" && !Array.isArray(value));
  if (alreadyGrouped || !isProgressMap(saved)) {
    state.progressBySong = saved;
    return;
  }
  state.progressBySong = Object.keys(saved).length ? { [LEGACY_SONG_ID]: saved } : {};
  try {
    localStorage.setItem(STATUS_KEY, JSON.stringify(state.progressBySong));
  } catch {
    // Keep the migrated state in memory if browser storage is unavailable.
  }
}

function getProgress() {
  return state.progressBySong[state.song.id] || {};
}

function persistProgress() {
  state.progressBySong[state.song.id] = getProgress();
  try {
    localStorage.setItem(STATUS_KEY, JSON.stringify(state.progressBySong));
    renderProgress();
    $("#player-message").textContent = "習得状況をこのブラウザーに保存しました。";
  } catch {
    $("#player-message").textContent = "保存できませんでした。ブラウザーの保存設定をご確認ください。";
  }
}

function renderSongList() {
  const list = $("#song-list");
  list.replaceChildren();
  for (const song of state.songs) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "song-card";
    button.addEventListener("click", () => selectSong(song.id));
    const title = document.createElement("strong");
    title.className = "song-card-title";
    title.textContent = song.title;
    const callAmount = document.createElement("span");
    callAmount.className = "song-card-rating";
    callAmount.append(document.createElement("span"));
    callAmount.firstChild.textContent = "コール量";
    const callValue = document.createElement("strong");
    callValue.textContent = CALL_AMOUNT_LABELS[song.callAmount] || "未設定";
    callAmount.append(callValue);
    const prediction = document.createElement("span");
    prediction.className = "song-card-rating";
    const predictionLabel = document.createElement("span");
    predictionLabel.textContent = "ソロライブ披露予想";
    const predictionValue = document.createElement("strong");
    predictionValue.textContent = PREDICTION_LABELS[song.soloLivePrediction] || "未設定";
    prediction.append(predictionLabel, predictionValue);
    button.append(title, callAmount, prediction);
    list.append(button);
  }
}

function renderProgress() {
  const container = $("#progress-list");
  container.replaceChildren();
  let mastered = 0;
  const progress = getProgress();
  for (const section of state.data.sections) {
    const status = progress[section.id] || "untouched";
    if (status === "mastered") mastered += 1;
    const card = document.createElement("div");
    card.className = `progress-card status-${status}`;
    const label = document.createElement("span");
    label.className = "progress-name";
    label.textContent = section.label;
    const badge = document.createElement("span");
    badge.className = "status-badge";
    badge.textContent = { untouched: "未着手", practicing: "練習中", mastered: "習得済み" }[status] || "未着手";
    card.append(label, badge);
    container.append(card);
  }
  $("#progress-summary").textContent = `${mastered} / ${state.data.sections.length} 区間を習得`;
}

function renderSectionControls() {
  const tabs = $("#section-tabs");
  tabs.replaceChildren();
  const options = [{ id: "all", label: "すべて" }, ...state.data.sections.map(({ id, label }) => ({ id, label }))];
  for (const option of options) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "section-tab";
    button.textContent = option.label;
    button.dataset.section = option.id;
    button.setAttribute("aria-pressed", String(state.selectedSection === option.id));
    button.addEventListener("click", () => {
      state.selectedSection = option.id;
      renderSectionControls();
      renderCalls();
    });
    tabs.append(button);
  }
}

function renderCalls() {
  const list = $("#call-list");
  const sectionById = new Map(state.data.sections.map((section) => [section.id, section]));
  const calls = state.data.calls.filter((call) => state.selectedSection === "all" || call.sectionId === state.selectedSection);
  $("#call-count").textContent = `${calls.length}件`;
  list.replaceChildren();
  if (!calls.length) {
    const empty = document.createElement("li");
    empty.className = "empty-state";
    empty.textContent = "この区間に登録されたコールはありません。";
    list.append(empty);
    return;
  }
  for (const call of calls) {
    const item = document.createElement("li");
    const button = document.createElement("button");
    button.type = "button";
    button.className = `call-row${state.activeCallId === call.id ? " is-current" : ""}${state.mode === "practice" ? " is-hidden-call" : ""}`;
    button.dataset.callId = call.id;
    const time = document.createElement("span");
    time.className = "call-time";
    time.textContent = formatTime(call.start);
    const text = document.createElement("span");
    text.className = "call-text";
    text.textContent = call.text;
    const section = document.createElement("span");
    section.className = "call-section";
    section.textContent = sectionById.get(call.sectionId)?.label || "—";
    button.append(time, text, section);
    button.addEventListener("click", () => seekToCall(call));
    item.append(button);
    list.append(item);
  }
}

function renderPiAnswer() {
  const input = $("#pi-answer");
  if (!input) return;
  const answer = input.value;
  const grid = $("#pi-answer-grid");
  grid.replaceChildren();
  let wrongPositions = [];
  for (let index = 0; index < PI_DIGITS.length; index += 1) {
    const digit = answer[index];
    const cell = document.createElement("span");
    const correct = digit === PI_DIGITS[index];
    cell.className = digit ? `pi-digit ${correct ? "is-correct" : "is-wrong"}` : "pi-digit is-empty";
    cell.textContent = digit || "·";
    cell.title = `${index + 1}桁目：${digit ? (correct ? "正解" : "不正解") : "未入力"}`;
    cell.setAttribute("aria-label", cell.title);
    if (digit && !correct) wrongPositions.push(index + 1);
    grid.append(cell);
  }
  const feedback = $("#pi-feedback");
  feedback.classList.remove("has-error", "is-success");
  if (!answer.length) {
    feedback.textContent = "入力すると桁ごとに判定します。";
  } else if (wrongPositions.length) {
    feedback.textContent = `不正解の桁：${wrongPositions.join("、")}桁目`;
    feedback.classList.add("has-error");
  } else if (answer.length === PI_DIGITS.length) {
    feedback.textContent = "全40桁正解です！";
    feedback.classList.add("is-success");
  } else {
    feedback.textContent = `${answer.length}桁まで正解です。残り${PI_DIGITS.length - answer.length}桁は未入力です。`;
    feedback.classList.add("is-success");
  }
}

function setupPiPractice(songId) {
  const panel = $("#pi-practice");
  const isTarget = songId === PI_PRACTICE_SONG_ID;
  panel.hidden = !isTarget;
  if (!isTarget) return;
  const reference = $("#pi-reference-value");
  const toggle = $("#toggle-pi-reference");
  reference.textContent = PI_DIGITS;
  reference.classList.remove("is-concealed");
  toggle.textContent = "数字を隠す";
  toggle.setAttribute("aria-pressed", "false");
  $("#pi-answer").value = "";
  renderPiAnswer();
}

function setMode(mode) {
  state.mode = mode;
  document.body.dataset.mode = mode;
  document.querySelectorAll(".mode-button").forEach((button) => {
    const active = button.dataset.mode === mode;
    button.classList.toggle("is-active", active);
    button.setAttribute("aria-pressed", String(active));
  });
  $("#mode-hint").textContent = MODE_HINTS[mode];
  $("#current-call-text").classList.toggle("is-masked", mode !== "review" && Boolean(state.activeCallId));
  renderCalls();
}

function updatePlayback(time) {
  if (!state.data) return;
  const section = state.data.sections.find((item) => time >= item.start && time < item.end) || null;
  const call = state.data.calls.find((item) => time >= item.start && time < item.end) || null;
  $("#player-time").textContent = formatTime(time);
  if (section?.id !== state.currentSectionId) {
    state.currentSectionId = section?.id || null;
    $("#current-section").textContent = section?.label || "区間外";
    const statusSelect = $("#section-status");
    statusSelect.disabled = !section;
    statusSelect.value = section ? (getProgress()[section.id] || "untouched") : "untouched";
  }
  if (call?.id !== state.activeCallId) {
    state.activeCallId = call?.id || null;
    $("#current-call").classList.toggle("has-active-call", Boolean(call));
    const callText = $("#current-call-text");
    callText.textContent = call ? call.text : "コールのない区間です";
    callText.classList.toggle("is-masked", state.mode !== "review" && Boolean(call));
    renderCalls();
  }
}

function seekToCall(call) {
  if (!state.player || typeof state.player.seekTo !== "function") {
    $("#player-message").textContent = "プレーヤーの準備ができていません。動画を読み込み直してください。";
    return;
  }
  state.player.seekTo(call.start, true);
  if (typeof state.player.playVideo === "function") state.player.playVideo();
  updatePlayback(call.start);
}

function showPlayerError(message, event) {
  $("#player-fallback").hidden = false;
  $("#player-fallback").textContent = message;
  if (event) $("#player-message").textContent = `YouTubeプレーヤーエラー (${event.data})`;
}

function initPlayer() {
  if (state.playerRequested) {
    if (state.playerReady) state.player.loadVideoById(state.data.song.youtubeVideoId);
    return;
  }
  state.playerRequested = true;
  window.onYouTubeIframeAPIReady = () => {
    state.player = new YT.Player("youtube-player", {
      videoId: state.data.song.youtubeVideoId,
      playerVars: { playsinline: 1, rel: 0, origin: window.location.origin },
      events: {
        onReady: () => {
          state.playerReady = true;
          $("#player-fallback").hidden = true;
          $("#player-message").textContent = "再生・一時停止は動画内のコントロールから操作できます。";
          updatePlayback(0);
          state.ticker = window.setInterval(() => {
            if (state.player?.getCurrentTime) updatePlayback(state.player.getCurrentTime());
          }, 250);
        },
        onStateChange: (event) => {
          if (event.data === YT.PlayerState.PLAYING) $("#player-message").textContent = "再生中 — コールが動画に同期します。";
          if (event.data === YT.PlayerState.PAUSED) $("#player-message").textContent = "一時停止中。";
          if (event.data === YT.PlayerState.ENDED) updatePlayback(0);
        },
        onError: (event) => showPlayerError("動画を埋め込めません。YouTubeで公式動画をご覧ください。", event)
      }
    });
  };
  const script = document.createElement("script");
  script.src = "https://www.youtube.com/iframe_api";
  script.onerror = () => showPlayerError("YouTube APIを読み込めません。通信を確認してください。");
  document.head.append(script);
}

async function loadLyrics() {
  const lyrics = $("#song-lyrics");
  const lyricsFile = state.data.song.lyricsFile;
  if (!lyricsFile) {
    lyrics.textContent = "この楽曲の歌詞は登録されていません。";
    $(".lyrics-panel").hidden = true;
    return;
  }
  $(".lyrics-panel").hidden = false;
  lyrics.textContent = "歌詞を読み込んでいます…";
  try {
    const response = await fetch(lyricsFile);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    lyrics.textContent = await response.text();
  } catch {
    lyrics.textContent = "歌詞を読み込めませんでした。ページを再読み込みしてください。";
  }
}

function showSongPicker() {
  if (state.playerReady) state.player.pauseVideo();
  $("#song-picker").hidden = false;
  $("#practice-view").hidden = true;
  $("#header-link").textContent = "曲を選ぶ ↓";
  $("#header-link").href = "#songs";
  document.title = "こよコール｜曲を選ぶ";
  history.replaceState(null, "", `${location.pathname}${location.search}#songs`);
  window.scrollTo(0, 0);
}

async function selectSong(songId, updateUrl = true) {
  const song = state.songs.find((entry) => entry.id === songId);
  if (!song) return showSongPicker();
  const loadToken = ++state.loadToken;
  state.song = song;
  state.data = null;
  state.selectedSection = "all";
  state.currentSectionId = null;
  state.activeCallId = null;
  if (updateUrl) history.pushState(null, "", `#song/${encodeURIComponent(song.id)}`);
  $("#song-picker").hidden = true;
  $("#practice-view").hidden = false;
  $("#header-link").textContent = "曲選択に戻る ↑";
  $("#header-link").href = "#songs";
  $("#song-title").textContent = song.title;
  document.title = `${song.title}｜コール練習`;
  $(".artist").replaceChildren();
  const artist = document.createElement("span");
  artist.textContent = song.artist || "博衣こより";
  $(".artist").append(artist);
  $("#official-video-link").href = `https://www.youtube.com/watch?v=${encodeURIComponent(song.youtubeVideoId || "")}`;
  $(".hero-art").hidden = true;
  $("#player-fallback").hidden = false;
  $("#player-fallback").textContent = "動画を読み込んでいます…";
  $("#player-message").textContent = "楽曲データを読み込んでいます…";
  try {
    const response = await fetch(song.dataFile);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const data = await response.json();
    if (loadToken !== state.loadToken) return;
    state.data = data;
    setupPiPractice(song.id);
    if (data.song.thumbnail) {
      $(".hero-art img").src = data.song.thumbnail;
      $(".hero-art img").alt = `${data.song.title}のサムネイル`;
      $(".hero-art").hidden = false;
    }
    renderProgress();
    renderSectionControls();
    renderCalls();
    $("#section-status").value = "untouched";
    loadLyrics();
    initPlayer();
    if (state.playerReady) {
      $("#player-fallback").hidden = true;
      updatePlayback(0);
    }
    window.scrollTo(0, 0);
  } catch (error) {
    if (loadToken !== state.loadToken) return;
    $("#call-list").innerHTML = '<li class="empty-state">コール情報を読み込めませんでした。</li>';
    $("#player-message").textContent = "楽曲データを読み込めませんでした。ネットワークと曲データの設定をご確認ください。";
    console.error("Failed to load song data", error);
  }
}

async function start() {
  migrateProgress();
  try {
    const response = await fetch("data/songs.json");
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    state.songs = await response.json();
    renderSongList();
    $("#section-status").addEventListener("change", (event) => {
      if (!state.currentSectionId || !state.song) return;
      const progress = { ...getProgress(), [state.currentSectionId]: event.target.value };
      state.progressBySong[state.song.id] = progress;
      persistProgress();
    });
    document.querySelectorAll(".mode-button").forEach((button) => button.addEventListener("click", () => setMode(button.dataset.mode)));
    $("#reset-progress").addEventListener("click", () => {
      if (!window.confirm("この楽曲の全区間の習得状況を削除しますか？")) return;
      delete state.progressBySong[state.song.id];
      try { localStorage.setItem(STATUS_KEY, JSON.stringify(state.progressBySong)); } catch { /* Keep the current view reset. */ }
      renderProgress();
      if (state.currentSectionId) $("#section-status").value = "untouched";
      $("#player-message").textContent = "この楽曲の習得状況をリセットしました。";
    });
    $("#toggle-pi-reference").addEventListener("click", (event) => {
      const concealed = $("#pi-reference-value").classList.toggle("is-concealed");
      event.currentTarget.textContent = concealed ? "数字を表示" : "数字を隠す";
      event.currentTarget.setAttribute("aria-pressed", String(concealed));
    });
    $("#pi-answer").addEventListener("input", (event) => {
      const input = event.currentTarget;
      const digits = input.value.replace(/\D/g, "").slice(0, PI_DIGITS.length);
      if (input.value !== digits) input.value = digits;
      renderPiAnswer();
    });
    $("#clear-pi-answer").addEventListener("click", () => {
      $("#pi-answer").value = "";
      renderPiAnswer();
      $("#pi-answer").focus();
    });
    $("#back-to-songs").addEventListener("click", showSongPicker);
    $("#header-link").addEventListener("click", (event) => {
      if (!state.song || $("#practice-view").hidden) return;
      event.preventDefault();
      showSongPicker();
    });
    window.addEventListener("popstate", () => {
      const match = location.hash.match(/^#song\/(.+)$/);
      if (match) selectSong(decodeURIComponent(match[1]), false);
      else showSongPicker();
    });
    const initialMatch = location.hash.match(/^#song\/(.+)$/);
    if (initialMatch) await selectSong(decodeURIComponent(initialMatch[1]), false);
    else showSongPicker();
  } catch (error) {
    $("#song-list").textContent = "楽曲一覧を読み込めませんでした。ページをHTTPサーバー経由で開き、data/songs.jsonをご確認ください。";
    console.error("Failed to load song catalog", error);
  }
}

start();
