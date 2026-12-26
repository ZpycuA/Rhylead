# Rhylead

> **Rhythm and Rhymes Held in Our Own Hands.**

Rhylead 是一间完全在浏览器里运行、用代码指挥的音乐工作室。你写下的 JavaScript 不描述界面，而是直接写出乐谱：每一拍由哪件乐器发声、持续多久、走什么自动化和混音曲线。Rhylead 把它编译成真实可听的音乐，实时合成、混合，并导出 WAV 与 MIDI。

它不是 mock，也不是采样播放器。所有声音都由 Web Audio 原语根据数学与声学模型合成，不需要任何采样包、npm 依赖或网络；直接打开 `index.html` 即可使用。同一份乐谱还可以完全离开界面，由 Node 端的软件引擎离线渲染。

---

## 立即打开

推荐用自带的零依赖静态服务器打开：

```bash
cd Rhylead
node tools/serve.js
# http://127.0.0.1:4173/
```

也可以直接双击 `index.html` 从磁盘打开。若打算使用 Web MIDI 输入或剪贴板，推荐用 `http://localhost` / `127.0.0.1`，因为浏览器要求安全上下文。如果当前运行环境禁止监听本地端口（某些沙箱会报 `EADDRNOTAVAIL`），请直接打开文件；播放、编辑、合成、WAV 导出和本地保存都不依赖服务器。

只需要一个文件？`dist/Rhylead.html` 是完整工作室的单文件构建：CSS、全部合成引擎、示例、编辑器和中文手册都已内联，可以直接双击打开或分享。修改源码后重新生成：

```bash
node tools/build-standalone.js
```

单文件版只包含工作室界面；Node CLI、headless 页面与文档仍在完整项目目录中。

打开后首先看到的是 **Afterglow** 示例与项目首页。点击 **进入工作室**，或直接在首页选择其他工程：

- **Afterglow** — lo-fi / chill，F# minor，88 BPM，24 小节，真实电钢、贝斯、鼓、拨弦与雨声；
- **Monsoon** — ambient / organic，D dorian，76 BPM，16 小节；
- **Night Circuit** — synthwave，A minor，122 BPM，24 小节；
- **Blank Circuit** — 从空白开始的 8 小节草稿。

---

## 它现在能做什么

| 模块 | 能力 |
|---|---|
| 代码 → 乐谱 | 完整的 JavaScript DSL：`project`、`track`、`.note`、`.add`、`.hit`、`.chord`、`.steps`、`.ambient`、`.automate`，以及 `scale`、`voicing`、`bb`、`bars`、`sec`、确定性随机等 |
| 实时合成 | 15 个乐器/轨道引擎；无采样；钢琴为加法合成，电钢/钟/马林巴/卡林巴为 FM，风琴为拉杆加法，Pad/Strings/Choir/Brass/Bass/Lead 为减法合成，拨弦为模态加法拨弦 |
| 节奏与打击乐 | 10 件合成鼓：kick、snare、closed/open hat、clap、tom、rim、shaker、cowbell、crash |
| 环境音 | 8 种可叠加天气/空间层：rain、wind、ocean、vinyl、stream、fire、room、riser |
| 混音台 | 每轨 gain、pan、reverb send、delay send、drive、Mute/Solo，主音量、主电平表、通道检查和代码值重置 |
| 自动化 | `volume`（乘法器）、`pan`、`reverb`、`delay`、`filter`（Hz）五类曲线；界面内可视化，播放中实时应用 |
| 编曲视图 | Arrangement / Notes（钢琴卷帘）/ Automation 三种视图，缩放、横向滚动、悬停读数、点击试听、定位播放头、循环区间、播放头跟随 |
| 代码编辑器 | 语法高亮、行号/光标位置、错误行标记、tab 缩进、自动缩进、快捷片段，autosave draft 与 auto-run |
| MIDI | Format 1 导出（标题、速度、拍号、Program Change、轨道名、音符、基础 CC、鼓组第 10 通道）；MIDI 导入并生成可编译代码 |
| WAV | 离线 `OfflineAudioContext` 渲染，44.1 / 48 kHz，16-bit 立体声，整首时间线 + 混响/延迟尾音，导出时自动防削波 |
| 演奏 | 屏幕键盘（25 键，2 个八度）/ 鼓垫 / 环境层 pad；电脑键盘映射；Web MIDI 输入 |
| 演出与恢复 | 代码修改、混音变化在本地自动保存；重新打开即恢复工程、混音、选中轨道、视图与偏好；编译失败保留上一份可播放版本 |
| Headless | Node 端纯软件渲染 + CLI（render / inspect / midi / stems / batch）；浏览器端精确 Web Audio 无界面运行时与 `RhyleadHeadless` API |
| 其他 | 顶部 WAV/MIDI/Guide，内置中文手册、演奏提示、错误说明与 demo 切换确认，所有内容本地运行 |

