# T12-C2 饮食菜单与菜谱详情

内容包 `0.4.0-c.2` 沿用 v0.4 的 14 组可换配餐（早餐、午餐、晚餐、可选加餐）和 20 道家常菜。日卡按自身已有的 M/R 引用，不按分娩方式更换菜单；已在菜单里的当日菜谱不另列。研究预览可从日卡进当天菜单，手动换菜单或独立浏览全部菜谱，返回保留已选日期和分娩方式，不保存到账号或浏览器存储。第 43 天起仍为原续期目录，并可手选配餐，不将前 42 天轮换冒充续期处方。

- `menus.json`：`householdExample.meals` 中保留四餐槽位、菜谱 ID 及搭配；与已有 `refs.recipes` 双向核对。
- `recipes.json`：`householdRecipe` 保存菜名、参考食材用量、可操作步骤、估时、烹饪提醒与替换。原有 E-D 营养与食安链接是参考背景，不是特定菜品的医学功效证据。菜单关联从已有 ID 反查，不另存一套反向表。
- 全部阅读内容只在「研究稿预览」中展示，继续为 `research_only`。家常份量是示例，不是营养处方，不宣传催乳、排毒或促进伤口愈合；能否正常进食、过敏和特殊饮食仍服从医嘱。
- `media.json` 是唯一视频入口，当前真实清单为空。不填占位或未经核验的链接。后续每条写唯一 ID、`kind: recipe_video`、`refs.recipes`（恰好一个菜谱）、`title`、安全 HTTPS `url`、`source`、`applicability`、`notes`。仅 `reviewStatus: approved`、`releaseStatus: released`、`linkStatus: valid` 同时满足且 `checkedOn <= 当地当天 <= validUntil` 时显示。日期格式为 YYYY-MM-DD。确认失效后把 `linkStatus` 标为 `invalid` 或撤回放行；过期自动隐藏。不会自动探测外部视频平台；外链被平台提前删改时需通过内容文件更新。无视频不渲染整段，文字菜谱仍完整。
- 快速检查：`node --test tests/t12-postpartum-recovery.test.cjs`。本轮无后端、账号或生产数据变更；完整康复、续期正文、独立内容缓存/回退和正式发布不在本轮。
