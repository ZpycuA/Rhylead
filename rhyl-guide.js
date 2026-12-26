/*!
 * Rhylead Guide — the mini manual shown from the studio.
 */
(function (root) {
  'use strict';

  const tabs = [
    {
      id: 'language',
      label: '写谱',
      title: '代码就是总谱',
      subtitle: '用 JavaScript 写每一个音符、每一次呼吸。Run 会把代码编译成时间线，再交给合成器。',
      html: `
<div class="guide-lede">
  <p>Rhylead 的乐谱是一段可执行的 JavaScript。你可以使用 <code>const</code>、<code>for</code>、函数，甚至随机种子；Rhylead 会按顺序执行，把每个音符、和弦、鼓点与环境层收集成一份 <b>score</b>。</p>
  <p>时间统一用 <b>拍（beat）</b> 计算。4/4 拍中 1 小节 = 4 拍。<code>bb(3, 2)</code> 表示第 3 小节第 2 拍。速度由 <code>bpm</code> 决定，所以同一份乐谱可以整体变速。</p>
</div>

<h3>最小可运行骨架</h3>
<div class="guide-code"><button class="copy-code" type="button">复制</button><pre><code>project({
  title: "My First Score",
  bpm: 96,
  meter: [4, 4],
  key: "C minor",
  swing: 0.08,
  length: 8
});

section("intro", bb(1), bb(3));
section("verse", bb(3), bb(9));

const keys = track("Keys", "epiano", {
  gain: 0.5, pan: -15, reverb: 0.3
});

for (let bar = 0; bar &lt; 8; bar++) {
  keys.chord("Cm9", bar * 4, 4, { octave: 3, strum: 0.02 });
}

const drums = track("Drums", "drumkit", { gain: 0.8 });
drums.steps("k...s...k...s...", { start: 0, repeat: 8, step: 0.25 });

const rain = track("Rain", "ambient", { gain: 0.35 });
rain.ambient("rain", 0, bars(8), { gain: 0.4, fade: [2, 3] });</code></pre></div>

<h3>project() — 全局设置</h3>
<table class="guide-table">
  <thead><tr><th>字段</th><th>说明</th></tr></thead>
  <tbody>
    <tr><td><code>title</code> / <code>artist</code></td><td>工程显示名与作者。</td></tr>
    <tr><td><code>bpm</code></td><td>速度，20–320。</td></tr>
    <tr><td><code>meter</code></td><td>拍号，如 <code>[4, 4]</code>、<code>[6, 8]</code>。</td></tr>
    <tr><td><code>key</code></td><td>调性标签，仅显示，不做自动移调。</td></tr>
    <tr><td><code>swing</code></td><td>0–0.25 拍；八分反拍会被推迟。也可以用 50–75 的百分比写法，如 58。</td></tr>
    <tr><td><code>humanize</code></td><td>全局时间/力度抖动（拍）。例如 <code>0.004</code>。</td></tr>
    <tr><td><code>length</code></td><td>工程长度（小节，最少 4 小节）。若内容超出会自动延长。</td></tr>
    <tr><td><code>loop</code></td><td><code>false</code>、<code>true</code>（全曲循环）或 <code>[startBeat, endBeat]</code>，例如 <code>[bb(5), bb(13)]</code>。</td></tr>
    <tr><td><code>master</code></td><td><code>{ gain, reverb, delay, drive }</code>：主输出、混响/延迟回馈与母线染色。</td></tr>
    <tr><td><code>seed</code></td><td>随机种子；<code>rand()</code>、<code>chance()</code>、<code>pick()</code> 会使用它。</td></tr>
  </tbody>
</table>

<h3>track(name, instrument, options) — 一条声部</h3>
<p>每条轨道有一个名字、一个乐器与一组混音/合成参数。返回的轨道对象可继续链式调用。</p>
<div class="guide-code"><button class="copy-code" type="button">复制</button><pre><code>const pad = track("Night Air", "pad", {
  gain: 0.4,          // 0–2；0.8 左右是常规音量
  pan: "L20",         // -1–1，或 "L20" / "R35" / "center"
  reverb: 0.45,       // 0–1 发送到混响
  delay: 0.2,         // 0–1 发送到点八分延迟
  drive: 0.08,        // 0–1 轨道染色
  color: "#ff8a6b",   // 时间线配色
  mute: false,
  humanize: 0.01,     // 这条轨道单独的时间/力度抖动
  swing: 0.12,        // 覆盖全局 swing
  filter: { type: "lowpass", cutoff: 1200, q: 3 },
  synth: { attack: 0.8, release: 2.4, cutoff: 900, unison: 4 }
});</code></pre></div>
<table class="guide-table">
  <thead><tr><th>轨道方法</th><th>作用</th></tr></thead>
  <tbody>
    <tr><td><code>.note(pitch, start, dur, vel)</code></td><td>单音。音高可用 <code>"C4"</code> 或 MIDI 数字；鼓轨可用鼓名。</td></tr>
    <tr><td><code>.add([[pitch, start, dur, vel], ...])</code></td><td>批量音符。也可以传对象 <code>{ pitch, start, dur, velocity }</code>。</td></tr>
    <tr><td><code>.chord(symbol, start, duration, opts)</code></td><td>和弦。支持 <code>F#m9</code>、<code>Bb13</code>、<code>C6/9</code>、<code>D/F#</code> 等写法。</td></tr>
    <tr><td><code>.hit(sound, start, vel)</code></td><td>鼓轨单击，如 <code>"kick"</code>、<code>"snare"</code>。</td></tr>
    <tr><td><code>.steps(pattern, opts)</code></td><td>鼓轨步进音序。见下。</td></tr>
    <tr><td><code>.ambient(type, start, dur, opts)</code></td><td>雨、风、海浪、黑胶、溪流、篝火、房间底噪、riser。</td></tr>
    <tr><td><code>.automate(param, points, opts)</code></td><td>参数自动化曲线。<code>param</code> 可取 volume / pan / reverb / delay / filter。</td></tr>
  </tbody>
</table>

<h3>.chord() 的弹性选项</h3>
<div class="guide-code"><button class="copy-code" type="button">复制</button><pre><code>keys.chord("F#m9", bb(1), 4, {
  octave: 3,        // 根音所在八度，默认 3
  inversion: 1,     // 转位
  drop: 2,          // 将第二高的音下降一个八度（drop 2）
  spread: true,     // 更开阔的排列
  strum: 0.025,     // 琶音式扫弦，单位拍
  velocity: [0.7, 0.55, 0.6] // 也可以传数组
});

keys.chord("Dmaj9", bb(2), 4, {
  arp: "updown",    // up / down / updown / downup / random / 索引数组
  rate: 0.25,       // 每个琶音音符的间隔（拍）
  gate: 0.8         // 时长 = rate × gate
});</code></pre></div>

<h3>.steps() — 把节奏写成一串字符</h3>
<p>每个字符是一步，默认 <code>step: 0.25</code>（十六分音符）。<code>.</code> 是休止，<code>|</code> 只作视觉分隔，不占时间。大写表示重音。空格版本中的多个字母（如 <code>kh</code>）表示同时击打。</p>
<div class="guide-code"><button class="copy-code" type="button">复制</button><pre><code>drums.steps("k...s...k...s...", { start: 0, repeat: 8 });
drums.steps("..o...o...o...o.", { start: 0, step: 0.25, velocity: 0.4 });
drums.steps("k . . . S . . . | k . k . S . . .", { step: 0.25 });

// 字母：k 底鼓、s 军鼓、h 闭镲、o 开镲、c 拍手、
//       t 通鼓、r 边击、x 沙锤、m 牛铃、b 吊镲
// 例如 "k" 正常力度，"K" 重音；可用 velocities: { h: 0.3 } 单独覆盖。</code></pre></div>

<h3>写循环、随机与算法</h3>
<p>代码模式的好处：重复由循环表达，变化由条件表达。<code>rand()</code>、<code>chance()</code>、<code>pick()</code> 都是确定性的，便于反复渲染。</p>
<div class="guide-code"><button class="copy-code" type="button">复制</button><pre><code>const notes = scale("C minor", 4, 2);

for (let bar = 0; bar &lt; 16; bar++) {
  const b = bar * 4;
  lead.note(pick(notes), b, 0.5, 0.7);
  if (chance(0.35)) {
    lead.note(pick(notes), b + 1.5, 0.25, 0.4);
  }
}

// voicing() 返回和弦音名，方便做旋律或琶音
const tones = voicing("F#m9", { octave: 4 });
tones.forEach((note, i) => keys.note(note, i * 0.5, 0.45, 0.6));</code></pre></div>

<h3>时间与辅助函数</h3>
<table class="guide-table">
  <thead><tr><th>函数</th><th>说明</th></tr></thead>
  <tbody>
    <tr><td><code>bb(bar, beat, sub)</code></td><td>1 起算的小节/拍 → 拍数。例如 <code>bb(5, 2)</code>。</td></tr>
    <tr><td><code>bars(n)</code></td><td>n 小节对应的拍数。</td></tr>
    <tr><td><code>sec(seconds)</code></td><td>把秒换算成当前速度下的拍数，适合写长音。</td></tr>
    <tr><td><code>section(name, start, end, color)</code></td><td>在时间线上标记段落。</td></tr>
    <tr><td><code>scale("D dorian", 4, 2)</code></td><td>返回音阶音名数组。支持 major / minor / dorian / phrygian / lydian / mixolydian / locrian / 五声 / blues 等。</td></tr>
    <tr><td><code>voicing(symbol, opts)</code></td><td>返回和弦音名；传 <code>{ asMidi: true }</code> 返回 MIDI 数字。</td></tr>
    <tr><td><code>rand(a, b)</code> / <code>chance(p)</code> / <code>pick(list)</code></td><td>确定性随机数、概率与随机选择。</td></tr>
    <tr><td><code>log(...)</code></td><td>输出到编辑器的 output 标签页，方便调试。</td></tr>
  </tbody>
</table>
`
    },
    {
      id: 'sound',
      label: '声音',
      title: '乐器、气氛与自动化',
      subtitle: '所有声音都在浏览器内实时合成：不下载采样，每一下都有物理/数学依据。',
      html: `
<h3>乐器一览</h3>
<table class="guide-table">
  <thead><tr><th>ID</th><th>名称</th><th>适合</th></tr></thead>
  <tbody>
    <tr><td><code>epiano</code></td><td>Electric Piano</td><td>温暖和弦、lo-fi 主奏、FM 电钢。</td></tr>
    <tr><td><code>piano</code></td><td>Piano</td><td>加法合成的锤击钢琴，适合慢速琶音与叙事。</td></tr>
    <tr><td><code>organ</code></td><td>Organ</td><td>拉杆风琴、持续和弦与切分 comping。</td></tr>
    <tr><td><code>pad</code></td><td>Warm Pad</td><td>慢起音、宽失谐的铺底。</td></tr>
    <tr><td><code>strings</code></td><td>Strings</td><td>弦乐合奏、电影感渐强。</td></tr>
    <tr><td><code>choir</code></td><td>Choir</td><td>共振峰合成的元音合唱。</td></tr>
    <tr><td><code>bass</code></td><td>Bass</td><td>锯齿/正弦低频，带滤波包络。</td></tr>
    <tr><td><code>lead</code></td><td>Synth Lead</td><td>主音、琶音与合成器 solo。</td></tr>
    <tr><td><code>brass</code></td><td>Brass</td><td>黄铜感的铜管合奏。</td></tr>
    <tr><td><code>pluck</code></td><td>Pluck / Guitar</td><td>反馈延迟线（Karplus-Strong 式）拨弦与吉他。</td></tr>
    <tr><td><code>bell</code></td><td>Bell</td><td>FM 钟声与玻璃质感。</td></tr>
    <tr><td><code>marimba</code></td><td>Marimba</td><td>短促 FM 木琴。</td></tr>
    <tr><td><code>kalimba</code></td><td>Kalimba</td><td>拇指琴式 FM 短音。</td></tr>
    <tr><td><code>drumkit</code></td><td>Drum Kit</td><td>10 件合成鼓，支持 <code>.steps()</code>。</td></tr>
    <tr><td><code>ambient</code></td><td>Ambient Bed</td><td>为 <code>.ambient()</code> 天气层准备的轨道。</td></tr>
  </tbody>
</table>

<h3>常见 synth 参数</h3>
<table class="guide-table">
  <thead><tr><th>参数</th><th>作用</th></tr></thead>
  <tbody>
    <tr><td><code>attack / decay / sustain / release</code></td><td>音量包络，单位秒（sustain 为比例）。</td></tr>
    <tr><td><code>cutoff / q / envAmount</code></td><td>滤波器基频、共振与包络峰值增量（Hz）。</td></tr>
    <tr><td><code>filterAttack / filterDecay</code></td><td>滤波器包络的起音与回落。</td></tr>
    <tr><td><code>unison / detune / spread</code></td><td>叠加振荡器数量、失谐（音分）与立体声宽度。</td></tr>
    <tr><td><code>wave / sub / noise</code></td><td>振荡器波形、低八度正弦强化、空气噪声。</td></tr>
    <tr><td><code>vibratoRate / vibratoDepth</code></td><td>颤音速度（Hz）与深度（音分）。</td></tr>
    <tr><td><code>fmRatio / fmIndex / fmDecay</code></td><td>FM 乐器的调制比例、调制指数与衰减。</td></tr>
    <tr><td><code>layers / detune / spread</code></td><td>FM 堆叠层数、失谐与声像宽度。</td></tr>
    <tr><td><code>brightness / partials / decay</code></td><td>Piano 与 Pluck 的明亮度、加法分音数与衰减。</td></tr>
    <tr><td><code>drawbars / chorus / click</code></td><td>Organ 的拉杆比例、合唱失谐与键击噪声。</td></tr>
    <tr><td><code>level</code></td><td>单个声部的基础电平，通常在 0.1–0.5。</td></tr>
  </tbody>
</table>

<h3>鼓组字母与音色</h3>
<table class="guide-table compact-table">
  <thead><tr><th>字母</th><th>声音</th><th>字母</th><th>声音</th></tr></thead>
  <tbody>
    <tr><td><code>k</code></td><td>Kick</td><td><code>s</code></td><td>Snare</td></tr>
    <tr><td><code>h</code></td><td>Closed Hat</td><td><code>o</code></td><td>Open Hat</td></tr>
    <tr><td><code>c</code></td><td>Clap</td><td><code>t</code></td><td>Tom</td></tr>
    <tr><td><code>r</code></td><td>Rim</td><td><code>x</code></td><td>Shaker</td></tr>
    <tr><td><code>m</code></td><td>Cowbell</td><td><code>b</code></td><td>Crash</td></tr>
  </tbody>
</table>
<p>鼓轨的 <code>synth</code> 可直接覆盖音色，例如 <code>{ kickTune: 42, kickDecay: 0.55, snareDecay: 0.22, openHatDecay: 0.4 }</code>。</p>

<h3>环境层</h3>
<div class="guide-code"><button class="copy-code" type="button">复制</button><pre><code>const weather = track("Weather", "ambient", {
  gain: 0.4, reverb: 0.35, delay: 0.05
});

weather.ambient("rain", 0, bars(16), { gain: 0.5, fade: [3, 4] });
weather.ambient("wind", bars(4), bars(8), { gain: 0.3, fade: [4, 5] });
weather.ambient("ocean", bars(8), bars(6), { gain: 0.4, fade: [3, 5] });
weather.ambient("riser", 44, 4, {
  gain: 0.6, fade: [0.3, 0.1], startFreq: 300, endFreq: 9000
});</code></pre></div>
<p>可用类型：<code>rain</code>、<code>wind</code>、<code>ocean</code>、<code>vinyl</code>、<code>stream</code>、<code>fire</code>、<code>room</code>、<code>riser</code>。<code>fade</code> 是秒，可以是数字或 <code>[in, out]</code>。想让循环边界无缝，可以把 <code>fade</code> 设得很小。</p>

<h3>自动化：把一个参数写成一整段形状</h3>
<div class="guide-code"><button class="copy-code" type="button">复制</button><pre><code>// volume / reverb / delay 是乘法器；filter 是 Hz；pan 是 -1..1
strings.automate("filter", [[0, 600], [bb(8), 1800], [bb(13), 3200], [bars(16), 500]]);
strings.automate("volume", [[0, 0.3], [bb(4), 1], [bars(16), 0.1]]);

// 用循环画出经典 sidechain：每个拍点压低，半拍后回来
const pump = [];
for (let beat = 0; beat &lt; bars(16); beat++) {
  pump.push([beat, 0.35], [beat + 0.5, 1]);
}
pad.automate("volume", pump);</code></pre></div>
<p><code>curve</code> 可为 <code>"linear"</code> 或 <code>"step"</code>。同一参数多次调用会覆盖前一条曲线。</p>
`
    },
    {
      id: 'workflow',
      label: '流程',
      title: '混音、MIDI 与渲染',
      subtitle: '把代码变成可交付的声音，同时保留演奏的空间。',
      html: `
<h3>运行与实时改写</h3>
<p>按 <b>Run</b>（或 <kbd>⌘/Ctrl + Enter</kbd>）重新编译。播放中重新运行会从当前位置接着开始；编译失败时保留上一份可播放的版本，错误信息会标在编辑器下方。编辑器的 <b>output</b> 标签页会显示 <code>log()</code> 输出与警告。</p>
<p>顶部的 <b>演奏</b> 按钮会展开键盘：普通乐器显示两八度钢琴键盘，鼓组显示鼓垫，环境轨显示天气按钮。也可以用电脑键盘演奏；若接上 MIDI 键盘，点击底部的 <b>MIDI IN</b> 授权后可直接弹奏当前轨道。</p>

<h3>代码插入</h3>
<p>编辑区上方的快捷按钮会插入一段完整、可编译的新轨道：<code>+ Track</code> 生成电钢轨，<code>+ Beat</code> 生成鼓轨，<code>+ Air</code> 生成环境层，<code>+ Chord</code> 生成和弦轨。插入后按 Run 即可听到，再把音符与参数改成你的。</p>

<h3>混音台</h3>
<p>混音台是<b>演奏层</b>：每条轨道有音量、声像以及 <code>M</code>（静音）/ <code>S</code>（独奏），右侧检查器可调混响、延迟、染色。重新运行代码会更新轨道内容与乐器；对仍然存在的同名轨道，混音台会保留你的推子位置。点击“用代码值重置”或顶部“重置混音”可以回到代码里写的初始值。</p>
<p>混音台、主音量与代码草稿会自动保存在此浏览器的本地存储中。顶部的 <b>WAV</b> 与 <b>MIDI</b> 按钮分别在当前工程上工作。</p>

<h3>渲染 WAV</h3>
<p>WAV 导出使用离线 <code>OfflineAudioContext</code>，按整首编曲（包括混音台设置）离线渲染，并追加一段混响/延迟尾音。默认是 44.1 kHz、16-bit 立体声 PCM；可在弹窗中选 48 kHz。循环区域不会在 WAV 里重复，导出的是完整时间线。</p>

<h3>MIDI 导入与导出</h3>
<p><b>导出</b>：生成 format 1 的 <code>.mid</code>，包含工程标题、速度、拍号、轨道名、Program Change、音符与基础音量/声像 CC。鼓轨使用 MIDI 第 10 通道；轨道名会保留。若轨道数超过 15 条旋律轨，MIDI 通道会循环使用，可能出现 Program 冲突。</p>
<p><b>导入</b>：Rhylead 会按 MIDI 通道与 Program 拆分声部，把速度/拍号带回 <code>project()</code>，将 GM 乐器映射到本机合成器，并把每个音符写进生成的代码。无法识别的鼓音会被跳过。导入会作为新工程替换当前编辑区，并先弹出确认；当前混音与播放位置也会被替换。</p>

<h3>Headless 无界面模式</h3>
<p>Rhylead 不只是一间网页工作室。同一份 score 有两种无界面执行路径，并且都不依赖图形界面或系统音频设备：</p>
<div class="guide-code"><button class="copy-code" type="button">复制</button><pre><code># Node 端：纯软件 DSP 离线渲染，不启动浏览器
node bin/rhylead.js render examples/afterglow.rhyl.js -o afterglow.wav

# 只看编译、事件、自动化与警告
node bin/rhylead.js inspect examples/afterglow.rhyl.js

# MIDI / 分轨 / 批处理
node bin/rhylead.js midi examples/afterglow.rhyl.js -o afterglow.mid
node bin/rhylead.js stems examples/afterglow.rhyl.js -o stems/
node bin/rhylead.js batch examples/*.rhyl.js -o renders/

# 浏览器内精确 Web Audio 离线渲染（无界面页面；可配合 Playwright）
# 打开 headless.html，或从工作室地址加 ?headless=1 自动跳转
const wav = await RhyleadHeadless.renderSource(source, { sampleRate: 44100 });
</code></pre></div>
<p><b>Node CLI</b>（<code>bin/rhylead.js</code> + <code>rhyl-headless.js</code>）是零依赖的软件合成与混音器：读取同一份乐谱，完成乐器渲染、环境层、自动化、混音台、延迟/混响与 WAV 写出；<code>render</code> 支持 <code>--sr</code>、<code>--bits 16|24</code>、<code>--normalize</code>、<code>--tail</code>、<code>--lead</code>、<code>--from</code>、<code>--to</code>、<code>--stems</code> 与 <code>--midi</code>，<code>inspect</code> 支持 <code>--json</code>，<code>stems</code> 支持 <code>--mode dry|full</code>。输出是 16/24-bit 立体声 WAV，可用于 CI、批处理服务器或嵌入到其他工作流。</p>
<p><b>浏览器 headless</b>（<code>headless.html</code> / <code>rhyl-headless-browser.js</code>）使用与当前页面完全相同的 <code>OfflineAudioContext</code> 引擎，适合需要逐样本一致性的验证与自动化截图/导出。它暴露 <code>window.RhyleadHeadless</code>：<code>compile</code>、<code>inspect</code>、<code>defaultMixState</code>、<code>renderScore</code>、<code>renderSource</code>、<code>renderTrack</code>、<code>renderStems</code>、<code>encodeMidi</code>、<code>parseMidi</code>、<code>scoreFromMidi</code>。详见仓库根目录的 <code>HEADLESS.md</code>。</p>
<p>浏览器精确引擎的混响使用卷积脉冲响应；Node 软件引擎使用确定性的算法混响与软件滤波器来近似同一套预设，因此两者在听感上同源，但不承诺逐样本相同。MIDI、自动化、调性、乐器参数与混音语义共享同一份数据模型。</p>

<h3>轨道极限</h3>
<p>一个工程最多 24 条轨道、40,000 个事件；MIDI 导入最多 24 条声部、30,000 个音符；离线渲染上限 20 分钟。实时播放会分块调度声音，避免一次创建整首曲子的节点；离线渲染则按整首时间线构建。</p>

<h3>页面结构</h3>
<p><b>编曲</b>（Arrangement）展示全部轨道与段落，点击音符试听，点击空白处定位，点击轨道名选中。<b>钢琴卷帘</b>（Notes）展示当前轨道；<b>自动化</b>（Automation）显示当前轨道所选参数的曲线。Ctrl/⌘ + 滚轮缩放，Shift + 滚轮横向滚动；时间线可以纵向滚动的情况用滚轮滚动。</p>
`
    },
    {
      id: 'shortcuts',
      label: '快捷键',
      title: '快捷键与手势',
      subtitle: '在代码与声音之间快速切换。',
      html: `
<div class="shortcut-grid">
  <div class="shortcut-row"><kbd>Space</kbd><span>播放 / 暂停（焦点不在输入框时）</span></div>
  <div class="shortcut-row"><kbd>L</kbd><span>开关循环（焦点不在输入框时）</span></div>
  <div class="shortcut-row"><kbd>⌘ / Ctrl + Enter</kbd><span>编译并运行当前乐谱</span></div>
  <div class="shortcut-row"><kbd>⌘ / Ctrl + S</kbd><span>编译并把草稿保存到浏览器本地</span></div>
  <div class="shortcut-row"><kbd>Esc</kbd><span>关闭弹窗 / 返回工作室</span></div>
  <div class="shortcut-row"><kbd>Tab</kbd><span>在编辑器中插入两个空格</span></div>
  <div class="shortcut-row"><kbd>Shift + 滚轮</kbd><span>放大后在时间线上横向滚动</span></div>
  <div class="shortcut-row"><kbd>Ctrl / ⌘ + 滚轮</kbd><span>以时间线为中心缩放</span></div>
</div>

<h3>演奏键盘</h3>
<p>展开“演奏”后，普通轨道显示 25 键、两个八度的键盘；电脑键盘 <kbd>A</kbd> <kbd>W</kbd> <kbd>S</kbd> <kbd>E</kbd> <kbd>D</kbd> <kbd>F</kbd> <kbd>T</kbd> <kbd>G</kbd> <kbd>Y</kbd> <kbd>H</kbd> <kbd>U</kbd> <kbd>J</kbd> <kbd>K</kbd> <kbd>O</kbd> <kbd>L</kbd> <kbd>P</kbd> <kbd>;</kbd> <kbd>'</kbd> 覆盖从 C 开始的 18 个半音。鼓组使用 <kbd>1</kbd>–<kbd>9</kbd>、<kbd>0</kbd> 触发全部十件打击乐，天气轨使用 <kbd>1</kbd>–<kbd>8</kbd>。输入框聚焦时不会触发演奏键；演奏键盘展开时字母键优先用于演奏，关闭键盘后再按 <kbd>L</kbd> 切换循环。</p>

<h3>鼠标</h3>
<div class="shortcut-grid">
  <div class="shortcut-row"><span class="mouse-label">点击</span><span>时间尺或空白时间线：定位播放头</span></div>
  <div class="shortcut-row"><span class="mouse-label">点击</span><span>音符/鼓点/环境层：选中轨道并试听</span></div>
  <div class="shortcut-row"><span class="mouse-label">点击</span><span>编曲视图左侧轨道名：选中轨道</span></div>
  <div class="shortcut-row"><span class="mouse-label">拖动</span><span>推子、声像、发送与主音量</span></div>
  <div class="shortcut-row"><span class="mouse-label">滚轮</span><span>轨道较多时纵向滚动编曲视图</span></div>
</div>

<h3>关于</h3>
<p><b>Rhylead</b> 的名字来自一句宣言：<i>Rhythm and Rhymes Held in Our Own Hands.</i> 节奏与韵文，落在我们自己的手里。代码是笔，时间线是纸，声音是每一次敲击的真实结果。</p>
<p class="guide-fine">语言、合成、混音与渲染都在这个页面里本地完成；不依赖网络字体、采样包或远程服务。工程草稿保存在浏览器本地；需要文件时可用 WAV / MIDI 导出或 headless CLI。</p>
`
    }
  ];

  const api = { tabs: tabs };
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.RhyleadGuide = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
