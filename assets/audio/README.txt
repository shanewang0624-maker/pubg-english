本地音频。放进来就自动生效，删掉就回落到程序化 Web Audio，不用改代码。

================================================================
当前内置音频全部由 tools/gen_audio.py 程序化合成（加法合成 + FFT 带通
+ 包络），无采样、无第三方素材，可直接商用。想换真素材，用同名文件
覆盖即可，代码不用动。
================================================================

BGM：assets/audio/bgm/<name>.mp3（或 .ogg，循环播放）
  lobby.mp3    选关大厅 / 战前单词卡 / 战利品词库   0.28  150bpm  38.4s  450KB（硬派 techno）
  run.mp3      跑酷 / 普通开镜 / 密码箱 / 军械库     0.25  152bpm  38.0s  445KB
  boss.mp3     第 6 关重装机甲 BOSS                 0.28  162bpm  35.6s  417KB
  victory.mp3  撤离结算（单次播放）                 0.35    —      5.9s   69KB

单词发音（英式 RP，en-GB-SoniaNeural，edge-tts 生成）：
  <word>.mp3        常速版，rate -10%，-14 LUFS
  <word>_slow.mp3   慢速跟读版，rate -25%，-14 LUFS（原生录制，不走变速）
  共 24 个词 x 2 = 48 个文件，统一 44.1kHz / 128kbps 单声道，
  首 60ms / 尾 80ms 静音缓冲，防微信与 iOS 吞掉首尾辅音。
  换了发音包要把 audio.js 里的 WORD_VER 加一（当前 uk1），否则手机会吃旧缓存。

SFX：assets/audio/sfx/<name>.mp3（或 .ogg）
  click.mp3   UI 点击 / 切关                0.18s
  reload.mp3  进入战场 / 装弹出发            0.81s
  swipe.mp3   切道 / 跳跃 / 滑铲             0.39s
  coin.mp3    拾取金币                      0.55s
  hit.mp3     撞碎正确箱子 / 破冰充能        0.47s
  shot.mp3    开镜开火 / 击破弱点            1.20s
  wrong.mp3   选错 / 受击                   0.42s
  heli.mp3    直升机悬停撤离                2.95s

规格：44.1kHz / 立体声 / MP3 96kbps CBR，12 个文件合计约 1.6MB。

说明：
- 场景切换 300ms 交叉淡化；同一首不会重头开始
- 报单词时 BGM 压到 0.03，并按单词实际时长压住（1.5~1.8s），读完 0.4s 回升
- 单词发音统一 +9dB 提到约 -12 LUFS（峰值 -2.8dB），比 BGM 高 10dB 以上
- 缺文件只会探一次，不会反复 404
- 人声「HEY」是共振峰合成的群体喊声（声门脉冲 + /e/→/i/ 共振峰滑移），
  不是真人采样；想更粗可以调 vocal_hey 的 voices / 饱和量
- 重生成：python tools/gen_audio.py（需 numpy + ffmpeg 带 mp3 编码器）
- 试听全部：浏览器直接打开 assets/audio/_audition.html
