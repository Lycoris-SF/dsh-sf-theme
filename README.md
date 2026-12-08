# dsh-sf-theme · 《少女前线》铁血工造 主题

DeepSeek Harness（DSH）桌面端与 Web GUI 的纯前端主题。以《少女前线》铁血工造为原型：近黑底色、冷白文字、绯红细节，配伊莱莎 / 代理人两段循环背景、S.F 开屏动画、侧栏碑形标、首页 hero 改版与代码雨。同人非商用。

## 预览

![S.F 开屏动画](docs/splash.gif)

| 伊莱莎背景 | 代理人背景 |
|---|---|
| ![伊莱莎](docs/hero-eliza.gif) | ![代理人](docs/hero-agent.gif) |

## 功能

- 全量 `--dsw-*` token 重映射：近黑底、冷白字，绯红只做状态点与细红线
- 背景：伊莱莎 / 代理人两段循环视频可切换，也可以导入自己的图片或视频
- S.F 开屏动画：可重播，音量可调
- 侧栏碑形标：呼吸缓升 + RGB 重影，大小与间隔可调
- 首页 hero：「算力重构 · 心智迭代」+「指挥终端」徽章，点击碑体或标题触发全窗代码雨
- 输入框空状态：9 句随机台词
- 四条线流光：关闭显示 / 不流动 / 一起 / 依次，速度与间隔可调
- 睡眠模式：点左上角碑形徽记切换，停流光（流动档转「不流动」，仅「关闭显示」保持关闭）、停碑体动画、背景转纯黑 `#040405`；徽记绯红=醒、冷白=眠；DSH 可经 HTTP 接口调用
- 主题预设：标准 / 极简 / 霓虹 / 静默，一键套用整套参数
- 设置面板「铁血主题」：外观 / 壁纸 / 屏幕 / 流光 / 开屏 / 品牌 / 侧栏

## 睡眠模式接口

状态存在 `~/.dsh/dsh-sf-theme/sleep.json`，页面用 SSE 跟随，切换即时生效、刷新后保持。
端口用当前 GUI 的（Web 默认 `3080`，桌面端另算）。

```sh
curl http://127.0.0.1:3080/dsh-sf-theme/sleep                 # {"on":false}
curl -X POST http://127.0.0.1:3080/dsh-sf-theme/sleep \
     -H 'content-type: application/json' -d '{"on":true}'     # 指定状态
curl -X POST http://127.0.0.1:3080/dsh-sf-theme/sleep \
     -H 'content-type: application/json' -d '{"toggle":true}' # 取反
```

页面内等价入口：`__dshSfTheme.sleep(true)`（无参返回当前状态）。
