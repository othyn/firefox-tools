// The one runnable check: `node --test test.js`. No dependencies.
//
// Both functions under test are pure URL predicates that decide whether a
// page load gets redirected, and both have an edge that matters: commentSortUrl's
// "already has a sort" early return is what stops the blocking webRequest
// redirect looping forever, and isBlockedHome's r/all prefix must not swallow
// r/allotments.
const { test } = require("node:test");
const assert = require("node:assert");
const { commentSortUrl, isBlockedHome } = require("./reddit/settings.js");

const POST = "https://www.reddit.com/r/apple/comments/1wdai22/the_hole_punch/";

test("stamps the sort on a bare comment URL", () => {
  assert.strictEqual(commentSortUrl(POST, "top"), POST + "?sort=top");
});

test("leaves an existing sort alone, which is also the redirect loop-breaker", () => {
  assert.strictEqual(commentSortUrl(POST + "?sort=new", "top"), null);
});

test("does nothing when the sort is off", () => {
  assert.strictEqual(commentSortUrl(POST, "off"), null);
  assert.strictEqual(commentSortUrl(POST, ""), null);
  assert.strictEqual(commentSortUrl(POST, undefined), null);
});

test("ignores paths that are not comment pages", () => {
  assert.strictEqual(commentSortUrl("https://www.reddit.com/r/apple/", "top"), null);
});

test("ignores hosts that are not reddit, including lookalikes", () => {
  assert.strictEqual(commentSortUrl("https://example.com/r/a/comments/b/c/", "top"), null);
  assert.strictEqual(commentSortUrl("https://notreddit.com/r/a/comments/b/c/", "top"), null);
  assert.strictEqual(commentSortUrl("https://evil-reddit.com/r/a/comments/b/c/", "top"), null);
});

test("accepts every reddit subdomain and the bare apex", () => {
  for (const host of ["reddit.com", "www.reddit.com", "sh.reddit.com"]) {
    assert.strictEqual(
      commentSortUrl(`https://${host}/r/a/comments/b/c/`, "new"),
      `https://${host}/r/a/comments/b/c/?sort=new`
    );
  }
});

test("preserves other query params and the hash", () => {
  assert.strictEqual(
    commentSortUrl(POST + "?utm_source=x#p94aen8", "qa"),
    POST + "?utm_source=x&sort=qa#p94aen8"
  );
});

test("returns null rather than throwing on an unparseable URL", () => {
  assert.strictEqual(commentSortUrl("not a url", "top"), null);
});

// ---------------------------------------------------------------------------
// isBlockedHome

test("blocks the front page, with or without a trailing slash", () => {
  for (const url of [
    "https://www.reddit.com/",
    "https://www.reddit.com",
    "https://reddit.com/",
    "https://sh.reddit.com/"
  ]) {
    assert.strictEqual(isBlockedHome(url), true, url);
  }
});

test("blocks the front-page feed aliases", () => {
  for (const path of ["/best", "/hot", "/new", "/top/", "/rising"]) {
    assert.strictEqual(isBlockedHome("https://www.reddit.com" + path), true, path);
  }
});

test("blocks r/all and r/popular, including their sort suffixes", () => {
  for (const path of ["/r/all", "/r/all/", "/r/all/top", "/r/popular", "/r/popular/new"]) {
    assert.strictEqual(isBlockedHome("https://www.reddit.com" + path), true, path);
  }
});

test("leaves a subreddit whose name merely starts with all alone", () => {
  assert.strictEqual(isBlockedHome("https://www.reddit.com/r/allotments/"), false);
  assert.strictEqual(isBlockedHome("https://www.reddit.com/r/popularscience/"), false);
});

test("leaves everything that is not a feed alone", () => {
  for (const path of ["/r/apple/", "/user/spez", "/search?q=x", POST.slice("https://www.reddit.com".length)]) {
    assert.strictEqual(isBlockedHome("https://www.reddit.com" + path), false, path);
  }
});

test("ignores non-reddit hosts and unparseable URLs", () => {
  assert.strictEqual(isBlockedHome("https://example.com/"), false);
  assert.strictEqual(isBlockedHome("https://evil-reddit.com/"), false);
  assert.strictEqual(isBlockedHome("not a url"), false);
});

test("matches case-insensitively, the way Reddit routes", () => {
  assert.strictEqual(isBlockedHome("https://www.reddit.com/Hot"), true);
  assert.strictEqual(isBlockedHome("https://www.reddit.com/r/All"), true);
});

// ---------------------------------------------------------------------------
// Reddit: thread to markdown

const { toMarkdown, formatThread } = require("./reddit/thread.js");

// The few DOM properties toMarkdown reads, so the tests need no DOM library.
const el = (nodeName, attrs, ...children) => {
  const childNodes = children.map((c) =>
    typeof c === "string" ? { nodeType: 3, nodeName: "#text", nodeValue: c, textContent: c, childNodes: [] } : c
  );
  return {
    nodeType: 1, nodeName, childNodes,
    textContent: childNodes.map((c) => c.textContent).join(""),
    getAttribute: (k) => attrs?.[k] ?? null
  };
};

