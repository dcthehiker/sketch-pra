// IndexedDB + 本地文件夹标签同步 (sketch-pra-tags.json)
window.AppDB = (function () {
  const DB_NAME = "sketch_pra_db";
  const DB_VERSION = 1;
  const TAGS_FILENAME = "sketch-pra-tags.json";

  function openDB() {
    return new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = (e) => {
        const db = e.target.result;
        if (!db.objectStoreNames.contains("handles")) {
          db.createObjectStore("handles");
        }
        if (!db.objectStoreNames.contains("tags")) {
          db.createObjectStore("tags", { keyPath: "path" });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  async function saveDirHandle(handle) {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction("handles", "readwrite");
      tx.objectStore("handles").put(handle, "rootDir");
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }

  async function getDirHandle() {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction("handles", "readonly");
      const req = tx.objectStore("handles").get("rootDir");
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => reject(req.error);
    });
  }

  async function getAllTags() {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction("tags", "readonly");
      const req = tx.objectStore("tags").getAll();
      req.onsuccess = () => {
        const map = {};
        for (const item of req.result || []) {
          map[item.path] = item;
        }
        resolve(map);
      };
      req.onerror = () => reject(req.error);
    });
  }

  async function putTagsBulk(items) {
    if (!items.length) return;
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction("tags", "readwrite");
      const store = tx.objectStore("tags");
      for (const item of items) {
        store.put(item);
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }

  async function readTagsJsonFromDir(dirHandle) {
    try {
      const fileHandle = await dirHandle.getFileHandle(TAGS_FILENAME);
      const file = await fileHandle.getFile();
      const text = await file.text();
      const parsed = JSON.parse(text);
      if (parsed && typeof parsed === "object") {
        return parsed.tags || parsed;
      }
    } catch (_) {
      // 文件不存在或无权限时忽略
    }
    return null;
  }

  async function ensureWritePermission(dirHandle) {
    if (!dirHandle) return false;
    let perm = await dirHandle.queryPermission({ mode: "readwrite" });
    if (perm !== "granted") {
      perm = await dirHandle.requestPermission({ mode: "readwrite" });
    }
    return perm === "granted";
  }

  async function writeJsonFileToDir(dirHandle, filename, dataObj) {
    try {
      if (!(await ensureWritePermission(dirHandle))) return false;
      const fileHandle = await dirHandle.getFileHandle(filename, { create: true });
      const writable = await fileHandle.createWritable();
      await writable.write(JSON.stringify(dataObj, null, 2));
      await writable.close();
      return true;
    } catch (err) {
      console.warn(`写入 ${filename} 失败:`, err);
      return false;
    }
  }

  async function writeTagsJsonToDir(dirHandle, tagsMap) {
    return writeJsonFileToDir(dirHandle, TAGS_FILENAME, {
      version: 1,
      updatedAt: Date.now(),
      tags: tagsMap
    });
  }

  async function writeBlobToSubpath(dirHandle, relativePath, blob) {
    if (!(await ensureWritePermission(dirHandle))) {
      throw new Error("未授予文件夹写入权限");
    }
    const parts = relativePath.replace(/\\/g, "/").split("/").filter(Boolean);
    let curr = dirHandle;
    for (let i = 0; i < parts.length - 1; i++) {
      curr = await curr.getDirectoryHandle(parts[i], { create: true });
    }
    const fileHandle = await curr.getFileHandle(parts[parts.length - 1], { create: true });
    const writable = await fileHandle.createWritable();
    await writable.write(blob);
    await writable.close();
  }

  return {
    saveDirHandle,
    getDirHandle,
    getAllTags,
    putTagsBulk,
    readTagsJsonFromDir,
    writeJsonFileToDir,
    writeTagsJsonToDir,
    writeBlobToSubpath
  };
})();
