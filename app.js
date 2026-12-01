const STATUS_KEY = "koyori-call-practice:progress:v1";
const CONSENT_KEY = "koyori-call-practice:policy-accepted:v1";
const MODE_HINTS = {
  review: "コールを見ながら、タイミングを確認しましょう。",
  memory: "現在のコールだけを隠しています。一覧を見ながら思い出しましょう。",
  practice: "コールをすべて隠して、本番のつもりで練習しましょう。"
};

const state = { data: null, player: null, mode: "review", selectedSection: "all", currentSectionId: null, activeCallId: null, ticker: null, progress: {} };
const $ = (selector) => document.querySelector(selector);

function formatTime(seconds) {
  const value = Math.max(0, Math.floor(seconds));
  return `${String(Math.floor(value / 60)).padStart(2, "0")}:${String(value % 60).padStart(2, "0")}`;
}

function readProgress() {
  try {
    const saved = JSON.parse(localStorage.getItem(STATUS_KEY) || "{}");
    return saved && typeof saved === "object" ? saved : {};
  } catch {
    return {};
  }
}

function persistProgress() {
  try {
    localStorage.setItem(STATUS_KEY, JSON.stringify(state.progress));
    renderProgress();
    $("#player-message").textContent = "習得状況をこのブラウザーに保存しました。";
  } catch {
    $("#player-message").textContent = "保存できませんでした。ブラウザーの保存設定をご確認ください。";
  }
}

function renderProgress() {
  const container = $("#progress-list");
  container.replaceChildren();
  let mastered = 0;
  for (const section of state.data.sections) {
    const status = state.progress[section.id] || "untouched";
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
    statusSelect.value = section ? (state.progress[section.id] || "untouched") : "untouched";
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

function initPlayer() {
  const onYouTubeIframeAPIReady = () => {
    state.player = new YT.Player("youtube-player", {
      videoId: state.data.song.youtubeVideoId,
      playerVars: { playsinline: 1, rel: 0, origin: window.location.origin },
      events: {
        onReady: () => {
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
        onError: (event) => {
          $("#player-fallback").hidden = false;
          $("#player-fallback").textContent = "動画を埋め込めません。YouTubeで公式動画をご覧ください。";
          $("#player-message").textContent = `YouTubeプレーヤーエラー (${event.data})`;
        }
      }
    });
  };
  window.onYouTubeIframeAPIReady = onYouTubeIframeAPIReady;
  const script = document.createElement("script");
  script.src = "https://www.youtube.com/iframe_api";
  script.onerror = () => {
    $("#player-fallback").hidden = false;
    $("#player-fallback").textContent = "YouTube APIを読み込めません。通信を確認してください。";
    $("#player-message").textContent = "動画の読み込みに失敗しました。コール一覧は利用できます。";
  };
  document.head.append(script);
}

async function loadLyrics() {
  const lyrics = $("#song-lyrics");
  try {
    const response = await fetch("data/lyrics.txt");
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    lyrics.textContent = await response.text();
  } catch {
    lyrics.textContent = "歌詞を読み込めませんでした。ページを再読み込みしてください。";
  }
}

async function start() {
  state.progress = readProgress();
  loadLyrics();
  try {
    const response = await fetch("data/song.json");
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    state.data = await response.json();
    renderProgress();
    renderSectionControls();
    renderCalls();
    $("#section-status").addEventListener("change", (event) => {
      if (!state.currentSectionId) return;
      state.progress[state.currentSectionId] = event.target.value;
      persistProgress();
    });
    document.querySelectorAll(".mode-button").forEach((button) => button.addEventListener("click", () => setMode(button.dataset.mode)));
    $("#reset-progress").addEventListener("click", () => {
      if (!window.confirm("このブラウザーに保存した全区間の習得状況を削除しますか？")) return;
      state.progress = {};
      try {
        localStorage.removeItem(STATUS_KEY);
      } catch {
        // The in-memory progress is still reset for this page view.
      }
      renderProgress();
      if (state.currentSectionId) $("#section-status").value = "untouched";
      $("#player-message").textContent = "このブラウザーの習得状況をリセットしました。";
    });
    initPlayer();
  } catch (error) {
    $("#call-list").innerHTML = '<li class="empty-state">コール情報を読み込めませんでした。</li>';
    $("#player-message").textContent = "ページをHTTPサーバー経由で開き、data/song.jsonが読み込めることをご確認ください。";
    console.error("Failed to load song data", error);
  }
}

function enterSite() {
  $("#site-content").hidden = false;
  start();
}

function requirePolicyConsent() {
  const dialog = $("#policy-consent");
  const checkbox = $("#consent-checkbox");
  const accept = $("#consent-accept");
  try {
    if (localStorage.getItem(CONSENT_KEY) === "accepted") {
      enterSite();
      return;
    }
  } catch {
    // Ask for consent on every visit when browser storage is unavailable.
  }

  dialog.showModal();
  dialog.addEventListener("cancel", (event) => event.preventDefault());
  checkbox.addEventListener("change", () => { accept.disabled = !checkbox.checked; });
  accept.addEventListener("click", () => {
    if (!checkbox.checked) return;
    try {
      localStorage.setItem(CONSENT_KEY, "accepted");
    } catch {
      // Consent applies to the current page view when browser storage is unavailable.
    }
    dialog.close();
    enterSite();
  });
}

requirePolicyConsent();