test("converts a comment body to markdown", () => {
  const body = el("DIV", {},
    "\n  ",
    el("P", {}, "\n   ", el("STRONG", {}, "Create "), el("CODE", {}, "a.js"), " then\n   read ",
      el("A", { href: "https://example.com/x" }, "this"), "\n  "),
    el("PRE", {}, "one\n\n\n  two\n"),
    el("UL", {},
      el("LI", {}, el("P", {}, "outer"), el("OL", {}, el("LI", {}, "first"), el("LI", {}, "second")))),
    el("BLOCKQUOTE", {}, el("P", {}, "a"), el("P", {}, "b")),
    el("TABLE", {}, el("THEAD", {}, el("TR", {}, el("TH", {}, "h"))), el("TBODY", {}, el("TR", {}, el("TD", {}, "x|y"))))
  );
  assert.strictEqual(toMarkdown(body), [
    "**Create** `a.js` then read [this](https://example.com/x)",
    "```\none\n\n\n  two\n```",
    "- outer\n  1. first\n  2. second",
    "> a\n> \n> b",
    "| h |\n| --- |\n| x\\|y |"
  ].join("\n\n"));
  assert.strictEqual(toMarkdown(null), "");
});

test("drops the search links Reddit adds to keywords, icon included", () => {
  const body = el("P", {}, "Like ", el("SEARCH-TELEMETRY-TRACKER", {},
    el("A", { href: "/search/?q=Bitwarden" }, "Bitwarden", el("SPAN", {}, el("svg", {}, " ")))), ".");
  assert.strictEqual(toMarkdown(body), "Like Bitwarden.");
});

test("keeps the text of a # link and drops the link", () => {
  for (const href of ["#", "/#", "https://www.reddit.com/#"]) {
    const body = el("P", {}, "Announcement ", el("A", { href }, "Read More »"));
    assert.strictEqual(toMarkdown(body), "Announcement Read More »", href);
  }
});

test("formats a thread as a tree that names each parent", () => {
  const at = "2026-12-03T12:41:27.911000+0000";
  const c = (id, parent, depth, author, rest) => ({ id, parent, depth, author, created: at, score: "2", body: "x", ...rest });
  const url = "https://www.reddit.com/r/a/comments/b/c/";
  const md = formatThread({
    post: { title: "T", subreddit: "r/a", author: "op", created: at, score: "5", total: "9", url, link: url, body: "Hello" },
    comments: [
      c("1", null, 0, "ann", { body: "one\n\ntwo" }),
      c("2", "1", 1, "ann", { score: "1" }),
      c("3", "2", 2, "[deleted]", { deleted: true, score: null, body: "" }),
      c("4", "gone", 1, "bob", { score: null })
    ]
  });
  assert.strictEqual(md, `# T

- Subreddit: r/a
- Author: u/op
- Posted: 2026-12-03 12:41 UTC
- Upvotes: 5
- Comments: 9 (4 included below)
- URL: ${url}

Hello

## Comments

- [1] u/ann, 2026-12-03 12:41 UTC, 2 upvotes

  one

  two

  - [2] u/ann, 2026-12-03 12:41 UTC, 1 upvote, reply to [1] u/ann

    x

    - [3] [deleted], 2026-12-03 12:41 UTC, reply to [2] u/ann

      [deleted]

  - [4] u/bob, 2026-12-03 12:41 UTC, score hidden, reply to a comment not on this page

    x
`);
});

// ---------------------------------------------------------------------------
// Script scoping
//
// The background page and the popup each load files from all three areas into
// one shared global scope. Two top-level `const`s of the same name there is a
// SyntaxError that takes down every feature at once, so compiling each context's
// scripts together is the check that the IIFE convention in CLAUDE.md holds.
// Concatenation is a fair proxy: separate <script> elements share the same
// global lexical scope, and redeclaring across them fails identically.

const fs = require("node:fs");
const vm = require("node:vm");
const manifest = require("./manifest.json");

const CONTEXTS = {
  "background page": manifest.background.scripts,
  "popup page": [
    "popup/popup.js",
    "reddit/settings.js",
    "reddit/panel.js",
    "youtube/panel.js",
    "zen/lib/folder-tools.js",
    "zen/panel.js"
  ],
  ...Object.fromEntries(
    manifest.content_scripts.map((cs, i) => [`content script ${i}`, cs.js])
  )
};

for (const [context, files] of Object.entries(CONTEXTS)) {
  test(`${context} scripts share a global scope without colliding`, () => {
    const source = files.map((f) => fs.readFileSync(f, "utf8")).join("\n");
    assert.doesNotThrow(() => new vm.Script(source, { filename: context }));
  });
}

test("the popup loads every script the manifest's contexts rely on", () => {
  const html = fs.readFileSync("popup/popup.html", "utf8");
  const path = require("node:path");
  const srcs = [...html.matchAll(/<script src="([^"]+)"/g)].map((m) =>
    path.posix.normalize(path.posix.join("popup", m[1]))
  );
  assert.deepStrictEqual(srcs, CONTEXTS["popup page"]);
});