---

## 乐器与音色

这些不是占位符，而是真正参与编曲的合成引擎：

| 引擎 | 名称 | 合成方式 |
|---|---|---|
| `piano` | Piano | **加法合成**：6 个可调非谐和分音、hammer 噪声、延音与亮度控制、INHARMONICITY |
| `epiano` | Electric Piano | 双层 FM，带独立 detune、包络与调制指数 |
| `bell` | Bell | 非谐和比例 FM，长衰减 |
| `marimba` | Marimba | 短衰减 FM 木琴 |
| `kalimba` | Kalimba | 短衰减、带金属感的 FM 拇指琴 |
| `organ` | Organ | 8 个 drawbars 的加法风琴，带 chorus 与键击 click |
| `pluck` | Pluck / Guitar | 模态加法拨弦：衰减正弦分音、轻微非谐和与短促滤波噪声拨片瞬态 |
| `pad` | Warm Pad | 多振荡器失谐减法合成，慢起音、滤波包络、sub/noise |
| `strings` | Strings | 锯齿合奏，较慢的起音与开阔立体声 |
| `choir` | Choir | 多振荡器 + 3 个共振峰滤波器的元音合唱 |
| `brass` | Brass | 带铜管感滤波包络的合奏 |
| `bass` | Bass | 锯齿 + sub 正弦，快速滤波包络 |
| `lead` | Synth Lead | 多振荡器主音，滤波包络与 vibrato |
| `drumkit` | Drum Kit | 10 件振荡器/噪声/滤波合成鼓 |
| `ambient` | Ambient Bed | 8 种程序化天气与空间层（缓冲噪声、滤波、包络） |

**关于钢琴**：`piano` 是独立的加法钢琴引擎，不是用 `epiano` 或通用合成器“代替”。它默认叠加 6 个分音，考虑非谐和性与锤击瞬态，并可通过 `{ partials, brightness, decay, release, inharmonicity, hammer }` 调整。写一条轨道即可：

```js
const piano = track("Room Piano", "piano", {
  gain: 0.55, pan: "L12", reverb: 0.34, delay: 0.08
});
piano.chord("Fmaj7", 0, 4, { octave: 3, strum: 0.018 });
```

Rhylead 用音高、和弦、音阶、转位、drop voicing、琶音、swing、humanize、拍号与 MIDI GM 映射来表达“常规乐理知识”，而不是把音乐写死成预置片段。当前内置引擎覆盖键盘、合成器、弦乐/合唱、铜管、拨弦、键盘打击乐、鼓与环境声；GM 导入会把乐器映射到最接近的本机引擎（详见下方“已知边界”）。

---

## 代码即是工程

```js
project({
  title: "Afterglow", bpm: 88, meter: [4, 4], key: "F# minor",
  swing: 0.14, humanize: 0.004, length: 24,
  loop: [bb(5), bb(13)],
  master: { gain: 0.84, reverb: 0.9, delay: 0.85, drive: 0.08 }
});
section("Intro", 0, bb(5));

const keys = track("Keys", "epiano", {
  gain: 0.5, pan: -15, reverb: 0.3, delay: 0.15
});
keys.chord("F#m9", 0, 4, { octave: 3, strum: 0.02 });
keys.note("C#4", 2, 0.5, 0.55);

const drums = track("Drums", "drumkit", { gain: 0.8 });
drums.steps("k...s...k...s...", { repeat: 8, step: 0.25 });

const air = track("Air", "ambient", { gain: 0.34 });
air.ambient("rain", 0, bars(24), { gain: 0.45, fade: [2, 3] });
```

- 所有时间以 **拍** 为单位（C4 = MIDI 60）。
- 一条轨道可以同时包含旋律、鼓事件与环境层；环境层的 `ambient()` 可以叠多段。
- 轨道 id 由名字稳定生成，混音台设置因此能在重新编译后保留。
- 工程最多 24 条轨道、40,000 个事件；离线渲染上限 20 分钟。

---

## 混音、播放与导出

### 混音台

底部混音台是独立的“演出层”：

