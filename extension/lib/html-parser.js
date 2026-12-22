// Lightweight HTML tag/attribute scanner that runs identically in Service Workers (no DOMParser) and windows.
const ENTITIES = { "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": '"', "&#39;": "'", "&apos;": "'" };
const decodeEntities = (s) => s.replace(/&(amp|lt|gt|quot|#39|apos);/gi, (m) => ENTITIES[m.toLowerCase()] || m);

function parseAttrs(attrText) {
  const attrs = {};
  const re = /([a-zA-Z_:][a-zA-Z0-9_.:-]*)\s*(?:=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
  let m;
  while ((m = re.exec(attrText)) !== null) {
    const key = m[1].toLowerCase();
    const val = m[2] ?? m[3] ?? m[4] ?? "";
    attrs[key] = decodeEntities(val);
  }
  return attrs;
}

/**
 * Extract the exact structural elements needed for the 21 HTML + HTML-RT features.
 */
export function parseHtmlSummary(html) {
  const anchors = [];
  const resources = [];
  const metaScriptLink = [];
  const linkIcons = [];
  const forms = [];
  const scriptBodies = [];
  let hasIframeOrFrame = false;
  let titleText = "";

  const src = String(html || "");
  // Extract <title>...</title>
  const titleMatch = /<title\b[^>]*>([\s\S]*?)<\/title>/i.exec(src);
  if (titleMatch) {
    titleText = decodeEntities(titleMatch[1].replace(/<[^>]*>/g, "")).trim();
  }

  // Extract <script>...</script> bodies
  const scriptRe = /<script\b[^>]*>([\s\S]*?)<\/script>/gi;
  let sm;
  while ((sm = scriptRe.exec(src)) !== null) {
    const body = sm[1].trim();
    if (body) scriptBodies.push(body);
  }

  // Extract <form ...>...</form> blocks to check img-only-in-form accurately
  const formBlockRe = /<form\b([^>]*)>([\s\S]*?)<\/form>/gi;
  const matchedFormStarts = new Set();
  let fm;
  while ((fm = formBlockRe.exec(src)) !== null) {
    matchedFormStarts.add(fm.index);
    const attrs = parseAttrs(fm[1]);
    const inner = fm[2];
    const hasImg = /<img\b/i.test(inner);
    const textContent = inner
      .replace(/<script\b[\s\S]*?<\/script>/gi, "")
      .replace(/<style\b[\s\S]*?<\/style>/gi, "")
      .replace(/<[^>]+>/g, "")
      .trim();
    forms.push({
      action: (attrs.action || "").trim(),
      imagesOnly: hasImg && textContent.length === 0,
    });
  }

  // Single pass over opening tags of interest
  const tagRe = /<(a|img|script|link|audio|video|embed|source|iframe|frame|meta|form)\b([^>]*?)>/gi;
  let tm;
  while ((tm = tagRe.exec(src)) !== null) {
    const tag = tm[1].toLowerCase();
    const attrs = parseAttrs(tm[2]);

    if (tag === "a") {
      anchors.push((attrs.href || "").trim());
    } else if (tag === "iframe" || tag === "frame") {
      hasIframeOrFrame = true;
      if (tag === "iframe" && attrs.src) resources.push(attrs.src.trim());
    } else if (tag === "img" || tag === "audio" || tag === "video" || tag === "embed" || tag === "source") {
      if (attrs.src) resources.push(attrs.src.trim());
    } else if (tag === "script") {
      if (attrs.src) resources.push(attrs.src.trim());
      const v = attrs.src || attrs.href || attrs.content || "";
      if (v && (v.startsWith("http") || v.startsWith("//") || v.startsWith("/"))) {
        metaScriptLink.push(v);
      }
    } else if (tag === "link") {
      if (attrs.href) resources.push(attrs.href.trim());
      const v = attrs.src || attrs.href || attrs.content || "";
      if (v && (v.startsWith("http") || v.startsWith("//") || v.startsWith("/"))) {
        metaScriptLink.push(v);
      }
      if (attrs.rel && attrs.rel.toLowerCase().includes("icon") && attrs.href) {
        linkIcons.push(attrs.href.trim());
      }
    } else if (tag === "meta") {
      const v = attrs.src || attrs.href || attrs.content || "";
      if (v && (v.startsWith("http") || v.startsWith("//") || v.startsWith("/"))) {
        metaScriptLink.push(v);
      }
    } else if (tag === "form" && !matchedFormStarts.has(tm.index)) {
      forms.push({ action: (attrs.action || "").trim(), imagesOnly: false });
    }
  }

  return {
    anchors,
    resources,
    metaScriptLink,
    iconHref: linkIcons[0] || "",
    forms,
    scriptsText: scriptBodies.join(" ").toLowerCase(),
    hasIframeOrFrame,
    hasTitle: titleText.length > 0,
  };
}
