# CET-4 Hub · 英语四级历年真题刷题站

纯静态零构建的大学英语四级（CET-4）历年真题刷题与精听复盘 Web 应用，面向 **GitHub Pages** 直接部署，针对 **PC 桌面端与 iPad 横/竖屏** 双端深度优化。

---

## 核心特性

- **零构建纯静态架构**：原生 HTML + CSS Variables + ES Modules，无需 Node 打包，无需后端服务器，离线友好。
- **双模式刷题体验**：
  - **标准仿真模考（Strict）**：按四级考场节奏（写作 30 分钟 → 听力 25 分钟 → 阅读+翻译 70 分钟），听力开播锁定防快进/暂停，划词仅高亮/先收生词不剧透中文释义。
  - **宽松练习 / 专项刷题（Free / Section）**：按听力、选词填空、长篇匹配、仔细阅读、写作与翻译分项突破，支持随时看解析、自由调速与划词查义。
- **精确 710 分制换算**：严格按四级官方权重（写作 106.5 + 听力 248.5 + 阅读 248.5 + 翻译 106.5 = 710.0）自动算分，并标出 425 分及格线与薄弱题型。
- **保姆级解析与全双语对照**：复盘与专项解析内置「一句话结论 / 原文定位 / 白话语法口诀 / 同义替换对照 / 五类干扰项排坑标签 / 离线本题核心生词条」，顶部支持一键显隐听力、选词、匹配与仔细阅读全文中文译文。
- **精听复盘播放器**：复盘/宽松模式支持 `0.75x / 1.0x / 1.25x / 1.5x` 倍速、`±5s` 跳转、A-B 复读、段落跳转与双语原文对照。
- **近 10 年全量题库与分组检索**：覆盖 2016.06–2026.06 共 24 场考试（~70 套真题、按年份分组选择与随机优先抽未做卷）与 42 份 64kbps 单声道压缩听力音频（第 3 套按官方规则共享音频，总音频仅 `462.9 MB`）。
- **阅读与标注辅助**：PC/iPad 横屏左右独立滚动分栏（可拖动栏宽）、荧光笔高亮、选择题删除线排除法、疑难标星、内置 5,700+ 词四级高频英汉词典（含词形还原与遮罩生词本）。
- **视觉护眼体系**：支持 `浅色 / 暖纸护眼 / 深色` 三套主题与 `小 / 中 / 大 / 特大` 四档字号。
- **数据完全本地优先**：做题进度自动存档于浏览器 `localStorage`，支持 JSON 导入/导出（默认脱敏）、可选 BYOK AI 批改与可选 GitHub Gist 双端同步。

---

## 本地预览

由于应用采用原生 ES Modules 并通过 `fetch()` 加载 `data/` 下的 JSON 题库与词典，需通过本地静态 HTTP 服务打开（不要直接双击 `index.html`）：

```bash
cd cet4-hub
python -m http.server 8765
```

- **PC 访问**：浏览器打开 `http://localhost:8765`
- **iPad 同局域网测试**：查看本机局域网 IP（如 `192.168.1.100`），在 iPad Safari 打开 `http://192.168.1.100:8765`

---

## 部署到 GitHub Pages

### 仓库体积与上线前检查

- **已部署静态体积**：42 份 64kbps 单声道 MP3 音频共 **`462.9 MB`**（原始 860+ MB 压缩 46.2%），加上近 10 年全部真题 JSON、内置词典（`546.8 KB`）与前端静态文件，整体部署体积约 **`475–490 MB`**，安全低于 GitHub Pages **1 GB** 推荐软上限（单文件最大仅 ~12.9 MB，远低于 GitHub 100 MB 单文件限制，**无需配置 Git LFS**）。
- 发布前建议运行全量校验脚本确认 0 错误且体积低于 900 MB 安全线：
  ```bash
  python tools/validate_papers.py
  ```

### 推送与开启步骤

1. 在 GitHub 新建仓库（例如 `cet4-hub`），在 `cet4-hub/` 目录下初始化并推送至 `main` 分支（因包含约 463 MB 音频，首次推送建议适当调大 HTTP 缓冲区，或使用 SSH 推送更稳）：
   ```bash
   cd cet4-hub
   git init
   git config http.postBuffer 524288000
   git add index.html README.md styles js data audio
   # 可选：若希望连同离线加工脚本一起版本管理，可改为 git add .
   git commit -m "Deploy CET-4 Hub (2016-2026)"
   git branch -M main
   git remote add origin https://github.com/<你的用户名>/cet4-hub.git
   git push -u origin main
   ```
   > 若网络环境较慢、单次推送 460+ MB 出现中断，可分两次提交推送（先推 `index.html styles js data README.md` + `audio/2016*`–`audio/2021*`，再补推 `audio/2022*`–`audio/2026*`）。