- 每轨推子（gain 0–200%）、Mute、Solo；
- 点击轨道进入右侧 channel inspector，调整 Pan、Reverb、Delay、Drive；
- 主音量、主电平表、单轨电平表；
- **Reset mix** 恢复代码中的混音初始值；**Reset channel** 只重置选中轨道；
- 播放中修改即时生效；重新编译不会丢失已调好的混音；
- 混音与草稿保存在浏览器 `localStorage`，误刷新也能回来。

### 播放

- **Space** 播放 / 暂停（焦点不在输入框/控件时，或直接点击播放按钮）；
- **L** 切换循环（演奏键盘关闭时）；
- 播放中重新 Run / 自动运行会保留当前位置，从当前位置继续；
- 循环区间取自 `project({ loop: [...] })`，也可以随时按 L 开关；打开循环时从循环区域播放；
- 播放结束会留出尾音再停止。

### 导出

- **WAV**：顶部 `WAV` 按钮 → 选择 44.1 / 48 kHz → 离线渲染并下载。WAV 是整首时间线，不重复循环区间。
- **MIDI**：顶部 `MIDI` 按钮 → 导出 Format 1 `.mid`。环境层不会写入 MIDI；纯环境工程会被提示。
- **MIDI 导入**：按 MIDI 通道 + Program 拆分为 Rhylead 轨道，把速度、拍号与音符写回代码。导入会作为新工程替换当前编辑区，并先要求确认。

---

## Headless：离开界面也能完整工作

同一份 score 有两套 headless 执行路径：

### 1. Node CLI / 软件渲染器（无浏览器、无音频设备）

```bash
node bin/rhylead.js --help
node bin/rhylead.js inspect examples/afterglow.rhyl.js
node bin/rhylead.js render examples/afterglow.rhyl.js -o renders/afterglow.wav
node bin/rhylead.js midi   examples/afterglow.rhyl.js -o renders/afterglow.mid
node bin/rhylead.js stems  examples/afterglow.rhyl.js -o renders/stems/
node bin/rhylead.js batch  examples/*.rhyl.js -o renders/
```

支持采样率、16/24-bit、归一化、尾音、区间渲染、stems manifest、JSON inspect 输出等。完整 flags、API 与近似说明见 **[HEADLESS.md](HEADLESS.md)**。

### 2. 浏览器精确运行时

打开 **`headless.html`**，或在工作室地址后加 `?headless=1`，会得到一个无 UI 的页面并暴露 `window.RhyleadHeadless`：

```js
const score = RhyleadHeadless.compile(sourceCode);

const wav = await RhyleadHeadless.renderScore(score, {
  sampleRate: 44100,
  mixState: RhyleadHeadless.defaultMixState(score)
});

const midi = RhyleadHeadless.encodeMidi(score);
```

它使用与工作室相同的 `OfflineAudioContext`、混音图与合成器，适合 Playwright / Puppeteer 自动化与逐样本验证。API 包含 `compile`、`inspect`、`defaultMixState`、`renderScore`、`renderSource`、`renderTrack`、`renderStems`、`encodeMidi`、`parseMidi`、`scoreFromMidi`。

两套引擎共享同一份乐谱数据模型、自动化语义、乐器参数、混音规则与 MIDI 写出逻辑。浏览器使用卷积混响脉冲，Node 使用确定性的算法混响/滤波器做近似，因此不承诺逐样本相同，但调性与听感同源。

---

## 演奏

- 舞台右上角 **演奏** 打开屏幕键盘。 melodic 轨为 25 键（C–C，两八度）钢琴；鼓轨为 10 个打击垫；环境轨为 8 个环境层按钮。
- 电脑键盘：
  - 钢琴/合成/弦乐等：`A W S E D F T G Y H U J K O L P ; '`
  - 鼓组：`1 2 3 4 5 6 7 8 9 0`
  - 环境轨：`1`–`8`
- 输入框聚焦时按键不会触发演奏。演奏键盘展开时字母键优先用于演奏。
- 状态栏 **MIDI IN** 可请求 Web MIDI 权限；成功后会播放当前轨道，支持热插拔；MIDI 输入用于试听，不写入工程。
- 点击时间线上的音符、鼓点或环境层可单独试听；点击空白处定位播放头。

---

## 快捷键

