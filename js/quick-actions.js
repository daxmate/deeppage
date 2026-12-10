// ==============================================
// DeepPage — 快捷动作快照归一化
// storage 里的旧快照可能缺 id、label 还带 emoji 前缀：
//   - 缺 id → 图标全部回退成扳手；
//   - 带 emoji → 与自绘 SVG 图标重复。
// 这里在渲染前统一补 id、去 emoji，纯函数且幂等。
// ==============================================

// 前导 emoji / 肤色修饰 / 变体选择符 / 零宽连接符 / 键帽 / 空白
const LEADING_LABEL_EMOJI_RE =
  /^(?:[\p{Extended_Pictographic}\p{Emoji_Modifier}\s]|\uFE0F|\u200D|\u20E3)+/u;

function stripLabelEmoji(label) {
  return String(label == null ? "" : label)
    .replace(LEADING_LABEL_EMOJI_RE, "")
    .trim();
}

function normalizeQuickActions(stored, defaults) {
  const defs = Array.isArray(defaults) ? defaults : [];
  const defLabel = (d) => stripLabelEmoji(d && d.label);
  if (!Array.isArray(stored) || stored.length === 0) {
    return defs.map((d) => ({
      id: (d && d.id) || "custom",
      label: defLabel(d),
      prompt: d && typeof d.prompt === "string" ? d.prompt : "",
      thinking: (d && d.thinking) || "off",
    }));
  }
  return stored.map((action, i) => {
    const src = action && typeof action === "object" ? action : {};
    const label = stripLabelEmoji(src.label);
    const prompt = typeof src.prompt === "string" ? src.prompt : "";
    let id = typeof src.id === "string" ? src.id : "";
    if (!id) {
      // ① label（去 emoji 后）命中默认动作 → 取默认 id
      const matched = defs.find((d) => d && d.id && defLabel(d) && defLabel(d) === label);
      // ② 否则按下标取默认 id；③ 都没有 → custom
      if (matched) id = matched.id;
      else if (defs[i] && defs[i].id) id = defs[i].id;
      else id = "custom";
    }
    let thinking = src.thinking;
    if (!thinking) {
      // 只有「去 emoji 后的 label 与 prompt 都与某个默认动作完全一致」才算未改动 → off；
      // 编辑过 prompt / 自定义动作 → default（跟随全局）。
      const isUntouchedDefault = defs.some(
        (d) =>
          d &&
          defLabel(d) === label &&
          !!label &&
          typeof d.prompt === "string" &&
          d.prompt === prompt
      );
      thinking = isUntouchedDefault ? "off" : "default";
    }
    return { ...src, id, label, prompt, thinking };
  });
}