2. 进入仓库 **Settings → Pages**：
   - **Source**：选择 `Deploy from a branch`
   - **Branch**：选择 `main` 且目录为 `/ (root)`，点击 **Save**
3. 等待约 1–3 分钟，即可通过 `https://<你的用户名>.github.io/cet4-hub/` 访问（PC 与 iPad 均可直接添加到主屏幕使用）。

> **已知源音频缺损说明**：源资料盘中的 `2024年12月四级听力音频第2套.mp3` 存在下载不完整损坏（92% 为空字节 `0x00`，仅含约 90 秒片段），因此默认未生成残缺音频。若后续获取完整源 MP3，只需执行下方单文件转码命令即可无痛补齐：
> ```bash
> python tools/process_audio.py --single path/to/2024-12-set2-fixed.mp3 --out audio/2024-12-set2.mp3 --detect-silence
> ```

---

## 可选功能配置

> **安全边界**：AI API Key 与 GitHub Gist Token **仅保存在你当前浏览器的 `localStorage` 中**，绝不会写入仓库代码，JSON 数据备份导出时也会自动剥离敏感密钥。

### 1. BYOK AI 作文与翻译批改（可选）

在右上角进入 **设置（Settings）→ AI 智能批改配置**，填写你自己的 API 信息即可在复盘页启用一键批改（兼容 OpenAI / DeepSeek / Google Gemini）：

| 服务商 | Endpoint 示例 | Model 示例 |
| --- | --- | --- |
| **DeepSeek** | `https://api.deepseek.com/v1/chat/completions` | `deepseek-chat` |
| **OpenAI** | `https://api.openai.com/v1/chat/completions` | `gpt-4o-mini` |
| **Google Gemini** | `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent` | `gemini-2.5-flash` |

不配置 API Key 时，主观题仍可直接使用内置的 **5 档评分标准自评 + 范文/参考译文对照**。

### 2. GitHub Gist 双向云同步（PC ↔ iPad，可选）

1. 登录 GitHub，进入 **Settings → Developer settings → Personal access tokens → Tokens (classic)**，点击 **Generate new token (classic)**。
2. 仅勾选 **`gist`** 权限即可，生成并复制 Token。
3. 在网站 **设置（Settings）→ GitHub Gist 云同步** 中填入 Token：
   - 首次在 PC 端点击 **推送同步（Push）** 会自动创建一个私密 Gist 并记录 `Gist ID`；
   - 在 iPad 端填入同一个 Token（以及可选的 `Gist ID`），点击 **拉取同步（Pull）** 即可同步历史记录、错题本、收藏与生词本。

---

## 离线题库与音频加工管线（`tools/`）

`tools/` 目录仅用于本地离线准备真题数据，不参与线上静态站点运行。

### 环境依赖（Python 3.10+）

```bash
pip install python-docx pymupdf rapidocr-onnxruntime imageio-ffmpeg xlrd
```

### 常用命令（维护与增量添加新真题）

1. **扫描源目录生成真题清单**：
   ```bash
   python tools/audit_sources.py
   ```
2. **解析新真题（DOCX / PDF / 扫描件 OCR）为标准 JSON 并更新索引**：
   ```bash
   python tools/parse_paper.py --help
   ```
3. **转码听力音频为 64kbps 单声道 MP3（并自动生成 `tools/audio_manifest.json` 与静音分段）**：
   ```bash
   # 处理单个新音频文件（示例：新增 2027 年 6 月第 1 套或补录 2024-12-set2）
   python tools/process_audio.py --single path/to/raw_listening.mp3 --out audio/2027-06-set1.mp3 --detect-silence

   # 批量处理全部 24 场（2016.06–2026.06）音频、校验解码并生成 tools/audio_manifest.json
   python tools/process_audio.py --phase2 --workers 6

   # 按自定义清单批量转码多份音频
   python tools/process_audio.py --from-catalog tools/source_catalog.json --workers 4
   ```
4. **重新生成内置精简四级词典（`data/dict-cet4.json`）**：
   ```bash
   python tools/build_dict.py
   ```
5. **发布前全量质检校验**（校验 JSON Schema、1–55 题完整度、音频文件有效性、词典格式与总站点体积）：
   ```bash
   python tools/validate_papers.py
   ```

---

## 目录结构

```text
cet4-hub/
├── index.html             # 单页应用入口
├── README.md              # 使用、部署与维护说明
├── styles/                # 主题变量、PC/iPad 响应式布局与组件样式
├── js/                    # 状态存储、710 分制算分、词典、播放器、AI/Gist 与各视图
├── data/
│   ├── manifest.json      # 全部套卷索引清单
│   ├── dict-cet4.json     # 内置四级高频英汉词典（~5,766 词）
│   └── papers/*.json      # 按套按需加载的标准真题 JSON
├── audio/*.mp3            # 64kbps 单声道人声听力音频
└── tools/                 # 本地离线解析、音频转码、词典构建与质检脚本
```
