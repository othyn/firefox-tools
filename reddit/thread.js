// Copies the open thread as markdown, for pasting into an LLM. Only comments
// already on the page are included; the output says how many that is.
//
// Reads the DOM because Reddit blocks the `.json` endpoint when logged out.
// Attributes and ids checked against live threads on 17 December 2026.
(() => {
  "use strict";

  const ORIGIN = "https://www.reddit.com";
  const SKIP = new Set(["SVG", "BUTTON", "TEMPLATE", "STYLE", "SCRIPT"]);
  const BLOCKS = new Set([
    "P", "DIV", "FIGURE", "PRE", "UL", "OL", "BLOCKQUOTE", "HR", "TABLE",
    "H1", "H2", "H3", "H4", "H5", "H6"
  ]);

  const tagOf = (node) => (node.nodeType === 1 ? node.nodeName.toUpperCase() : "");
  const kids = (node) => [...node.childNodes];
  const absolute = (href) => (URL.canParse(href, ORIGIN) ? new URL(href, ORIGIN).href : href);
  const prefixLines = (text, prefix) => text.replace(/^(?=.)/gm, prefix);

  // A run of backticks longer than any inside `text`, so the text cannot close it.
  const fence = (text, min) =>
    "`".repeat(Math.max(min, ...(text.match(/`+/g) ?? []).map((run) => run.length + 1)));

  // Markers must touch the text they wrap, and Reddit emits `<strong>Create </strong>`.
  function wrap(text, marker) {
    const inner = text.trim();
    return inner ? text.replace(inner, () => marker + inner + marker) : text;
  }

  function inline(node) {
    if (node.nodeType === 3) return node.nodeValue.replace(/\s+/g, " ");
    const tag = tagOf(node);
    if (!tag || SKIP.has(tag)) return "";
    if (tag === "BR") return "\n";
    if (tag === "IMG" || tag === "FACEPLATE-IMG") {
      const src = node.getAttribute("src");
      return src ? `![${node.getAttribute("alt") ?? ""}](${absolute(src)})` : "";
    }
    if (tag === "CODE") {
      const ticks = fence(node.textContent, 1);
      const pad = ticks.length > 1 ? " " : "";
      return ticks + pad + node.textContent + pad + ticks;
    }

    const text = kids(node).map(inline).join("");
    if (tag === "STRONG" || tag === "B") return wrap(text, "**");
    if (tag === "EM" || tag === "I") return wrap(text, "*");
    if (tag === "DEL" || tag === "S") return wrap(text, "~~");
    if (tag === "A") {
      const href = node.getAttribute("href");
      // Reddit turns keywords in comments into links to its own search. The
      // author did not write those, and they are the only root-relative ones.
      if (!href || href.startsWith("/search/")) return text;
      const url = absolute(href);
      // A `#` link, as in AutoModerator notices, goes nowhere once copied.
      if (url.startsWith(`${ORIGIN}/#`)) return text;
      return !text.trim() || text.trim() === url ? url : `[${text.trim()}](${url})`;
    }
    return text;
  }

  function list(node, ordered) {
    const start = Number(node.getAttribute("start")) || 1;
    return kids(node)
      .filter((c) => tagOf(c) === "LI")
      .map((li, i) => {
        const marker = ordered ? `${start + i}. ` : "- ";
        const body = blocks(li).reduce(
          (text, b) => text + (/^(- |\d+\. )/.test(b) ? "\n" : "\n\n") + b
        , "").trim();
        return marker + prefixLines(body, " ".repeat(marker.length)).trimStart();
      })
      .join("\n");
  }

  function table(node) {
    const rows = [];
    (function walk(n) {
      for (const c of kids(n)) tagOf(c) === "TR" ? rows.push(c) : walk(c);
    })({ childNodes: kids(node).filter((c) => tagOf(c)) });
    const lines = rows.map((row) => {
      const cells = kids(row).filter((c) => /^T[HD]$/.test(tagOf(c)));
      return cells.map((c) => inline(c).trim().replace(/\n/g, " ").replace(/\|/g, "\\|"));
    });
    if (!lines.length) return "";
    lines.splice(1, 0, lines[0].map(() => "---"));
    return lines.map((cells) => `| ${cells.join(" | ")} |`).join("\n");
  }

  const hasBlock = (node) =>
    !SKIP.has(tagOf(node)) &&
    (BLOCKS.has(tagOf(node)) || kids(node).some(hasBlock));

  // The node as a list of block strings. Inline siblings between two blocks
  // gather into one paragraph.
  function blocks(node) {
    const out = [];
    let run = "";
    const flush = () => {
      const text = run.replace(/ {2,}/g, " ").replace(/ *\n */g, "\n").trim();
      if (text) out.push(text);
      run = "";
    };
    for (const child of kids(node)) {
      if (!hasBlock(child)) {
        run += inline(child);
        continue;
      }
      flush();
      const tag = tagOf(child);
      if (tag === "PRE") {
        const code = child.textContent.replace(/\n$/, "");
        const ticks = fence(code, 3);
        out.push(`${ticks}\n${code}\n${ticks}`);
      } else if (tag === "UL" || tag === "OL") out.push(list(child, tag === "OL"));
      else if (tag === "BLOCKQUOTE") out.push(blocks(child).join("\n\n").replace(/^/gm, "> "));
      else if (tag === "TABLE") out.push(table(child));
      else if (tag === "HR") out.push("---");
      else if (/^H[1-6]$/.test(tag)) out.push(`${"#".repeat(tag[1])} ${inline(child).trim()}`);
      else out.push(...blocks(child));
    }
    flush();
    return out;
  }

  const toMarkdown = (node) => (node ? blocks(node).filter(Boolean).join("\n\n") : "");

  // "2026-12-03T12:41:27.911000+0000" -> "2026-12-03 12:41 UTC"
  const when = (iso) => (iso ? `${iso.slice(0, 16).replace("T", " ")} UTC` : "date unknown");
  const user = (name) => (name && name !== "[deleted]" ? `u/${name}` : "[deleted]");
  const upvotes = (score) =>
    score == null ? "score hidden" : `${score} upvote${Number(score) === 1 ? "" : "s"}`;

  function formatThread({ post, comments }) {
    const head = [
      `# ${post.title}`,
      [
        `- Subreddit: ${post.subreddit}`,
        `- Author: ${user(post.author)}`,
        `- Posted: ${when(post.created)}`,
        `- Upvotes: ${post.score ?? "hidden"}`,
        `- Comments: ${post.total} (${comments.length} included below)`,
        `- URL: ${post.url}`,
        ...(post.link && post.link !== post.url ? [`- Link: ${post.link}`] : [])
      ].join("\n"),
      ...(post.body ? [post.body] : []),
      "## Comments"
    ];

    // Numbered because one user can comment many times, so a name alone does
    // not identify the parent.
    const labels = new Map(comments.map((c, i) => [c.id, `[${i + 1}] ${user(c.author)}`]));
    const tree = comments.map((c) => {
      const meta = [labels.get(c.id), when(c.created)];
      if (!c.deleted) meta.push(upvotes(c.score));
      if (c.parent) {
        meta.push(`reply to ${labels.get(c.parent) ?? "a comment not on this page"}`);
      }
      const body = c.body || (c.deleted ? "[deleted]" : "[no text]");
      return prefixLines(`- ${meta.join(", ")}\n\n${prefixLines(body, "  ")}`, "  ".repeat(c.depth));
    });

    return [...head, ...tree].join("\n\n") + "\n";
  }

  function readThread() {
    const post = document.querySelector('shreddit-post[view-context="CommentsPage"]');
    if (!post) return null;

    const comments = [...document.querySelectorAll("shreddit-comment")].map((c) => ({
      id: c.getAttribute("thingid"),
      parent: c.getAttribute("parentid"),
      depth: Number(c.getAttribute("depth")) || 0,
      author: c.getAttribute("author"),
      created: c.getAttribute("created"),
      score: c.getAttribute("score"),
      deleted: c.hasAttribute("is-comment-deleted"),
      // By id: replies nest inside their parent, so a descendant query would
      // find a reply's body when the parent's own is missing.
      body: toMarkdown(document.getElementById(`${c.getAttribute("thingid")}-comment-rtjson-content`))
    }));
    const total = post.getAttribute("comment-count") ?? "unknown";

    return {
      count: comments.length,
      total,
      markdown: formatThread({
        post: {
          title: post.getAttribute("post-title"),
          subreddit: post.getAttribute("subreddit-prefixed-name"),
          author: post.getAttribute("author"),
          created: post.getAttribute("created-timestamp"),
          score: post.getAttribute("score"),
          total,
          url: absolute(post.getAttribute("permalink") ?? location.pathname),
          link: absolute(post.getAttribute("content-href") ?? ""),
          body: toMarkdown(post.querySelector('[property="schema:articleBody"]'))
        },
        comments
      })
    };
  }

  if (typeof module !== "undefined") {
    module.exports = { toMarkdown, formatThread };
    return;
  }

  ext.runtime.onMessage.addListener((msg) => {
    if (msg?.type !== "rt:copyThread") return;
    return Promise.resolve(readThread());
  });

  // Outside <body>, so shreddit never re-renders it away. reddit.css decides
  // when it shows, which is what makes client-side navigation need no observer.
  function addButton() {
    const LABEL = "Copy as markdown";
    const btn = document.createElement("button");
    btn.id = "rt-copy-thread";
    btn.type = "button";
    btn.textContent = LABEL;
    btn.setAttribute("aria-live", "polite");
    let reset;
    btn.addEventListener("click", async () => {
      try {
        const thread = readThread();
        await navigator.clipboard.writeText(thread.markdown);
        btn.textContent = `Copied ${thread.count} of ${thread.total} comments`;
      } catch (e) {
        console.error("Firefox Tools: copying the thread failed", e);
        btn.textContent = "Copy failed";
      }
      clearTimeout(reset);
      reset = setTimeout(() => { btn.textContent = LABEL; }, 2000);
    });
    document.documentElement.appendChild(btn);
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", addButton);
  else addButton();
})();
