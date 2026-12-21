(function () {
  const { CLASS_PRESETS, PRECISION_TAXONOMIES, TAXONOMY_LABELS_ZH, inferTagsFromPath } = window.APP_PRESETS;

  const IMAGE_EXT_RE = /\.(jpe?g|png|webp|gif|avif|bmp)$/i;
  const SETTINGS_KEY = "sketch_pra_settings_v1";
  const CUSTOM_CLASSES_KEY = "sketch_pra_custom_classes_v1";
  const CUSTOM_TAGS_KEY = "sketch_pra_custom_tags_v1";
  const LAST_CONFIG_KEY = "sketch_pra_last_config_v1";
  const SAVED_PRESETS_KEY = "sketch_pra_saved_presets_v1";
  const LAST_IMPORT_KEY = "sketch_pra_last_import_v1";

  const state = {
    tab: "study",
    rootDirHandle: null,
    imagesDirHandle: null,
    rootFolderName: "",
    library: [], // { path, name, folder, file, fileHandle, url, orientation, clothing, gender, age, taxonomies, credit, tagged }
    tagsMap: {}, // path -> tagRecord
    customTags: [],
    lastImportedPaths: new Set(),
    selectedPaths: new Set(),
    batchAddTags: new Set(),

    filters: {
      clothing: "all",
      gender: "all",
      ages: new Set(["baby", "child", "teen", "adult"]),
      orientation: "any",
      includeTags: new Set(),
      includeMode: "and",
      excludeTags: new Set()
    },

    timing: {
      mode: "standard",
      stdDuration: 30,
      stdCountMode: "unlimited",
      stdCountVal: 20,
      shuffle: true,
      classPresetId: "30m"
    },

    customClasses: [],
    savedPresets: [],
    settings: {
      darkMode: false,
      timerSize: "large",
      wakeLock: true,
      wakeLockV2Defaulted: true,
      soundWarning: true,
      soundSwitchMode: "long",
      avoidNudity: false
    },

    player: {
      active: false,
      paused: false,
      toolbarHidden: false,
      segments: [],       // [{ type: 'pose'|'break', count, duration }]
      segIdx: 0,
      poseInSegIdx: 0,    // 0-based within current segment
      remainingSec: 30,
      pool: [],
      poolCursor: 0,
      history: [],        // array of library items shown in this session
      historyCursor: -1,
      timerId: null,
      sessionId: 0,
      poseEndAt: 0,
      remainingMs: 0,
      lastWarnedSec: null,
      isTransitioning: false,
      isCountingDown: false,
      countdownCtrl: null,
      wakeLockSentinel: null,
      wakeLockVideo: null,
      wakeLockStream: null,
      wakeLockDrawTimer: null
    },

    singleTagTarget: null
  };

  // ==================== 工具函数 ====================
  const $ = (id) => document.getElementById(id);

  function formatDurationShort(sec) {
    if (sec < 60) return `${sec} seconds`;
    if (sec % 60 === 0) {
      const m = sec / 60;
      return m === 1 ? "1 minute" : `${m} minutes`;
    }
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return `${m}m ${s}s`;
  }

  function formatClock(sec) {
    const s = Math.max(0, Math.floor(sec));
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const rem = s % 60;
    const pad = (n) => String(n).padStart(2, "0");
    return h > 0 ? `${h}:${pad(m)}:${pad(rem)}` : `${pad(m)}:${pad(rem)}`;
  }

  function shuffleArray(arr) {
    const copy = arr.slice();
    for (let i = copy.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [copy[i], copy[j]] = [copy[j], copy[i]];
    }
    return copy;
  }

  function getAllClassPresets() {
    return [...CLASS_PRESETS, ...state.customClasses];
  }

  function getAllTaxonomies() {
    const set = new Set([...PRECISION_TAXONOMIES, ...state.customTags]);
    for (const item of state.library) {
      for (const t of item.taxonomies || []) set.add(t);
    }
    return [...set];
  }

  function addCustomTag(rawName) {
    const clean = (rawName || "").trim();
    if (!clean) return null;
    if (!PRECISION_TAXONOMIES.includes(clean) && !state.customTags.includes(clean)) {
      state.customTags.push(clean);
      localStorage.setItem(CUSTOM_TAGS_KEY, JSON.stringify(state.customTags));
    }
    return clean;
  }

  // ==================== 设置持久化 ====================
  function loadSettings() {
    try {
      const raw = localStorage.getItem(SETTINGS_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        Object.assign(state.settings, parsed);
        if (!parsed.wakeLockV2Defaulted) {
          state.settings.wakeLock = true;
          state.settings.wakeLockV2Defaulted = true;
          localStorage.setItem(SETTINGS_KEY, JSON.stringify(state.settings));
        }
      }
    } catch (_) {}
    try {
      const cc = localStorage.getItem(CUSTOM_CLASSES_KEY);
      if (cc) state.customClasses = JSON.parse(cc) || [];
    } catch (_) {}
    try {
      const ct = localStorage.getItem(CUSTOM_TAGS_KEY);
      if (ct) state.customTags = JSON.parse(ct) || [];
    } catch (_) {}
    try {
      const li = localStorage.getItem(LAST_IMPORT_KEY);
      if (li) state.lastImportedPaths = new Set(JSON.parse(li) || []);
    } catch (_) {}
    applySettingsToUI();
  }

  function saveSettings() {
    state.settings.wakeLockV2Defaulted = true;
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(state.settings));
    applySettingsToUI();
    updateMatchCount();
  }

  function applySettingsToUI() {
    document.documentElement.setAttribute("data-theme", state.settings.darkMode ? "dark" : "light");
    $("set-dark-mode").checked = state.settings.darkMode;
    $("set-timer-size").value = state.settings.timerSize;
    $("set-wake-lock").checked = state.settings.wakeLock;
    $("set-sound-warning").checked = state.settings.soundWarning;
    $("set-sound-switch-mode").value = state.settings.soundSwitchMode;
    $("set-avoid-nudity").checked = state.settings.avoidNudity;

    const pill = $("player-timer-pill");
    pill.classList.remove("small", "medium", "large");
    pill.classList.add(state.settings.timerSize);

    const nudeBtn = document.querySelector('#filter-clothing button[data-val="nude"]');
    if (state.settings.avoidNudity) {
      $("nudity-lock-badge").classList.remove("hidden");
      nudeBtn.disabled = true;
      if (state.filters.clothing === "nude") {
        state.filters.clothing = "covered";
        syncButtonGroup("#filter-clothing", "covered");
      }
    } else {
      $("nudity-lock-badge").classList.add("hidden");
      nudeBtn.disabled = false;
    }
  }

  // ==================== 导航切换 ====================
  function switchTab(tab) {
    state.tab = tab;
    document.querySelectorAll(".nav-tab").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.tab === tab);
    });
    $("view-study").classList.toggle("hidden", tab !== "study");
    $("view-library").classList.toggle("hidden", tab !== "library");
    $("view-settings").classList.toggle("hidden", tab !== "settings");
    if (tab === "library") {
      renderLibraryGrid();
    }
  }

  // ==================== 本地文件夹加载与图片扫描 ====================
  async function initDirectoryReconnect() {
    if (!("showDirectoryPicker" in window)) return;
    $("lbl-webkitdir").classList.add("hidden");
    try {
      const handle = await window.AppDB.getDirHandle();
      if (handle) {
        state.rootDirHandle = handle;
        $("btn-reconnect-dir").classList.remove("hidden");
        $("btn-reconnect-dir").textContent = `恢复上次目录: ${handle.name}`;
      }
    } catch (_) {}
  }

  async function pickDirectoryFSA() {
    if (!("showDirectoryPicker" in window)) {
      alert("当前浏览器或 file:// 协议不支持 DirectoryPicker，请使用右侧「兼容导入文件夹」按钮，或通过本地 HTTP 服务打开。");
      return;
    }
    try {
      const handle = await window.showDirectoryPicker({ mode: "readwrite" }).catch(() =>
        window.showDirectoryPicker({ mode: "read" })
      );
      if (!handle) return;
      state.rootDirHandle = handle;
      await window.AppDB.saveDirHandle(handle);
      await loadFromDirHandle(handle);
    } catch (err) {
      if (err.name !== "AbortError") {
        console.error(err);
        alert("无法打开文件夹: " + err.message);
      }
    }
  }

  async function reconnectLastDir() {
    if (!state.rootDirHandle) return;
    try {
      let perm = await state.rootDirHandle.queryPermission({ mode: "readwrite" });
      if (perm !== "granted") {
        perm = await state.rootDirHandle.requestPermission({ mode: "readwrite" });
      }
      if (perm !== "granted") {
        perm = await state.rootDirHandle.requestPermission({ mode: "read" });
      }
      if (perm === "granted") {
        await loadFromDirHandle(state.rootDirHandle);
      }
    } catch (err) {
      console.error(err);
      alert("恢复文件夹权限失败，请重新选择文件夹。");
    }
  }

  async function scanDirRecursive(dirHandle, prefix, outFiles) {
    for await (const [name, entry] of dirHandle.entries()) {
      if (name.startsWith(".") || name === "raw_images") continue;
      const relPath = prefix ? `${prefix}/${name}` : name;
      if (entry.kind === "directory") {
        await scanDirRecursive(entry, relPath, outFiles);
      } else if (entry.kind === "file" && IMAGE_EXT_RE.test(name)) {
        outFiles.push({ path: relPath, name, folder: prefix || "(根目录)", fileHandle: entry });
      }
    }
  }

  async function loadFromDirHandle(dirHandle) {
    if (/^(raw_images|images)$/i.test(dirHandle.name)) {
      alert(`你当前选择的是 ${dirHandle.name} 子目录。请改为选择上一级的仓库根目录（sketch-pra），这样图片才会写入 images/，manifest.json 才会写入仓库根目录！`);
      state.rootDirHandle = null;
      return;
    }
    state.rootDirHandle = dirHandle;
    state.rootFolderName = dirHandle.name;

    // 若选择的是仓库根目录（包含 images 子目录），则以 images/ 作为图库根目录
    let scanTarget = dirHandle;
    try {
      scanTarget = await dirHandle.getDirectoryHandle("images");
    } catch (_) {
      scanTarget = dirHandle;
    }
    state.imagesDirHandle = scanTarget;

    const rawFiles = [];
    await scanDirRecursive(scanTarget, "", rawFiles);

    const dbTags = await window.AppDB.getAllTags();
    const jsonTags =
      (await window.AppDB.readTagsJsonFromDir(scanTarget)) ||
      (await window.AppDB.readTagsJsonFromDir(dirHandle));
    const mergedTags = { ...dbTags };
    if (jsonTags) {
      for (const [k, v] of Object.entries(jsonTags)) {
        if (!mergedTags[k] || (v.updatedAt || 0) >= (mergedTags[k].updatedAt || 0)) {
          mergedTags[k] = v;
        }
      }
    }
    state.tagsMap = mergedTags;
    $("repo-write-badge").classList.remove("hidden");
    $("repo-write-badge").textContent = `已连接可写仓库: ${dirHandle.name}`;
    $("btn-reconnect-dir").classList.add("hidden");
    hydrateLibrary(rawFiles);
  }

  async function loadFromWebkitFiles(fileList) {
    if (!fileList || !fileList.length) return;
    state.rootDirHandle = null;
    const firstRel = fileList[0].webkitRelativePath || fileList[0].name;
    state.rootFolderName = firstRel.includes("/") ? firstRel.split("/")[0] : "本地导入";

    const rawFiles = [];
    for (const file of fileList) {
      if (!IMAGE_EXT_RE.test(file.name)) continue;
      const rel = file.webkitRelativePath || file.name;
      const parts = rel.split("/");
      const folder = parts.length > 2 ? parts.slice(1, -1).join("/") : "(根目录)";
      const cleanPath = parts.length > 1 ? parts.slice(1).join("/") : rel;
      rawFiles.push({ path: cleanPath, name: file.name, folder, file });
    }
    state.tagsMap = await window.AppDB.getAllTags();
    hydrateLibrary(rawFiles);
  }

  function hydrateLibrary(rawFiles) {
    // 释放旧的 ObjectURL
    for (const item of state.library) {
      if (item.url && item.url.startsWith("blob:")) {
        URL.revokeObjectURL(item.url);
      }
    }

    state.library = rawFiles.map((f) => {
      const saved = state.tagsMap[f.path];
      const inferred = inferTagsFromPath(f.path);
      return {
        path: f.path,
        name: f.name,
        folder: f.folder,
        file: f.file || null,
        fileHandle: f.fileHandle || null,
        url: f.url || null,
        orientation: (saved && saved.orientation) || f.orientation || "unknown",
        clothing: (saved && saved.clothing) || f.clothing || inferred.clothing,
        gender: (saved && saved.gender) || f.gender || inferred.gender,
        age: (saved && saved.age) || f.age || inferred.age,
        taxonomies: (saved && Array.isArray(saved.taxonomies) ? saved.taxonomies : f.taxonomies || inferred.taxonomies).slice(),
        credit: (saved && saved.credit) || f.credit || "",
        tagged: Boolean(saved && saved.tagged)
      };
    });

    state.selectedPaths.clear();
    updateLibraryHeaderStatus();
    populateFolderFilter();
    renderPrecisionTagCloud();
    renderBatchTagsCloud();
    updateMatchCount();
    if (state.tab === "library") renderLibraryGrid();
    detectOrientationsInBackground();
  }

  async function ensureItemUrl(item) {
    if (item.url) return item.url;
    if (item.file) {
      item.url = URL.createObjectURL(item.file);
      return item.url;
    }
    if (item.fileHandle) {
      const file = await item.fileHandle.getFile();
      item.file = file;
      item.url = URL.createObjectURL(file);
      return item.url;
    }
    return "";
  }

  async function detectOrientationsInBackground() {
    const unknownItems = state.library.filter((i) => i.orientation === "unknown");
    const batchSize = 8;
    for (let i = 0; i < unknownItems.length; i += batchSize) {
      const chunk = unknownItems.slice(i, i + batchSize);
      await Promise.all(
        chunk.map(async (item) => {
          try {
            const url = await ensureItemUrl(item);
            if (!url) return;
            await new Promise((res) => {
              const img = new Image();
              img.onload = () => {
                item.orientation = img.naturalHeight >= img.naturalWidth ? "portrait" : "landscape";
                res();
              };
              img.onerror = () => res();
              img.src = url;
            });
          } catch (_) {}
        })
      );
      updateMatchCount();
    }
  }

  function updateLibraryHeaderStatus() {
    const total = state.library.length;
    const tagged = state.library.filter((i) => i.tagged).length;
    if (total === 0) {
      $("header-lib-status").textContent = "未加载图库";
    } else {
      $("header-lib-status").textContent = `${state.rootFolderName} · ${total} 张 (已标 ${tagged})`;
    }
  }

  // ==================== 筛选逻辑 ====================
  function getFilteredImages() {
    const f = state.filters;
    return state.library.filter((item) => {
      if (state.settings.avoidNudity && item.clothing === "nude") return false;
      if (f.clothing !== "all" && item.clothing !== f.clothing) return false;
      if (f.gender !== "all" && item.gender !== f.gender) return false;
      if (!f.ages.has(item.age)) return false;
      if (f.orientation !== "any" && item.orientation !== "unknown" && item.orientation !== f.orientation) return false;

      if (f.includeTags.size > 0) {
        const includeList = [...f.includeTags];
        const matchedInclude =
          f.includeMode === "or"
            ? includeList.some((t) => item.taxonomies.includes(t))
            : includeList.every((t) => item.taxonomies.includes(t));
        if (!matchedInclude) return false;
      }
      if (f.excludeTags.size > 0) {
        const hasAnyExcluded = [...f.excludeTags].some((t) => item.taxonomies.includes(t));
        if (hasAnyExcluded) return false;
      }
      return true;
    });
  }

  function updateMatchCount() {
    const matched = getFilteredImages().length;
    const badge = $("match-count-badge");
    badge.textContent = `当前匹配图片：${matched} 张`;
    badge.classList.toggle("empty", matched === 0);
    $("btn-start-session").disabled = matched === 0;
    $("btn-quick-start").disabled = matched === 0;
    const hasLib = state.library.length > 0;
    document.querySelectorAll(".preset-launch-btn").forEach((btn) => {
      btn.disabled = !hasLib;
    });
  }

  function syncButtonGroup(containerSelector, activeVal) {
    document.querySelectorAll(`${containerSelector} .choice-btn`).forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.val === activeVal);
    });
  }

  function renderPrecisionTagCloud() {
    const container = $("precision-tag-cloud");
    container.innerHTML = "";
    for (const tag of getAllTaxonomies()) {
      const chip = document.createElement("button");
      chip.type = "button";
      chip.className = "tag-chip";
      if (state.filters.includeTags.has(tag)) chip.classList.add("include");
      else if (state.filters.excludeTags.has(tag)) chip.classList.add("exclude");
      const zh = TAXONOMY_LABELS_ZH[tag];
      chip.textContent = zh ? `${tag} · ${zh}` : tag;
      chip.addEventListener("click", () => {
        if (state.filters.includeTags.has(tag)) {
          state.filters.includeTags.delete(tag);
          state.filters.excludeTags.add(tag);
        } else if (state.filters.excludeTags.has(tag)) {
          state.filters.excludeTags.delete(tag);
        } else {
          state.filters.includeTags.add(tag);
        }
        renderPrecisionTagCloud();
        updateMatchCount();
      });
      container.appendChild(chip);
    }
  }

  // ==================== 课堂模式渲染与自定义 ====================
  function renderClassPresets() {
    const list = $("class-preset-list");
    list.innerHTML = "";
    const all = getAllClassPresets();
    for (const preset of all) {
      const label = document.createElement("label");
      label.className = "toggle-label";
      const radio = document.createElement("input");
      radio.type = "radio";
      radio.name = "class-preset";
      radio.value = preset.id;
      radio.checked = state.timing.classPresetId === preset.id;
      radio.addEventListener("change", () => {
        state.timing.classPresetId = preset.id;
        renderClassDetails();
      });
      const span = document.createElement("span");
      span.textContent = preset.label;
      label.appendChild(radio);
      label.appendChild(span);
      list.appendChild(label);
    }
    renderClassDetails();
  }

  function renderClassDetails() {
    const preset = getAllClassPresets().find((p) => p.id === state.timing.classPresetId) || CLASS_PRESETS[0];
    const ul = $("class-details-list");
    ul.innerHTML = "";
    let totalSec = 0;
    for (const seg of preset.segments) {
      const li = document.createElement("li");
      if (seg.type === "break") {
        li.textContent = `Break (休息): ${formatDurationShort(seg.duration)}`;
        li.style.color = "var(--warning)";
      } else {
        li.textContent = `${seg.count} ${seg.count === 1 ? "pose" : "poses"}, ${formatDurationShort(seg.duration)}`;
      }
      totalSec += seg.count * seg.duration;
      ul.appendChild(li);
    }
    $("class-details-total").textContent = `Total: ${formatDurationShort(totalSec)}`;
  }

  // 自定义课程弹窗
  let draftCustomSegs = [];
  function openCustomClassModal() {
    draftCustomSegs = [
      { type: "pose", count: 5, duration: 30 },
      { type: "pose", count: 3, duration: 120 },
      { type: "break", count: 1, duration: 300 },
      { type: "pose", count: 1, duration: 600 }
    ];
    renderDraftCustomSegs();
    $("modal-custom-class").classList.remove("hidden");
  }

  function renderDraftCustomSegs() {
    const box = $("custom-segments-container");
    box.innerHTML = "";
    draftCustomSegs.forEach((seg, idx) => {
      const row = document.createElement("div");
      row.style.cssText = "display:flex; align-items:center; gap:8px; flex-wrap:wrap;";
      const tag = document.createElement("span");
      tag.className = "mini-badge";
      tag.textContent = seg.type === "break" ? "休息段" : "练习段";
      row.appendChild(tag);

      if (seg.type === "pose") {
        const countIn = document.createElement("input");
        countIn.type = "number";
        countIn.min = 1;
        countIn.max = 100;
        countIn.value = seg.count;
        countIn.className = "input-inline";
        countIn.style.width = "70px";
        countIn.addEventListener("change", () => {
          seg.count = Math.max(1, parseInt(countIn.value, 10) || 1);
        });
        row.appendChild(countIn);
        row.appendChild(document.createTextNode("张 ×"));
      }

      const durIn = document.createElement("input");
      durIn.type = "number";
      durIn.min = 5;
      durIn.max = 7200;
      durIn.value = seg.duration;
      durIn.className = "input-inline";
      durIn.style.width = "84px";
      durIn.addEventListener("change", () => {
        seg.duration = Math.max(5, parseInt(durIn.value, 10) || 30);
      });
      row.appendChild(durIn);
      row.appendChild(document.createTextNode("秒"));

      const delBtn = document.createElement("button");
      delBtn.className = "btn btn-sm";
      delBtn.textContent = "删除";
      delBtn.disabled = draftCustomSegs.length <= 1;
      delBtn.addEventListener("click", () => {
        draftCustomSegs.splice(idx, 1);
        renderDraftCustomSegs();
      });
      row.appendChild(delBtn);
      box.appendChild(row);
    });
  }

  // ==================== 全屏播放器 (ToolOverlay) ====================
  function buildSessionSegments() {
    if (state.timing.mode === "standard") {
      const checked = document.querySelector('input[name="std-dur"]:checked');
      let dur = 30;
      if (checked && checked.value === "custom") {
        const v = Math.max(5, parseInt($("std-custom-val").value, 10) || 60);
        const unit = parseInt($("std-custom-unit").value, 10) || 1;
        dur = v * unit;
      } else if (checked) {
        dur = parseInt(checked.value, 10) || 30;
      }
      const countMode = document.querySelector('input[name="std-count-mode"]:checked').value;
      const count = countMode === "unlimited" ? Infinity : Math.min(500, Math.max(2, parseInt($("std-count-val").value, 10) || 20));
      return [{ type: "pose", count, duration: dur }];
    } else {
      const preset = getAllClassPresets().find((p) => p.id === state.timing.classPresetId) || CLASS_PRESETS[0];
      return preset.segments.map((s) => ({ ...s }));
    }
  }

  function collectCurrentConfig() {
    const checkedDur = document.querySelector('input[name="std-dur"]:checked');
    const countMode = document.querySelector('input[name="std-count-mode"]:checked');
    return {
      clothing: state.filters.clothing,
      gender: state.filters.gender,
      ages: [...state.filters.ages],
      orientation: state.filters.orientation,
      includeTags: [...state.filters.includeTags],
      includeMode: state.filters.includeMode,
      excludeTags: [...state.filters.excludeTags],
      timingMode: state.timing.mode,
      stdDur: checkedDur ? checkedDur.value : "30",
      stdCustomVal: $("std-custom-val").value,
      stdCustomUnit: $("std-custom-unit").value,
      stdCountMode: countMode ? countMode.value : "unlimited",
      stdCountVal: $("std-count-val").value,
      shuffle: state.timing.shuffle,
      classPresetId: state.timing.classPresetId
    };
  }

  function applySessionConfig(cfg) {
    if (!cfg || typeof cfg !== "object") return;
    if (cfg.clothing) {
      state.filters.clothing = state.settings.avoidNudity && cfg.clothing === "nude" ? "covered" : cfg.clothing;
      syncButtonGroup("#filter-clothing", state.filters.clothing);
    }
    if (cfg.gender) {
      state.filters.gender = cfg.gender;
      syncButtonGroup("#filter-gender", cfg.gender);
    }
    if (Array.isArray(cfg.ages)) {
      state.filters.ages = new Set(cfg.ages);
      document.querySelectorAll('#filter-ages input[type="checkbox"]').forEach((cb) => {
        cb.checked = state.filters.ages.has(cb.value);
      });
      $("btn-age-all").classList.toggle("active", state.filters.ages.size === 4);
    }
    if (cfg.orientation) {
      state.filters.orientation = cfg.orientation;
      syncButtonGroup("#filter-orientation", cfg.orientation);
    }
    if (Array.isArray(cfg.includeTags)) state.filters.includeTags = new Set(cfg.includeTags);
    if (cfg.includeMode === "or" || cfg.includeMode === "and") {
      state.filters.includeMode = cfg.includeMode;
      syncButtonGroup("#filter-include-mode", state.filters.includeMode);
    }
    if (Array.isArray(cfg.excludeTags)) state.filters.excludeTags = new Set(cfg.excludeTags);

    if (cfg.timingMode) {
      state.timing.mode = cfg.timingMode;
      document.querySelectorAll("#timing-mode-switch .choice-btn").forEach((b) =>
        b.classList.toggle("active", b.dataset.mode === state.timing.mode)
      );
      $("panel-standard-timing").classList.toggle("hidden", state.timing.mode !== "standard");
      $("panel-class-timing").classList.toggle("hidden", state.timing.mode !== "class");
    }
    if (cfg.stdDur) {
      const r = document.querySelector(`input[name="std-dur"][value="${cfg.stdDur}"]`);
      if (r) r.checked = true;
    }
    if (cfg.stdCustomVal) $("std-custom-val").value = cfg.stdCustomVal;
    if (cfg.stdCustomUnit) $("std-custom-unit").value = cfg.stdCustomUnit;
    if (cfg.stdCountMode) {
      const cm = document.querySelector(`input[name="std-count-mode"][value="${cfg.stdCountMode}"]`);
      if (cm) cm.checked = true;
    }
    if (cfg.stdCountVal) $("std-count-val").value = cfg.stdCountVal;
    if (typeof cfg.shuffle === "boolean") {
      state.timing.shuffle = cfg.shuffle;
      $("opt-shuffle").checked = cfg.shuffle;
    }
    if (cfg.classPresetId) state.timing.classPresetId = cfg.classPresetId;
  }

  function saveLastSessionConfig() {
    try {
      localStorage.setItem(LAST_CONFIG_KEY, JSON.stringify(collectCurrentConfig()));
    } catch (_) {}
  }

  function loadLastSessionConfig() {
    try {
      const raw = localStorage.getItem(LAST_CONFIG_KEY);
      if (!raw) return;
      applySessionConfig(JSON.parse(raw));
    } catch (_) {}
  }

  // ==================== 快捷启动配置预设 ====================
  function formatConfigSummary(cfg) {
    if (!cfg) return "";
    const clothingMap = { all: "全部着装", nude: "仅裸体", covered: "仅着装" };
    const genderMap = { all: "全部性别", female: "女性", male: "男性", nonbinary: "非二元" };
    const parts = [
      clothingMap[cfg.clothing] || "全部着装",
      genderMap[cfg.gender] || "全部性别"
    ];
    if (cfg.orientation === "portrait") parts.push("竖屏");
    else if (cfg.orientation === "landscape") parts.push("横屏");

    if (cfg.timingMode === "class") {
      const preset = getAllClassPresets().find((p) => p.id === cfg.classPresetId);
      parts.push(`课堂: ${preset ? preset.label : cfg.classPresetId}`);
    } else {
      let durSec = 30;
      if (cfg.stdDur === "custom") {
        durSec = (parseInt(cfg.stdCustomVal, 10) || 60) * (parseInt(cfg.stdCustomUnit, 10) || 1);
      } else {
        durSec = parseInt(cfg.stdDur, 10) || 30;
      }
      const countText = cfg.stdCountMode === "limited" ? `${cfg.stdCountVal}张` : "无限循环";
      parts.push(`${formatDurationShort(durSec)} · ${countText}`);
    }
    if (Array.isArray(cfg.includeTags) && cfg.includeTags.length) {
      parts.push(`含:${cfg.includeTags.join("/")}`);
    }
    if (Array.isArray(cfg.excludeTags) && cfg.excludeTags.length) {
      parts.push(`排:${cfg.excludeTags.join("/")}`);
    }
    return parts.join(" | ");
  }

  function loadSavedPresets() {
    try {
      const raw = localStorage.getItem(SAVED_PRESETS_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) state.savedPresets = parsed;
      }
    } catch (_) {}
  }

  function persistSavedPresets() {
    try {
      localStorage.setItem(SAVED_PRESETS_KEY, JSON.stringify(state.savedPresets));
    } catch (_) {}
  }

  function renderSavedPresets() {
    const bar = $("saved-presets-bar");
    if (!bar) return;
    bar.innerHTML = "";
    const hasLib = state.library.length > 0;
    for (const preset of state.savedPresets) {
      const chip = document.createElement("div");
      chip.className = "preset-chip";

      const launchBtn = document.createElement("button");
      launchBtn.type = "button";
      launchBtn.className = "preset-launch-btn";
      launchBtn.disabled = !hasLib;
      launchBtn.textContent = preset.name;
      launchBtn.title = `点击立即开始：${formatConfigSummary(preset.config)}`;
      launchBtn.addEventListener("click", () => {
        applySessionConfig(preset.config);
        renderPrecisionTagCloud();
        renderClassPresets();
        updateMatchCount();
        const matched = getFilteredImages().length;
        if (matched === 0) {
          alert(`配置「${preset.name}」当前没有匹配的图片（0 张），已为你切换筛选条件，请调整后再开始。`);
          return;
        }
        startSession();
      });

      const delBtn = document.createElement("button");
      delBtn.type = "button";
      delBtn.className = "preset-delete-btn";
      delBtn.textContent = "✕";
      delBtn.title = `删除快捷配置「${preset.name}」`;
      delBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        if (!confirm(`确定要删除快捷配置「${preset.name}」吗？`)) return;
        state.savedPresets = state.savedPresets.filter((p) => p.id !== preset.id);
        persistSavedPresets();
        renderSavedPresets();
      });

      chip.appendChild(launchBtn);
      chip.appendChild(delBtn);
      bar.appendChild(chip);
    }
  }

  function openSavePresetModal() {
    const input = $("save-preset-name");
    const err = $("save-preset-error");
    err.classList.add("hidden");
    err.textContent = "";
    input.value = "";
    $("save-preset-summary").textContent = `当前配置：${formatConfigSummary(collectCurrentConfig())}`;
    $("modal-save-preset").classList.remove("hidden");
    setTimeout(() => input.focus(), 30);
  }

  function confirmSavePreset() {
    const input = $("save-preset-name");
    const err = $("save-preset-error");
    const name = input.value.trim();
    if (!name) {
      err.textContent = "请输入按钮名称。";
      err.classList.remove("hidden");
      input.focus();
      return;
    }
    const existingIdx = state.savedPresets.findIndex((p) => p.name === name);
    const config = collectCurrentConfig();
    if (existingIdx >= 0) {
      if (!confirm(`已存在同名快捷配置「${name}」，是否用当前配置覆盖？`)) return;
      state.savedPresets[existingIdx].config = config;
      state.savedPresets[existingIdx].createdAt = Date.now();
    } else {
      state.savedPresets.push({
        id: "preset_" + Date.now() + "_" + Math.floor(Math.random() * 1000),
        name,
        config,
        createdAt: Date.now()
      });
    }
    persistSavedPresets();
    renderSavedPresets();
    $("modal-save-preset").classList.add("hidden");
  }

  async function acquireWakeLock(sid) {
    const p = state.player;
    if (!state.settings.wakeLock || !p.active || p.sessionId !== sid) return;

    if ("wakeLock" in navigator) {
      try {
        const sentinel = await navigator.wakeLock.request("screen");
        if (!p.active || p.sessionId !== sid) {
          sentinel.release().catch(() => {});
          return;
        }
        p.wakeLockSentinel = sentinel;
        sentinel.addEventListener("release", () => {
          if (p.wakeLockSentinel === sentinel) {
            p.wakeLockSentinel = null;
          }
        });
        return;
      } catch (_) {
        // Wake Lock API 失败或受限，降级到静音视频保活
      }
    }
    startSilentVideoWakeLock();
  }

  function startSilentVideoWakeLock() {
    const p = state.player;
    if (!p.active || !state.settings.wakeLock || p.wakeLockVideo) return;
    try {
      const canvas = document.createElement("canvas");
      canvas.width = 2;
      canvas.height = 2;
      const ctx = canvas.getContext("2d");
      if (!ctx || typeof canvas.captureStream !== "function") return;

      let toggle = false;
      const drawFrame = () => {
        toggle = !toggle;
        ctx.fillStyle = toggle ? "#000000" : "#010101";
        ctx.fillRect(0, 0, 2, 2);
      };
      drawFrame();

      const stream = canvas.captureStream(1);
      const video = document.createElement("video");
      video.muted = true;
      video.playsInline = true;
      video.autoplay = true;
      video.srcObject = stream;
      video.setAttribute("aria-hidden", "true");
      video.style.cssText =
        "position:fixed;width:2px;height:2px;opacity:0.01;pointer-events:none;bottom:0;right:0;z-index:-1;";
      document.body.appendChild(video);

      p.wakeLockVideo = video;
      p.wakeLockStream = stream;
      p.wakeLockDrawTimer = setInterval(drawFrame, 1000);
      video.play().catch(() => {});
    } catch (_) {}
  }

  function releaseWakeLock() {
    const p = state.player;
    if (p.wakeLockSentinel) {
      p.wakeLockSentinel.release().catch(() => {});
      p.wakeLockSentinel = null;
    }
    if (p.wakeLockDrawTimer) {
      clearInterval(p.wakeLockDrawTimer);
      p.wakeLockDrawTimer = null;
    }
    if (p.wakeLockStream) {
      p.wakeLockStream.getTracks().forEach((t) => {
        try { t.stop(); } catch (_) {}
      });
      p.wakeLockStream = null;
    }
    if (p.wakeLockVideo) {
      try {
        p.wakeLockVideo.pause();
        p.wakeLockVideo.srcObject = null;
        p.wakeLockVideo.remove();
      } catch (_) {}
      p.wakeLockVideo = null;
    }
  }

  function setCountdownButtonsDisabled(disabled) {
    $("btn-prev-img").disabled = disabled;
    $("btn-pause-resume").disabled = disabled;
    $("btn-next-img").disabled = disabled;
    $("btn-next-segment").disabled = disabled;
  }

  function runPrePracticeCountdown(seconds, sid) {
    const p = state.player;
    $("player-img").classList.add("hidden");
    $("player-img").removeAttribute("src");
    $("player-break-screen").classList.add("hidden");
    $("player-hud-top").classList.add("hidden");
    $("player-countdown-screen").classList.remove("hidden");
    setCountdownButtonsDisabled(true);

    // 倒计时期间提前预加载第一张参考图，倒数结束即刻无缝显示
    if (p.segments[0] && p.segments[0].type === "pose" && p.pool[0]) {
      ensureItemUrl(p.pool[0]).catch(() => {});
    }

    return new Promise((resolve) => {
      let remainingMs = seconds * 1000;
      let endAt = Date.now() + remainingMs;
      let lastShownSec = null;
      let timerId = null;

      const cleanup = (result) => {
        if (timerId) {
          clearInterval(timerId);
          timerId = null;
        }
        p.countdownCtrl = null;
        $("player-countdown-screen").classList.add("hidden");
        $("player-hud-top").classList.remove("hidden");
        setCountdownButtonsDisabled(false);
        resolve(result);
      };

      const renderTick = (sec) => {
        if (sec === lastShownSec) return;
        lastShownSec = sec;
        const numEl = $("countdown-number");
        numEl.textContent = String(sec);
        numEl.classList.remove("pop");
        void numEl.offsetWidth;
        numEl.classList.add("pop");
        if (state.settings.soundWarning) {
          window.AppAudio.playWarningTick();
        }
      };

      p.countdownCtrl = {
        skip() {
          cleanup(true);
        },
        cancel() {
          cleanup(false);
        },
        setPaused(paused) {
          if (paused) {
            remainingMs = Math.max(0, endAt - Date.now());
          } else {
            endAt = Date.now() + remainingMs;
          }
        }
      };

      renderTick(seconds);

      timerId = setInterval(() => {
        if (!p.active || p.sessionId !== sid) {
          cleanup(false);
          return;
        }
        if (p.paused) return;

        const leftMs = endAt - Date.now();
        if (leftMs <= 0) {
          cleanup(true);
          return;
        }
        const secLeft = Math.ceil(leftMs / 1000);
        renderTick(secLeft);
      }, 100);
    });
  }

  async function startSession() {
    const matched = getFilteredImages();
    if (!matched.length) return;
    saveLastSessionConfig();

    window.AppAudio.unlock();
    const p = state.player;
    stopPlayerTicker();
    window.AppAudio.stopAll();
    releaseWakeLock();
    const sid = ++p.sessionId;
    p.active = true;
    p.paused = false;
    p.isTransitioning = false;
    p.isCountingDown = true;
    p.toolbarHidden = false;
    p.segments = buildSessionSegments();
    p.segIdx = 0;
    p.poseInSegIdx = 0;
    p.pool = state.timing.shuffle ? shuffleArray(matched) : matched.slice();
    p.poolCursor = 0;
    p.history = [];
    p.historyCursor = -1;

    $("player-toolbar").classList.remove("toolbar-hidden");
    $("btn-show-toolbar").classList.add("hidden");
    $("btn-next-segment").classList.toggle("hidden", state.timing.mode !== "class");
    $("player-overlay").classList.remove("hidden");

    await acquireWakeLock(sid);
    if (!p.active || p.sessionId !== sid) return;

    const completed = await runPrePracticeCountdown(3, sid);
    if (!completed || !p.active || p.sessionId !== sid) return;

    p.isCountingDown = false;
    await enterCurrentSegmentPose(true);
    if (!p.active || p.sessionId !== sid) return;
    startPlayerTicker();
  }

  function resetPoseTimer(durationSec) {
    const p = state.player;
    p.remainingSec = durationSec;
    p.remainingMs = durationSec * 1000;
    p.poseEndAt = Date.now() + p.remainingMs;
    p.lastWarnedSec = null;
  }

  function nextPoolImage() {
    const p = state.player;
    if (p.poolCursor >= p.pool.length) {
      p.pool = state.timing.shuffle ? shuffleArray(p.pool) : p.pool;
      p.poolCursor = 0;
    }
    const item = p.pool[p.poolCursor++];
    p.history.push(item);
    p.historyCursor = p.history.length - 1;
    return item;
  }

  async function enterCurrentSegmentPose(isInitial = false) {
    const p = state.player;
    const sid = p.sessionId;
    const seg = p.segments[p.segIdx];
    if (!seg) {
      finishSession();
      return;
    }

    resetPoseTimer(seg.duration);

    if (seg.type === "break") {
      $("player-img").classList.add("hidden");
      $("player-break-screen").classList.remove("hidden");
      setPlayerCredit("Class Break");
      if (!isInitial && state.settings.soundSwitchMode !== "off") {
        window.AppAudio.playBreakChime();
      }
    } else {
      $("player-break-screen").classList.add("hidden");
      $("player-img").classList.remove("hidden");
      const item = nextPoolImage();
      const url = await ensureItemUrl(item);
      if (!p.active || p.sessionId !== sid) return;
      $("player-img").src = url;
      setPlayerCredit(item.credit ? `Photo by ${item.credit}` : "");
      resetPoseTimer(seg.duration);

      if (!isInitial) {
        const mode = state.settings.soundSwitchMode;
        if (mode === "all" || (mode === "long" && seg.duration >= 180)) {
          window.AppAudio.playSwitchChime();
        }
      }
    }
    renderPlayerHUD();
  }

  function setPlayerCredit(text) {
    const el = $("player-credit");
    if (text) {
      el.textContent = text;
      el.classList.remove("hidden");
    } else {
      el.textContent = "";
      el.classList.add("hidden");
    }
  }

  function renderPlayerHUD() {
    const p = state.player;
    const seg = p.segments[p.segIdx];
    if (!seg) return;

    const clockText = formatClock(p.remainingSec);
    $("player-clock").textContent = clockText;
    $("break-clock").textContent = clockText;
    $("player-clock").classList.toggle("low", seg.type === "pose" && p.remainingSec <= 5 && p.remainingSec > 0);

    if (seg.type === "break") {
      $("player-segment-info").textContent = "Break time";
    } else if (seg.count === Infinity) {
      $("player-segment-info").textContent = `Unlimited · Pose #${p.historyCursor + 1}`;
    } else {
      const remainingInSeg = seg.count - p.poseInSegIdx;
      $("player-segment-info").textContent = `${remainingInSeg} more of this length`;
    }
    $("btn-pause-resume").textContent = p.paused ? "▶ 继续 (Space)" : "⏸ 暂停 (Space)";
  }

  function startPlayerTicker() {
    stopPlayerTicker();
    state.player.timerId = setInterval(() => {
      const p = state.player;
      if (!p.active || p.paused || p.isTransitioning) return;

      const secLeft = Math.max(0, Math.ceil((p.poseEndAt - Date.now()) / 1000));
      if (secLeft === p.remainingSec) return;

      p.remainingSec = secLeft;
      const seg = p.segments[p.segIdx];
      if (
        seg &&
        seg.type === "pose" &&
        state.settings.soundWarning &&
        secLeft > 0 &&
        secLeft <= 5 &&
        p.lastWarnedSec !== secLeft
      ) {
        p.lastWarnedSec = secLeft;
        window.AppAudio.playWarningTick();
      }

      if (secLeft <= 0) {
        advanceToNextPose();
      } else {
        renderPlayerHUD();
      }
    }, 200);
  }

  function stopPlayerTicker() {
    if (state.player.timerId) {
      clearInterval(state.player.timerId);
      state.player.timerId = null;
    }
  }

  async function advanceToNextPose() {
    const p = state.player;
    if (!p.active || p.isTransitioning) return;
    p.isTransitioning = true;
    const sid = p.sessionId;
    try {
      const seg = p.segments[p.segIdx];
      if (!seg) return finishSession();

      // 若之前在回看历史图片，先往前走历史
      if (p.historyCursor < p.history.length - 1 && seg.type === "pose") {
        p.historyCursor += 1;
        const item = p.history[p.historyCursor];
        const url = await ensureItemUrl(item);
        if (!p.active || p.sessionId !== sid) return;
        $("player-img").src = url;
        setPlayerCredit(item.credit ? `Photo by ${item.credit}` : "");
        resetPoseTimer(seg.duration);
        renderPlayerHUD();
        return;
      }

      p.poseInSegIdx += 1;
      if (p.poseInSegIdx >= seg.count) {
        p.segIdx += 1;
        p.poseInSegIdx = 0;
      }
      await enterCurrentSegmentPose(false);
    } finally {
      if (p.sessionId === sid) {
        p.isTransitioning = false;
      }
    }
  }

  async function goPrevImage() {
    const p = state.player;
    if (!p.active || p.isTransitioning) return;
    const seg = p.segments[p.segIdx];
    if (!seg || seg.type === "break") return;
    if (p.historyCursor > 0) {
      p.isTransitioning = true;
      const sid = p.sessionId;
      try {
        p.historyCursor -= 1;
        const item = p.history[p.historyCursor];
        const url = await ensureItemUrl(item);
        if (!p.active || p.sessionId !== sid) return;
        $("player-img").src = url;
        setPlayerCredit(item.credit ? `Photo by ${item.credit}` : "");
        resetPoseTimer(seg.duration);
        renderPlayerHUD();
      } finally {
        if (p.sessionId === sid) {
          p.isTransitioning = false;
        }
      }
    }
  }

  async function goNextSegment() {
    const p = state.player;
    if (!p.active || p.isTransitioning) return;
    p.isTransitioning = true;
    const sid = p.sessionId;
    try {
      if (p.segIdx < p.segments.length - 1) {
        p.segIdx += 1;
        p.poseInSegIdx = 0;
        await enterCurrentSegmentPose(false);
      } else {
        finishSession();
      }
    } finally {
      if (p.sessionId === sid) {
        p.isTransitioning = false;
      }
    }
  }

  function setPlayerPaused(paused) {
    const p = state.player;
    if (p.paused === paused) return;
    p.paused = paused;
    if (p.isCountingDown && p.countdownCtrl) {
      p.countdownCtrl.setPaused(paused);
      return;
    }
    if (paused) {
      p.remainingMs = Math.max(0, p.poseEndAt - Date.now());
      p.remainingSec = Math.max(0, Math.ceil(p.remainingMs / 1000));
    } else {
      const ms = typeof p.remainingMs === "number" ? p.remainingMs : p.remainingSec * 1000;
      p.poseEndAt = Date.now() + ms;
    }
    renderPlayerHUD();
  }

  function togglePause() {
    setPlayerPaused(!state.player.paused);
  }

  function toggleToolbar(forceHide) {
    const p = state.player;
    p.toolbarHidden = typeof forceHide === "boolean" ? forceHide : !p.toolbarHidden;
    $("player-toolbar").classList.toggle("toolbar-hidden", p.toolbarHidden);
    $("btn-show-toolbar").classList.toggle("hidden", !p.toolbarHidden);
  }

  function requestStopSession() {
    setPlayerPaused(true);
    $("modal-stop-confirm").classList.remove("hidden");
  }

  function finishSession() {
    const p = state.player;
    p.active = false;
    p.isTransitioning = false;
    p.isCountingDown = false;
    p.sessionId += 1;
    if (p.countdownCtrl) {
      p.countdownCtrl.cancel();
    }
    stopPlayerTicker();
    window.AppAudio.stopAll();
    releaseWakeLock();
    $("player-countdown-screen").classList.add("hidden");
    $("player-hud-top").classList.remove("hidden");
    setCountdownButtonsDisabled(false);
    $("modal-stop-confirm").classList.add("hidden");
    $("player-overlay").classList.add("hidden");
    showSessionSummary();
  }

  async function showSessionSummary() {
    const studied = state.player.history;
    $("summary-text").textContent = `本次共练习了 ${studied.length} 张参考图：`;
    const grid = $("summary-review-grid");
    grid.innerHTML = "";
    for (const item of studied) {
      const img = document.createElement("img");
      img.src = await ensureItemUrl(item);
      img.title = item.name;
      grid.appendChild(img);
    }
    $("modal-summary").classList.remove("hidden");
  }

  // ==================== 图库与分类打标后台 ====================
  function populateFolderFilter() {
    const sel = $("lib-filter-folder");
    const folders = [...new Set(state.library.map((i) => i.folder))].sort();
    sel.innerHTML = '<option value="all">全部子目录</option>';
    for (const f of folders) {
      const opt = document.createElement("option");
      opt.value = f;
      opt.textContent = f;
      sel.appendChild(opt);
    }
  }

  function getLibraryVisibleItems() {
    const status = $("lib-filter-status").value;
    const folder = $("lib-filter-folder").value;
    const rawQ = $("lib-search").value.trim().toLowerCase();
    const terms = rawQ ? rawQ.split(/\s+/).filter(Boolean) : [];

    return state.library.filter((item) => {
      if (status === "untagged" && item.tagged) return false;
      if (status === "recent" && !state.lastImportedPaths.has(item.path)) return false;
      if (folder !== "all" && item.folder !== folder) return false;
      if (terms.length > 0) {
        const hay = `${item.path} ${item.credit} ${item.clothing} ${item.gender} ${item.age} ${item.orientation} ${item.taxonomies.join(" ")}`.toLowerCase();
        for (const term of terms) {
          if (term.startsWith("-")) {
            const neg = term.slice(1);
            if (neg && hay.includes(neg)) return false;
          } else {
            if (!hay.includes(term)) return false;
          }
        }
      }
      return true;
    });
  }

  function renderLibraryGrid() {
    const grid = $("library-grid");
    const visible = getLibraryVisibleItems();
    $("lib-count-info").textContent = `当前显示 ${visible.length} / 共 ${state.library.length} 张`;
    grid.innerHTML = "";

    const renderList = visible.slice(0, 200); // 防止一次挂载过多 DOM，优先渲染前 200 张
    for (const item of renderList) {
      const card = document.createElement("div");
      card.className = "thumb-card" + (state.selectedPaths.has(item.path) ? " selected" : "");

      const imgWrap = document.createElement("div");
      imgWrap.className = "thumb-img-wrap";
      const img = document.createElement("img");
      img.loading = "lazy";
      img.alt = item.name;
      ensureItemUrl(item).then((u) => {
        img.src = u;
      });
      imgWrap.appendChild(img);

      const cb = document.createElement("input");
      cb.type = "checkbox";
      cb.className = "thumb-check";
      cb.checked = state.selectedPaths.has(item.path);
      cb.addEventListener("click", (e) => {
        e.stopPropagation();
        if (cb.checked) state.selectedPaths.add(item.path);
        else state.selectedPaths.delete(item.path);
        card.classList.toggle("selected", cb.checked);
        updateBatchSelectionUI();
      });

      const dot = document.createElement("span");
      dot.className = "thumb-status-dot" + (item.tagged ? " tagged" : "");
      dot.textContent = item.tagged ? "已标" : "未标";

      const meta = document.createElement("div");
      meta.className = "thumb-meta";
      const nameDiv = document.createElement("div");
      nameDiv.className = "thumb-name";
      nameDiv.textContent = item.name;
      nameDiv.title = item.path;

      const badges = document.createElement("div");
      badges.className = "thumb-badges";
      for (const b of [item.clothing, item.gender, item.age, ...item.taxonomies.slice(0, 2)]) {
        const span = document.createElement("span");
        span.className = "mini-badge";
        span.textContent = b;
        badges.appendChild(span);
      }

      meta.appendChild(nameDiv);
      meta.appendChild(badges);
      card.appendChild(imgWrap);
      card.appendChild(cb);
      card.appendChild(dot);
      card.appendChild(meta);

      card.addEventListener("click", () => openSingleTagModal(item));
      grid.appendChild(card);
    }

    if (visible.length > 200) {
      const tip = document.createElement("div");
      tip.className = "setting-desc";
      tip.style.gridColumn = "1 / -1";
      tip.textContent = `提示：当前筛选结果共 ${visible.length} 张，为保证流畅仅展示前 200 张，请使用目录或搜索框缩小范围。`;
      grid.appendChild(tip);
    }
    updateBatchSelectionUI();
  }

  function renderBatchTagsCloud() {
    const box = $("batch-tags-cloud");
    box.innerHTML = "";
    for (const tag of getAllTaxonomies()) {
      const chip = document.createElement("button");
      chip.type = "button";
      chip.className = "tag-chip" + (state.batchAddTags.has(tag) ? " include" : "");
      chip.textContent = TAXONOMY_LABELS_ZH[tag] ? `${tag} · ${TAXONOMY_LABELS_ZH[tag]}` : tag;
      chip.addEventListener("click", () => {
        if (state.batchAddTags.has(tag)) state.batchAddTags.delete(tag);
        else state.batchAddTags.add(tag);
        renderBatchTagsCloud();
      });
      box.appendChild(chip);
    }
  }

  function updateBatchSelectionUI() {
    const cnt = state.selectedPaths.size;
    $("batch-selected-count").textContent = `已选中 ${cnt} 张图片`;
    $("btn-apply-batch").disabled = cnt === 0;
  }

  async function persistTags(items) {
    const records = items.map((item) => {
      const rec = {
        path: item.path,
        clothing: item.clothing,
        gender: item.gender,
        age: item.age,
        orientation: item.orientation,
        taxonomies: item.taxonomies,
        credit: item.credit,
        tagged: item.tagged,
        updatedAt: Date.now()
      };
      state.tagsMap[item.path] = rec;
      return rec;
    });
    await window.AppDB.putTagsBulk(records);
    if (state.rootDirHandle) {
      await syncManifestJson(true);
      $("sync-status-msg").textContent = "已保存并自动同步至 sketch-pra-tags.json 与 manifest.json";
    } else {
      $("sync-status-msg").textContent = "已保存至浏览器本地数据库 (IndexedDB)";
    }
    renderPrecisionTagCloud();
    renderBatchTagsCloud();
    updateLibraryHeaderStatus();
    updateMatchCount();
  }

  async function applyBatchTags() {
    const clothing = $("batch-clothing").value;
    const gender = $("batch-gender").value;
    const age = $("batch-age").value;
    const credit = $("batch-credit").value.trim();

    const targets = state.library.filter((i) => state.selectedPaths.has(i.path));
    for (const item of targets) {
      if (clothing) item.clothing = clothing;
      if (gender) item.gender = gender;
      if (age) item.age = age;
      if (credit) item.credit = credit;
      for (const t of state.batchAddTags) {
        if (!item.taxonomies.includes(t)) item.taxonomies.push(t);
      }
      item.tagged = true;
    }
    await persistTags(targets);
    renderLibraryGrid();
  }

  async function autoTagAllByPath() {
    if (!state.library.length) return;
    const targets = state.library.filter((i) => !i.tagged);
    const list = targets.length ? targets : state.library;
    for (const item of list) {
      const inf = inferTagsFromPath(item.path);
      item.clothing = inf.clothing;
      item.gender = inf.gender;
      item.age = inf.age;
      for (const t of inf.taxonomies) {
        if (!item.taxonomies.includes(t)) item.taxonomies.push(t);
      }
      item.tagged = true;
    }
    await persistTags(list);
    renderLibraryGrid();
  }

  // ==================== 网页端压缩导入 & 一键同步 manifest.json ====================
  async function compressImageToWebP(file, maxLongEdge = 1600, quality = 0.82) {
    let bitmap = null;
    try {
      bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
    } catch (_) {
      bitmap = await new Promise((resolve, reject) => {
        const img = new Image();
        const u = URL.createObjectURL(file);
        img.onload = () => { URL.revokeObjectURL(u); resolve(img); };
        img.onerror = (e) => { URL.revokeObjectURL(u); reject(e); };
        img.src = u;
      });
    }

    const w = bitmap.width;
    const h = bitmap.height;
    const longEdge = Math.max(w, h);
    const scale = longEdge > maxLongEdge ? maxLongEdge / longEdge : 1;
    const outW = Math.max(1, Math.round(w * scale));
    const outH = Math.max(1, Math.round(h * scale));

    const canvas = document.createElement("canvas");
    canvas.width = outW;
    canvas.height = outH;
    const ctx = canvas.getContext("2d");
    ctx.drawImage(bitmap, 0, 0, outW, outH);
    if (bitmap.close) bitmap.close();

    const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/webp", quality));
    return {
      blob,
      orientation: outH >= outW ? "portrait" : "landscape"
    };
  }

  async function importAndCompressFiles(fileList, isDir) {
    const files = Array.from(fileList || []).filter((f) => IMAGE_EXT_RE.test(f.name));
    if (!files.length) return;

    if (!state.rootDirHandle) {
      alert("请先选择你的 sketch-pra 仓库根目录，以便将压缩后的图片写入 images/ 文件夹。");
      await pickDirectoryFSA();
      if (!state.rootDirHandle) return;
    }

    const customSub = $("compress-target-folder").value.trim().replace(/^\/+|\/+$/g, "");
    const progressEl = $("compress-progress");
    const targetBase = state.imagesDirHandle && state.imagesDirHandle !== state.rootDirHandle
      ? state.imagesDirHandle
      : await state.rootDirHandle.getDirectoryHandle("images", { create: true });
    state.imagesDirHandle = targetBase;

    const existingPaths = new Set(state.library.map((i) => i.path));
    let done = 0;
    let skipped = 0;
    const newRecords = [];
    for (const file of files) {
      done += 1;
      let relFolder = customSub;
      if (!relFolder && isDir && file.webkitRelativePath) {
        const parts = file.webkitRelativePath.split("/");
        if (parts.length > 2) relFolder = parts.slice(1, -1).join("/");
        else if (parts.length === 2) relFolder = parts[0];
      }
      const baseName = file.name.replace(/\.[^.]+$/, "") + ".webp";
      const relInImages = relFolder ? `${relFolder}/${baseName}` : baseName;

      // 增量去重：已存在于 images/ 中的图片直接跳过，不重复压缩，也不覆盖已有打标
      if (existingPaths.has(relInImages)) {
        skipped += 1;
        progressEl.textContent = `处理中 (${done}/${files.length}): 跳过已存在 ${relInImages}`;
        continue;
      }

      progressEl.textContent = `正在压缩并写入 (${done}/${files.length}): ${file.name} ...`;
      try {
        const { blob, orientation } = await compressImageToWebP(file);
        await window.AppDB.writeBlobToSubpath(targetBase, relInImages, blob);

        const inf = inferTagsFromPath(relInImages);
        newRecords.push({
          path: relInImages,
          clothing: inf.clothing,
          gender: inf.gender,
          age: inf.age,
          orientation,
          taxonomies: inf.taxonomies,
          credit: "",
          tagged: inf.taxonomies.length > 0,
          updatedAt: Date.now()
        });
      } catch (err) {
        console.error("压缩失败:", file.name, err);
      }
    }

    if (newRecords.length) {
      const importedList = newRecords.map((r) => r.path);
      state.lastImportedPaths = new Set(importedList);
      try {
        localStorage.setItem(LAST_IMPORT_KEY, JSON.stringify(importedList));
      } catch (_) {}
      for (const r of newRecords) state.tagsMap[r.path] = r;
      await window.AppDB.putTagsBulk(newRecords);
      await loadFromDirHandle(state.rootDirHandle);
      await syncManifestJson(true);
    }
    progressEl.textContent = `完成！新增压缩 ${newRecords.length} 张图片，跳过已存在 ${skipped} 张（已保留原有打标）。`;
  }

  async function syncManifestJson(silent = false) {
    const imagesPayload = state.library.map((item) => ({
      path: item.path,
      name: item.name,
      folder: item.folder,
      src: `images/${item.path}`,
      orientation: item.orientation || "unknown",
      clothing: item.clothing,
      gender: item.gender,
      age: item.age,
      taxonomies: item.taxonomies || [],
      credit: item.credit || "",
      tagged: Boolean(item.tagged)
    }));

    const payload = {
      version: 1,
      title: "SketchPra 在线图库",
      generatedAt: Date.now(),
      count: imagesPayload.length,
      images: imagesPayload
    };

    if (state.rootDirHandle) {
      const ok = await window.AppDB.writeJsonFileToDir(state.rootDirHandle, "manifest.json", payload);
      const tagDir = state.imagesDirHandle || state.rootDirHandle;
      await window.AppDB.writeTagsJsonToDir(tagDir, state.tagsMap);
      if (ok) {
        $("sync-status-msg").textContent = `已同步写入 manifest.json（共 ${imagesPayload.length} 张）`;
        if (!silent) alert(`已成功生成并写入 manifest.json（共 ${imagesPayload.length} 张图片），现在可直接 git push 上线！`);
        return;
      }
    }

    // 只读模式回退：直接下载 manifest.json
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "manifest.json";
    a.click();
    if (!silent) alert("当前未连接可写仓库目录，已为你下载 manifest.json，请放到仓库根目录。");
  }

  // 单张打标弹窗
  async function openSingleTagModal(item) {
    state.singleTagTarget = item;
    $("single-tag-title").textContent = `打标: ${item.name}`;
    $("single-tag-path").textContent = item.path;
    $("single-tag-preview").src = await ensureItemUrl(item);
    $("single-credit").value = item.credit || "";

    syncButtonGroup("#single-clothing", item.clothing);
    syncButtonGroup("#single-gender", item.gender);
    syncButtonGroup("#single-age", item.age);
    renderSingleTagsCloud(item);
    $("modal-single-tag").classList.remove("hidden");
  }

  function renderSingleTagsCloud(item) {
    const box = $("single-tags-cloud");
    box.innerHTML = "";
    for (const tag of getAllTaxonomies()) {
      const chip = document.createElement("button");
      chip.type = "button";
      chip.className = "tag-chip" + (item.taxonomies.includes(tag) ? " include" : "");
      chip.textContent = TAXONOMY_LABELS_ZH[tag] ? `${tag} · ${TAXONOMY_LABELS_ZH[tag]}` : tag;
      chip.addEventListener("click", () => {
        const idx = item.taxonomies.indexOf(tag);
        if (idx >= 0) item.taxonomies.splice(idx, 1);
        else item.taxonomies.push(tag);
        renderSingleTagsCloud(item);
      });
      box.appendChild(chip);
    }
  }

  async function saveSingleTag(goNext = false) {
    const item = state.singleTagTarget;
    if (!item) return;
    item.credit = $("single-credit").value.trim();
    item.tagged = true;
    await persistTags([item]);
    renderLibraryGrid();

    if (goNext) {
      const visible = getLibraryVisibleItems();
      const idx = visible.findIndex((i) => i.path === item.path);
      if (idx >= 0 && idx < visible.length - 1) {
        await openSingleTagModal(visible[idx + 1]);
        return;
      }
    }
    $("modal-single-tag").classList.add("hidden");
  }

  // ==================== 事件绑定 ====================
  function bindEvents() {
    // 导航
    document.querySelectorAll(".nav-tab").forEach((btn) => {
      btn.addEventListener("click", () => switchTab(btn.dataset.tab));
    });

    // 文件夹加载
    $("btn-pick-dir").addEventListener("click", pickDirectoryFSA);
    $("btn-reconnect-dir").addEventListener("click", reconnectLastDir);
    $("input-webkitdir").addEventListener("change", (e) => loadFromWebkitFiles(e.target.files));

    // 筛选组
    document.querySelectorAll("#filter-clothing .choice-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.filters.clothing = btn.dataset.val;
        syncButtonGroup("#filter-clothing", btn.dataset.val);
        updateMatchCount();
      });
    });

    document.querySelectorAll("#filter-gender .choice-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.filters.gender = btn.dataset.val;
        syncButtonGroup("#filter-gender", btn.dataset.val);
        updateMatchCount();
      });
    });

    document.querySelectorAll("#filter-orientation .choice-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.filters.orientation = btn.dataset.val;
        syncButtonGroup("#filter-orientation", btn.dataset.val);
        updateMatchCount();
      });
    });

    const ageCheckboxes = document.querySelectorAll('#filter-ages input[type="checkbox"]');
    $("btn-age-all").addEventListener("click", () => {
      ageCheckboxes.forEach((cb) => {
        cb.checked = true;
        state.filters.ages.add(cb.value);
      });
      $("btn-age-all").classList.add("active");
      updateMatchCount();
    });
    ageCheckboxes.forEach((cb) => {
      cb.addEventListener("change", () => {
        if (cb.checked) state.filters.ages.add(cb.value);
        else state.filters.ages.delete(cb.value);
        $("btn-age-all").classList.toggle("active", state.filters.ages.size === 4);
        updateMatchCount();
      });
    });

    // 精细分类展开/包含模式/清空
    $("btn-toggle-precision").addEventListener("click", () => {
      const hidden = $("precision-panel").classList.toggle("hidden");
      $("precision-arrow").textContent = hidden ? "展开 ▼" : "收起 ▲";
    });
    document.querySelectorAll("#filter-include-mode .choice-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.filters.includeMode = btn.dataset.val === "or" ? "or" : "and";
        syncButtonGroup("#filter-include-mode", state.filters.includeMode);
        updateMatchCount();
      });
    });
    $("btn-clear-precision").addEventListener("click", () => {
      state.filters.includeTags.clear();
      state.filters.excludeTags.clear();
      renderPrecisionTagCloud();
      updateMatchCount();
    });

    // 计时模式切换
    document.querySelectorAll("#timing-mode-switch .choice-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.timing.mode = btn.dataset.mode;
        document.querySelectorAll("#timing-mode-switch .choice-btn").forEach((b) =>
          b.classList.toggle("active", b.dataset.mode === state.timing.mode)
        );
        $("panel-standard-timing").classList.toggle("hidden", state.timing.mode !== "standard");
        $("panel-class-timing").classList.toggle("hidden", state.timing.mode !== "class");
      });
    });
    $("opt-shuffle").addEventListener("change", (e) => {
      state.timing.shuffle = e.target.checked;
    });

    // 自定义课程弹窗
    $("btn-open-custom-class").addEventListener("click", openCustomClassModal);
    $("btn-close-custom-class").addEventListener("click", () => $("modal-custom-class").classList.add("hidden"));
    $("btn-cancel-custom-class").addEventListener("click", () => $("modal-custom-class").classList.add("hidden"));
    $("btn-add-pose-seg").addEventListener("click", () => {
      draftCustomSegs.push({ type: "pose", count: 3, duration: 60 });
      renderDraftCustomSegs();
    });
    $("btn-add-break-seg").addEventListener("click", () => {
      draftCustomSegs.push({ type: "break", count: 1, duration: 300 });
      renderDraftCustomSegs();
    });
    $("btn-save-custom-class").addEventListener("click", () => {
      const name = $("custom-class-name").value.trim() || "自定义课程";
      const id = "custom_" + Date.now();
      state.customClasses.push({ id, label: `${name} (自定义)`, segments: draftCustomSegs });
      localStorage.setItem(CUSTOM_CLASSES_KEY, JSON.stringify(state.customClasses));
      state.timing.classPresetId = id;
      renderClassPresets();
      $("modal-custom-class").classList.add("hidden");
    });

    // 启动练习 & 快捷配置 & 播放器控制
    $("btn-start-session").addEventListener("click", startSession);
    $("btn-quick-start").addEventListener("click", startSession);
    $("btn-save-preset").addEventListener("click", openSavePresetModal);
    $("btn-close-save-preset").addEventListener("click", () => $("modal-save-preset").classList.add("hidden"));
    $("btn-cancel-save-preset").addEventListener("click", () => $("modal-save-preset").classList.add("hidden"));
    $("btn-confirm-save-preset").addEventListener("click", confirmSavePreset);
    $("save-preset-name").addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        confirmSavePreset();
      } else if (e.key === "Escape") {
        $("modal-save-preset").classList.add("hidden");
      }
    });
    $("btn-prev-img").addEventListener("click", goPrevImage);
    $("btn-next-img").addEventListener("click", advanceToNextPose);
    $("btn-pause-resume").addEventListener("click", togglePause);
    $("btn-next-segment").addEventListener("click", goNextSegment);
    $("btn-skip-break").addEventListener("click", goNextSegment);
    $("btn-skip-countdown").addEventListener("click", () => {
      if (state.player.countdownCtrl) state.player.countdownCtrl.skip();
    });
    $("btn-hide-toolbar").addEventListener("click", () => toggleToolbar(true));
    $("btn-show-toolbar").addEventListener("click", () => toggleToolbar(false));
    $("btn-stop-session").addEventListener("click", requestStopSession);
    $("btn-stop-cancel").addEventListener("click", () => {
      $("modal-stop-confirm").classList.add("hidden");
      setPlayerPaused(false);
    });
    $("btn-stop-yes").addEventListener("click", finishSession);
    $("btn-close-summary").addEventListener("click", () => $("modal-summary").classList.add("hidden"));
    $("btn-summary-done").addEventListener("click", () => $("modal-summary").classList.add("hidden"));

    // 页面重新可见时自动恢复 Wake Lock，防止切屏返回后系统重新息屏
    document.addEventListener("visibilitychange", () => {
      if (
        document.visibilityState === "visible" &&
        state.player.active &&
        state.settings.wakeLock &&
        !state.player.wakeLockSentinel
      ) {
        acquireWakeLock(state.player.sessionId);
      }
    });

    // 键盘快捷键
    document.addEventListener("keydown", (e) => {
      if (!state.player.active) return;
      if (!$("modal-stop-confirm").classList.contains("hidden")) return;
      if (state.player.isCountingDown) {
        if (e.key === "h" || e.key === "H") {
          toggleToolbar();
        } else if (e.code === "Escape") {
          requestStopSession();
        }
        return;
      }
      if (e.code === "Space") {
        e.preventDefault();
        togglePause();
      } else if (e.code === "ArrowRight") {
        e.preventDefault();
        advanceToNextPose();
      } else if (e.code === "ArrowLeft") {
        e.preventDefault();
        goPrevImage();
      } else if (e.key === "h" || e.key === "H") {
        toggleToolbar();
      } else if (e.code === "Escape") {
        requestStopSession();
      }
    });

    // 图库与打标后台
    $("lib-filter-status").addEventListener("change", renderLibraryGrid);
    $("lib-filter-folder").addEventListener("change", renderLibraryGrid);
    $("lib-search").addEventListener("input", renderLibraryGrid);
    $("btn-select-all-visible").addEventListener("click", () => {
      for (const item of getLibraryVisibleItems()) state.selectedPaths.add(item.path);
      renderLibraryGrid();
    });
    $("btn-deselect-all").addEventListener("click", () => {
      state.selectedPaths.clear();
      renderLibraryGrid();
    });
    $("btn-apply-batch").addEventListener("click", applyBatchTags);
    $("btn-auto-tag-path").addEventListener("click", autoTagAllByPath);
    $("btn-sync-manifest").addEventListener("click", () => syncManifestJson(false));

    // 压缩导入弹窗
    $("btn-open-compress").addEventListener("click", () => {
      $("compress-progress").textContent = "";
      $("modal-compress").classList.remove("hidden");
    });
    $("btn-close-compress").addEventListener("click", () => $("modal-compress").classList.add("hidden"));
    $("btn-done-compress").addEventListener("click", () => $("modal-compress").classList.add("hidden"));
    $("input-compress-files").addEventListener("change", (e) => {
      importAndCompressFiles(e.target.files, false);
      e.target.value = "";
    });
    $("input-compress-dir").addEventListener("change", (e) => {
      importAndCompressFiles(e.target.files, true);
      e.target.value = "";
    });

    // 自定义精细标签（批量面板 + 单张弹窗）
    const handleAddBatchTag = () => {
      const added = addCustomTag($("batch-custom-tag-input").value);
      if (!added) return;
      $("batch-custom-tag-input").value = "";
      state.batchAddTags.add(added);
      renderBatchTagsCloud();
      renderPrecisionTagCloud();
    };
    $("btn-add-batch-custom-tag").addEventListener("click", handleAddBatchTag);
    $("batch-custom-tag-input").addEventListener("keydown", (e) => {
      if (e.key === "Enter") { e.preventDefault(); handleAddBatchTag(); }
    });

    const handleAddSingleTag = () => {
      const added = addCustomTag($("single-custom-tag-input").value);
      if (!added || !state.singleTagTarget) return;
      $("single-custom-tag-input").value = "";
      if (!state.singleTagTarget.taxonomies.includes(added)) {
        state.singleTagTarget.taxonomies.push(added);
      }
      renderSingleTagsCloud(state.singleTagTarget);
      renderBatchTagsCloud();
      renderPrecisionTagCloud();
    };
    $("btn-add-single-custom-tag").addEventListener("click", handleAddSingleTag);
    $("single-custom-tag-input").addEventListener("keydown", (e) => {
      if (e.key === "Enter") { e.preventDefault(); handleAddSingleTag(); }
    });

    $("btn-export-tags").addEventListener("click", () => {
      const blob = new Blob([JSON.stringify({ version: 1, tags: state.tagsMap }, null, 2)], { type: "application/json" });
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = "sketch-pra-tags.json";
      a.click();
    });
    $("input-import-tags").addEventListener("change", async (e) => {
      const file = e.target.files[0];
      if (!file) return;
      try {
        const parsed = JSON.parse(await file.text());
        const imported = parsed.tags || parsed;
        Object.assign(state.tagsMap, imported);
        await window.AppDB.putTagsBulk(Object.values(imported));
        for (const item of state.library) {
          const s = state.tagsMap[item.path];
          if (s) {
            item.clothing = s.clothing || item.clothing;
            item.gender = s.gender || item.gender;
            item.age = s.age || item.age;
            item.taxonomies = s.taxonomies || item.taxonomies;
            item.credit = s.credit || item.credit;
            item.tagged = Boolean(s.tagged);
          }
        }
        renderLibraryGrid();
        updateMatchCount();
        alert("标签导入成功！");
      } catch (err) {
        alert("JSON 解析失败: " + err.message);
      }
    });

    // 单张打标弹窗事件
    $("btn-close-single-tag").addEventListener("click", () => $("modal-single-tag").classList.add("hidden"));
    document.querySelectorAll("#single-clothing .choice-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        if (!state.singleTagTarget) return;
        state.singleTagTarget.clothing = btn.dataset.val;
        syncButtonGroup("#single-clothing", btn.dataset.val);
      });
    });
    document.querySelectorAll("#single-gender .choice-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        if (!state.singleTagTarget) return;
        state.singleTagTarget.gender = btn.dataset.val;
        syncButtonGroup("#single-gender", btn.dataset.val);
      });
    });
    document.querySelectorAll("#single-age .choice-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        if (!state.singleTagTarget) return;
        state.singleTagTarget.age = btn.dataset.val;
        syncButtonGroup("#single-age", btn.dataset.val);
      });
    });
    $("btn-single-save").addEventListener("click", () => saveSingleTag(false));
    $("btn-single-save-next").addEventListener("click", () => saveSingleTag(true));

    // 全局设置事件
    $("set-dark-mode").addEventListener("change", (e) => {
      state.settings.darkMode = e.target.checked;
      saveSettings();
    });
    $("set-timer-size").addEventListener("change", (e) => {
      state.settings.timerSize = e.target.value;
      saveSettings();
    });
    $("set-wake-lock").addEventListener("change", (e) => {
      state.settings.wakeLock = e.target.checked;
      saveSettings();
    });
    $("set-sound-warning").addEventListener("change", (e) => {
      state.settings.soundWarning = e.target.checked;
      saveSettings();
    });
    $("set-sound-switch-mode").addEventListener("change", (e) => {
      state.settings.soundSwitchMode = e.target.value;
      saveSettings();
    });
    $("set-avoid-nudity").addEventListener("change", (e) => {
      state.settings.avoidNudity = e.target.checked;
      saveSettings();
    });
  }

  // ==================== 仓库清单自动加载 (GitHub Pages) ====================
  async function initRemoteManifest() {
    if (window.location.protocol === "file:") return;
    try {
      const resp = await fetch("./manifest.json", { cache: "no-cache" });
      if (!resp.ok) return;
      const data = await resp.json();
      if (!data || !Array.isArray(data.images) || data.images.length === 0) return;

      state.rootFolderName = data.title || "在线仓库图库";
      const dbTags = await window.AppDB.getAllTags();
      const merged = { ...dbTags };
      const rawFiles = data.images.map((img) => {
        if (!merged[img.path]) {
          merged[img.path] = {
            path: img.path,
            clothing: img.clothing,
            gender: img.gender,
            age: img.age,
            orientation: img.orientation,
            taxonomies: img.taxonomies || [],
            credit: img.credit || "",
            tagged: Boolean(img.tagged)
          };
        }
        return {
          path: img.path,
          name: img.name || img.path.split("/").pop(),
          folder: img.folder || "(根目录)",
          url: img.src,
          orientation: img.orientation || "unknown",
          clothing: img.clothing,
          gender: img.gender,
          age: img.age,
          taxonomies: img.taxonomies || [],
          credit: img.credit || "",
          tagged: Boolean(img.tagged)
        };
      });
      state.tagsMap = merged;
      hydrateLibrary(rawFiles);
    } catch (_) {
      // 无 manifest.json 时保持本地文件夹模式
    }
  }

  // ==================== 初始化 ====================
  loadSettings();
  loadSavedPresets();
  loadLastSessionConfig();
  renderPrecisionTagCloud();
  renderClassPresets();
  renderSavedPresets();
  renderBatchTagsCloud();
  bindEvents();
  initDirectoryReconnect();
  initRemoteManifest();
  updateMatchCount();
})();
