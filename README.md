# SketchPra · 本地与 GitHub Pages 人体速写练习台

基于纯静态前端（HTML + CSS + JS）构建的在线/离线人体速写练习工具，支持多维筛选、标准间隔/课堂模式、全屏播放器、提示音与本地分类打标后台。

## 目录结构与图片压缩机制

```text
sketch-pra/
├── raw_images/          # [不入库] 放置收集的高清原图（已被 .gitignore 忽略）
├── images/              # [入库发布] 压缩后的 WebP 展示图（长边 <= 1600px, 质量 82, 无 EXIF）
│   └── sketch-pra-tags.json  # 浏览器「图库与打标」后台自动保存的标签文件
├── manifest.json        # 线上自动加载的图库清单（由 build_manifest.py 生成）
├── build_manifest.py    # 压缩 raw_images/ 并生成 manifest.json 的脚本
├── index.html
├── styles.css
├── presets.js
├── audio.js
├── db.js
└── app.js
```

### 为什么采用 `raw_images/` + `images/` 分离？
- **防止 Git 仓库膨胀**：原图通常为 3~10 MB，直接提交进 Git 会导致仓库历史永久变大，且易触发 GitHub Pages 的 **1 GB** 站点上限。
- **自动压缩与隐私保护**：`build_manifest.py` 会将 `raw_images/` 中的图片自动修正 EXIF 旋转、剥离拍摄设备与位置信息（EXIF）、等比缩放到长边 `<= 1600px` 并转为 **WebP（质量 82）** 输出到 `images/`，单张体积通常仅 100~250 KB。

## 日常更新图库与发布流程

1. **放入原图**：把收集到的图片放进 `raw_images/`（可按子目录分类）。
2. **压缩并生成清单**：
   ```bash
   python3 build_manifest.py
   ```
3. **本地打标（可选）**：
   - 启动本地服务：`python3 -m http.server 8080`
   - 浏览器打开 `http://localhost:8080`，在「图库与打标」标签页点击「选择本地文件夹」选中 `images/` 目录进行批量/单张打标（标签会自动写入 `images/sketch-pra-tags.json`）。
   - 打标完成后再运行一次 `python3 build_manifest.py`，将最新标签写入 `manifest.json`。
4. **推送上线**：
   ```bash
   git add .
   git commit -m "Update reference library"
   git push
   ```
   在 GitHub 仓库 `Settings -> Pages` 中开启 `main` 分支根目录部署后，在线打开网址即可自动加载 `manifest.json` 开始练习。
