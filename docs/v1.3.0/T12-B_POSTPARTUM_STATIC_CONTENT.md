# T12-B 产后恢复静态目录

入口位于妈妈健康已有授权页面，独立于体重、排便和补剂的三个标签。当前模块只演示导航、日期定位和目录结构：不显示未审的护理、运动处方、分流正文或媒体，不接触真实健康记录。只在当前打开的视图使用填写的日期或分娩方式；关闭、离开妈妈健康或退出后清空。无日期、无效或未来日期不推断；实际分娩日为 D01，D43 开始周主题，超出 D180 不循环。

## 维护内容

位置：`preview/v1.3.0/formal/t12/content/`，相对于该页面的脚本和预览 HTTP 路径加载，不使用站点根路径。静态预览通过 HTTP(S) 使用；不依赖数据库、健康接口、凭据或客户端持久化。

- `manifest.json`：`schemaVersion`、独立的 `contentVersion`、`releaseStatus`、`productBaseline`，以及固定类型对应的相对文件名。
- 版本包内各文件使用一致的 `schemaVersion`、`contentVersion`，每个条目有不可重用的 `id` 和 `reviewStatus`。关联使用 `refs` 中的类型和 ID，而不是数组位置；重复 ID、跨错类型、悬空引用和混装版本会使整包读取失败。
- `days.json` 承接 D01–D42，连到阶段、菜单、菜谱、活动和依据；`weeks.json` 的 `week:W07`–`week:W26` 覆盖 D43–D180。顺产或剖宫产没有独立参考项时留共通目录。
- `stages.json`、`care-topics.json`、`menus.json`、`recipes.json`、`activities.json`、`warnings.json`、`evidence.json`、`media.json` 分开维护。就医警示使用 `warning:W1`–`warning:W7`，不与周次冲突。依据目录保留索引名称，具体文案和专业审核结论仍从 Space 核对。当前 `media.json` 空，未接入实际视频播放或跳转。
- 内容版本 `0.4.0-b.1` 从 v0.4 目录衔接，仅收录 ID、可用分支、关联与研究索引；研究稿正文留在原评审资料。后续修改内容应另发内容版本，在清单与各文件使用同一版本；应用版本不随文案编辑强制变更。未批准的正文、急救分流和视频不作为正式指导发布。

## PWA 与发布边界

本轮只在 Feature 源预览接入，未改 R3 固定包、壳缓存、账户流程或服务端。旧打包器保持已审核 R3 固定产物，遇到未包含的脚本会在写包前拒绝；R3 回归默认使用历史 R3 的固定源码。旧 R3 Service Worker 对不在白名单的 T12 路径放行，本基础版在线读取且不写 Cache Storage；离线或文件不齐时提示不可读取，不假称有旧内容。正式候选构建、T12 独立完整包离线缓存及发布/回退由 T12-D 单独完成：版本化路径，校验整个内容包再提交清单指针，保留最近批准且未撤回的完整包，回退指向已审核版本。不修改现有 outbox/IndexedDB，不改正式发布分支。

测试：`node --test tests/t12-postpartum-recovery.test.cjs`。用现有妈妈健康及 PWA 相关专项做回归，实际 Android PWA 和临床审核留待后续验收。