test("no background listener claims messages another area owns", () => {
  // An `async` onMessage listener returns a promise for every message, which
  // tells the browser it will answer — including messages belonging to another
  // area of the merged background page. It resolves to undefined immediately,
  // so it beats the listener doing real work and the sender gets nothing.
  for (const file of manifest.background.scripts) {
    const src = fs.readFileSync(file, "utf8");
    assert.doesNotMatch(
      src,
      /onMessage\.addListener\(\s*async\b/,
      `${file}: onMessage listener is async, so it answers every message`
    );
  }
});

// ---------------------------------------------------------------------------
// YouTube: the Watch later button's save
//
// Runs youtube/background.js against a stubbed extension API and a fake Linkding,
// because the one thing that must hold is that an existing bookmark keeps its
// tags: it gains `watch-later` and nothing else changes.

// Runs youtube/background.js in a vm with a stubbed extension API and `fetch`.
function loadBackground(fetch) {
  const store = {
    "ytPlaylistTools.config": { linkdingEnabled: true, linkdingBaseUrl: "https://ld.test", linkdingApiKey: "k" },
    "ytPlaylistTools.linkdingCache": { ids: [], fetchedAt: 1, error: null },
  };
  let onMessage;
  const browser = {
    storage: {
      local: {
        get: async (k) => ({ [k]: store[k] }),
        set: async (o) => Object.assign(store, o),
      },
      onChanged: { addListener() {} },
    },
    permissions: { contains: async () => true, onRemoved: { addListener() {} } },
    runtime: { onMessage: { addListener: (fn) => (onMessage = fn) } },
  };
  vm.runInNewContext(fs.readFileSync("youtube/background.js", "utf8"), { browser, fetch, URL, Date, console });
  // Objects made inside the vm have its prototypes, so compare their JSON shape.
  const plain = (v) => JSON.parse(JSON.stringify(v));
  return { send: async (msg) => plain(await onMessage(msg)), cache: () => plain(store["ytPlaylistTools.linkdingCache"]) };
}

const json = (body, status = 200) => ({ ok: status < 300, status, json: async () => body });

async function watchLater(existing) {
  const calls = [];
  const bg = loadBackground(async (url, init = {}) => {
    calls.push({ url, method: init.method ?? "GET", body: init.body && JSON.parse(init.body) });
    if (url.startsWith("https://www.youtube.com/oembed")) return json({ title: "Original title" });
    if (url.includes("/check/")) return json({ bookmark: existing });
    return json({ id: 9 }, init.method === "POST" ? 201 : 200);
  });
  const reply = await bg.send({ type: "ypt:linkding:watchLater", videoId: "dQw4w9WgXcQ", title: "Page title" });
  return { reply, calls: calls.filter((c) => c.method !== "GET"), store: { "ytPlaylistTools.linkdingCache": bg.cache() } };
}

test("the crawl marks which saved videos carry the watch-later tag", async () => {
  const bg = loadBackground(async (url) =>
    json(url.includes("q=youtube&") ? { count: 2, results: [
      { url: "https://www.youtube.com/watch?v=aaaaaaaaaaa", tag_names: ["video"] },
      { url: "https://www.youtube.com/watch?v=bbbbbbbbbbb", tag_names: ["watch-later"] },
    ] } : { count: 0, results: [] })
  );
  await bg.send({ type: "ypt:linkding:refresh" });
  const cache = bg.cache();
  assert.deepStrictEqual(cache.ids, ["aaaaaaaaaaa", "bbbbbbbbbbb"]);
  assert.deepStrictEqual(cache.wlIds, ["bbbbbbbbbbb"]);
});

test("watch later creates a new bookmark with the original title and only that tag", async () => {
  const { reply, calls, store } = await watchLater(null);
  assert.deepStrictEqual(reply, { ok: true, result: "created" });
  assert.deepStrictEqual(calls, [{
    url: "https://ld.test/api/bookmarks/",
    method: "POST",
    body: { url: "https://www.youtube.com/watch?v=dQw4w9WgXcQ", title: "Original title", tag_names: ["watch-later"] },
  }]);
  assert.deepStrictEqual(store["ytPlaylistTools.linkdingCache"].ids, ["dQw4w9WgXcQ"]);
  assert.deepStrictEqual(store["ytPlaylistTools.linkdingCache"].wlIds, ["dQw4w9WgXcQ"]);
});

test("watch later keeps an existing bookmark's tags and adds the tag", async () => {
  const { reply, calls } = await watchLater({ id: 5, tag_names: ["music", "video"] });
  assert.deepStrictEqual(reply, { ok: true, result: "tagged" });
  assert.deepStrictEqual(calls, [{
    url: "https://ld.test/api/bookmarks/5/", method: "PATCH", body: { tag_names: ["music", "video", "watch-later"] },
  }]);
});

test("watch later writes nothing when the bookmark already has the tag", async () => {
  const { reply, calls } = await watchLater({ id: 5, tag_names: ["watch-later"] });
  assert.deepStrictEqual(reply, { ok: true, result: "already" });
  assert.deepStrictEqual(calls, []);
});
