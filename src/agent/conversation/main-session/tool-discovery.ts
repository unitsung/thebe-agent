// The inventory reads are added directly by the session's provider bindings.
const alwaysVisible = new Set([
  "ticket_list",
  "ticket_get",
  "decision_get",
  "session_search",
  "recall",
  "decision_list",
  "app_settings_read",
]);

export function mainToolExposure(name: string) {
  return alwaysVisible.has(name) ? ("direct" as const) : undefined;
}

// An explicit subject can save a discovery round trip. A miss still has tool_search.
// Never interpret these hints as a request to execute an operation.
const hints: [RegExp, string][] = [
  [/歌词|曲库|歌曲|\b(?:lyrics|song|track)\b/i, "music_check"],
  [
    /歌单|推荐.{0,25}(?:歌|音乐)|\b(?:playlist|navidrome)\b/i,
    "navidrome_library",
  ],
  [
    /(?:相册|照片|immich).{0,8}(?:统计|多少|数量)|\bimmich stats\b/i,
    "immich_statistics",
  ],
  [/联网搜索|查官网|查官方文档|\bsearch the web\b/i, "web_search"],
  [/\bmcp\b|接入服务/i, "mcp_connect"],
  [
    /磁盘|存储空间|剩余空间|容量|\b(?:storage|disk|free space)\b/i,
    "storage_space",
  ],
  [
    /大文件|最大.{0,5}文件|\b(?:large|largest|biggest) files?\b/i,
    "files_largest",
  ],
  [
    /列出文件|列出目录|目录下|文件列表|\blist (?:files|directory|folder)\b/i,
    "files_list",
  ],
  [
    /重新评估|重新入队|重新评定|重评|\b(?:requeue|reassess|re-evaluate)\b/i,
    "trigger_requeue",
  ],
  [/退订|(?:取消|停止)[^。！？\n]*订阅|\bunsubscribe\b/i, "thread_unsubscribe"],
  [
    /专家|深入排查|深入诊断|\b(?:expert|diagnostics|log-analyzer|network-prober)\b/i,
    "subagent_ask",
  ],
  [
    /委派|委托|新建工单|创建工单|\b(?:delegate|create a ticket)\b/i,
    "ticket_delegate",
  ],
];

export function mainTurnToolHints(prompt: string): string[] {
  const tools = hints
    .filter(([pattern]) => pattern.test(prompt))
    .map(([, name]) => name);
  if (/工单|工單|\btickets?\b/i.test(prompt)) {
    if (/备注|补充说明|\bnotes?\b/i.test(prompt)) tools.push("ticket_note");
    if (/回复|答复|批准|拒绝|\b(?:reply|answer|approve|deny)\b/i.test(prompt))
      tools.push("ticket_reply");
    if (
      /暂停|恢复|继续|停止|重试|\b(?:pause|resume|stop|retry)\b/i.test(prompt)
    )
      tools.push("ticket_control");
  }
  if (/决策|決策|候选|\b(?:decision|candidate)s?\b/i.test(prompt)) {
    if (
      /接受|采纳|\baccept\b/i.test(prompt) &&
      !/待接受|不.{0,3}接受|do not accept/i.test(prompt)
    )
      tools.push("decision_accept");
    if (/忽略|驳回|清除|\bdismiss\b/i.test(prompt))
      tools.push("decision_dismiss");
    if (/关联|附加|合并|\battach\b/i.test(prompt))
      tools.push("decision_attach");
  }
  if (/\bapp\b|应用|手机端/i.test(prompt)) {
    if (/添加|新增|接入|\badd\b/i.test(prompt)) tools.push("app_service_add");
    if (/打开|跳转|\bopen\b/i.test(prompt)) tools.push("app_open");
    if (
      /设置为|改为|切换|开启|关闭|\b(?:set|change|update|switch)\b/i.test(
        prompt
      )
    )
      tools.push("app_settings_update");
  }
  return tools;
}
