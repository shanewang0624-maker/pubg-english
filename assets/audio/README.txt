本地音频（可选）。放进来就自动生效，删掉就回落到程序化 Web Audio，不用改代码。

BGM：assets/audio/bgm/<name>.mp3（或 .ogg，循环播放）
  lobby.mp3    选关大厅 / 战前单词卡 / 战利品词库      默认音量 0.28
  run.mp3      跑酷 / 普通开镜 / 密码箱 / 军械库        0.25
  boss.mp3     第 6 关重装机甲 BOSS                    0.28
  victory.mp3  撤离结算（单次播放）                    0.35

SFX：assets/audio/sfx/<name>.mp3（或 .ogg）
  click.mp3   UI 点击 / 切关
  reload.mp3  进入战场 / 装弹出发
  swipe.mp3   切道 / 跳跃 / 滑铲
  coin.mp3    拾取金币
  hit.mp3     撞碎正确箱子 / 破冰充能
  shot.mp3    开镜开火 / 击破弱点
  wrong.mp3   选错 / 受击
  heli.mp3    直升机悬停撤离

说明：
- 场景切换 300ms 交叉淡化；同一首不会重头开始
- 报单词时 BGM 压到 0.07，读完 0.28 秒内回升
- 缺文件只会探一次，不会反复 404
- 音频版权由使用者负责
