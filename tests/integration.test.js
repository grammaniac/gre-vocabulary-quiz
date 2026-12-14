const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { execFileSync } = require("node:child_process");

const root = path.join(__dirname, "..");
const read = (file) => fs.readFileSync(path.join(root, file), "utf8");

test("loads all v9 assets in grading dependency order", () => {
  const html = read("index.html");
  const expected = [
    "css/app.css?v=16",
    "js/vocab-data.js?v=16",
    "js/ko-grading-data.js?v=16",
    "js/grader.js?v=16",
    "js/app.js?v=16"
  ];
  for (const asset of expected) assert.match(html, new RegExp(asset.replace("?", "\\?")));
  const scripts = expected.slice(1).map((asset) => html.indexOf(asset));
  assert.deepEqual(scripts, [...scripts].sort((a, b) => a - b));
});

test("service worker caches both grading scripts under gv-v16", () => {
  const sw = read("sw.js");
  assert.match(sw, /CACHE_VERSION = "gv-v16"/);
  assert.match(sw, /"\.\/js\/ko-grading-data\.js\?v=16"/);
  assert.match(sw, /"\.\/js\/grader\.js\?v=16"/);
});

test("service worker precaches the exact versioned asset request keys", () => {
  const sw = read("sw.js");
  for (const asset of [
    "css/app.css?v=16",
    "js/vocab-data.js?v=16",
    "js/ko-grading-data.js?v=16",
    "js/grader.js?v=16",
    "js/app.js?v=16"
  ]) {
    assert.match(sw, new RegExp(`"\\./${asset.replace("?", "\\?")}"`));
  }
});

test("service worker deletes only stale gv caches", () => {
  const sw = read("sw.js");
  assert.match(sw, /keys\.filter\(\(k\)\s*=>\s*k\.startsWith\("gv-"\)\s*&&\s*k\s*!==\s*CACHE_VERSION\)/);
});

test("starting every session resets the quiz graded guard", () => {
  const app = read("js/app.js");
  const startSession = app.match(/function startSession\([\s\S]*?\n\}/)?.[0] || "";
  assert.match(startSession, /session\._graded\s*=\s*false/);
});

test("app delegates with C-N and corpus terms and renders all method tags", () => {
  const app = read("js/app.js");
  assert.match(app, /KoGrader\.checkAnswer\([\s\S]*?\{ cn: w\.cn, knownTerms: KNOWN_KO_TERMS \}/);
  assert.match(app, /variant[\s\S]*?표현 차이 ✓/);
  assert.match(app, /synonym[\s\S]*?유의어 ✓/);
  assert.match(app, /typo[\s\S]*?오타 인정 ✓/);
  assert.doesNotMatch(app, /const SYN_GROUPS/);
});

test("method tags have distinct variant, synonym, and typo styles", () => {
  const css = read("css/app.css");
  assert.match(css, /\.rv-tag\.variant/);
  assert.match(css, /\.rv-tag\.syn/);
  assert.match(css, /\.rv-tag\.typo/);
});

test("CommonJS grader loads its grading data without global setup", () => {
  const output = execFileSync(process.execPath, ["-e", [
    "const grader = require('./js/grader.js');",
    "process.stdout.write(grader.checkAnswer('완고한', '완강한').method);"
  ].join("\n")], { cwd: root, encoding: "utf8" });
  assert.equal(output, "synonym");
});
test("multiple-choice distractors never share a Korean meaning with the answer", () => {
  const app = read("js/app.js");
  const pick = (name) => app.match(new RegExp(`function ${name}\\([\\s\\S]*?\\n\\}`))?.[0] || "";
  assert.ok(pick("pickDistractors") && pick("meaningUnits"));
  const VOCAB = new Function(read("js/vocab-data.js").replace(/^\s*(const|let|var)\s+VOCAB/m, "var VOCAB") + ";return VOCAB;")();
  const KoGrader = require("../js/grader.js");
  const run = new Function("VOCAB", "KoGrader", `
    const shuffle = (arr) => { const a = [...arr]; for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
    const meaningText = (w) => w.meaning.replace(/<br>/g, " / ");
    const BY_DAY = {}; VOCAB.forEach((w) => { (BY_DAY[w.ch] = BY_DAY[w.ch] || []).push(w); });
    const MEANING_UNITS = new Map();
    ${pick("meaningUnits")}
    ${pick("pickDistractors")}
    const bad = [];
    for (let round = 0; round < 20; round++) for (const w of VOCAB) {
      const opts = [w, ...pickDistractors(w)];
      if (opts.length !== 4) bad.push(w.word + ": " + opts.length + " options");
      for (let i = 0; i < 4; i++) for (let j = i + 1; j < 4; j++) {
        const a = meaningUnits(opts[i]);
        if ([...meaningUnits(opts[j])].some((u) => a.has(u))) bad.push(opts[i].word + " / " + opts[j].word);
      }
    }
    return bad;`);
  assert.deepEqual(run(VOCAB, KoGrader).slice(0, 5), []);
});