| 按键 | 作用 |
|---|---|
| `Space` | 播放 / 暂停 |
| `L` | 开关循环 |
| `Ctrl / ⌘ + Enter` | 编译并运行当前代码（在编辑器中也可用） |
| `Ctrl / ⌘ + S` | 编译并把草稿保存到本地 |
| `Tab` | 在编辑器中插入两个空格 |
| `Esc` | 关闭弹窗 / 返回工作室 / 收起演奏键盘 |
| `Ctrl / ⌘ + 滚轮` | 在时间线上缩放 |
| `Shift + 滚轮` | 横向滚动时间线 |
| 滚轮 | 在时间线/轨道较多时纵向滚动 |

---

## 项目结构

```
Rhylead/
├── index.html              工作室入口
├── headless.html           浏览器无界面运行时入口
├── styles.css              视觉系统与响应式布局
├── favicon.svg
├── rhyl-core.js            音高、和弦、音阶、鼓词汇、随机与格式化
├── rhyl-compiler.js        DSL → score，参数校验、swing/humanize、错误行号
├── rhyl-synth.js           15 个乐器引擎、10 件鼓、8 种环境层
├── rhyl-engine.js          混音图、Session、Audition、离线渲染、WAV 编码
├── rhyl-midi.js            GM 映射、Format 1 编码/解析与 MIDI → 代码
├── rhyl-demos.js           内置工程
├── rhyl-guide.js           中文内置手册
├── rhyl-editor.js          语法高亮代码编辑器
├── rhyl-stage.js           编曲/卷帘/自动化画布
├── rhyl-app.js             完整前端控制器
├── rhyl-headless-browser.js 浏览器 headless API
├── rhyl-headless.js        Node 端纯软件 DSP 渲染器
├── bin/rhylead.js          Node CLI
├── examples/               可直接用于 CLI 的 .rhyl.js 乐谱
├── tests/                  自动测试（Node）
├── tests/run.js            测试运行器
├── tools/serve.js          零依赖本地静态服务器
├── tools/build-standalone.js 单文件构建脚本
├── dist/Rhylead.html       单文件工作室（生成物）
├── HEADLESS.md             Headless 完整文档
├── package.json
└── README.md
```

运行不需要任何打包步骤，也没有运行时 npm 依赖、CDN 或远程字体。`dist/Rhylead.html` 是可选的单文件构建产物。

---

## 测试

```bash
npm test          # 全部测试；内部会为子进程移除 NODE_OPTIONS 里的 --jitless
npm run test:fast # 只跑 core / compiler / MIDI
npm run test:audio
npm run test:headless
```

测试覆盖：乐理与和弦/音阶、编译器与 DSL、全部内置 demo、MIDI 编码/解析/代码生成往返、Web Audio 引擎的全部乐器/鼓/环境层与 WAV 编码、浏览器端 headless API、`pluck` 的音高/纯净度回归（并确保不再为每个拨弦音符创建反馈 DelayNode）、以及用假 DOM 启动工作室的解析、编译、恢复和交互烟雾测试。Node 端渲染器有独立测试（见 `HEADLESS.md`）。

`tests/run.js` 会为每个测试组启动独立进程，并移除继承的 `--jitless` 标记，因此在默认 `NODE_OPTIONS=--jitless` 的平板环境里仍然可用。Node 端 headless 的完整测试耗时由渲染次数和主机负载决定，详见 `HEADLESS.md`。

---

## 已知边界

- 浏览器端与 Node 端的混响实现不同（卷积 vs 确定性算法近似），不适合逐样本比对；它们共享乐谱、混音与自动化语义。
- 浏览器 WAV 固定为 16-bit PCM；24-bit 仅在 Node CLI 中提供。
- MIDI 导入只读取工程标题、音符、速度、拍号与 Program；不展开速度/拍号变化曲线、SysEx、CC 自动化与控制器录制。MIDI 导出不包含段落标记与自动化曲线（标题、速度、拍号、轨道名与音符会保留）。
- 硬件 MIDI 输入只做单音试听，不记录演奏，也不响应 Note-Off 的时长。
- 当前内置 15 个引擎，GM Program 会映射到最接近的本机合成器；它没有独立的木管、独奏提琴、风琴之外的管风琴等采样级专用音色。
- 工程草稿保存在当前浏览器的 `localStorage` 中；跨设备或版本管理请使用 `.rhyl.js` 源文件（CLI 直接读取）。
- 没有采样库、没有 VST/AU、没有多轨录音；Rhylead 的输入是代码与演奏键盘，不是录音工程。
- 编辑器是轻量自研编辑器，不是完整的 IDE：撤销/重做由浏览器原生行为提供，没有多光标、搜索替换或重构工具。

---

## 许可

MIT — see [LICENSE](LICENSE).

---

*Rhythm and Rhymes Held in Our Own Hands.*
