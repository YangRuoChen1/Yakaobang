const fs = require("fs");
const path = require("path");

const rootDir = path.resolve(__dirname, "..");
const srcHtmlPath = path.join(rootDir, "index.html");
const wwwDir = path.join(rootDir, "www");
const outHtmlPath = path.join(wwwDir, "index.html");
const babelPath = path.join(rootDir, "vendor", "babel.min.js");

if (!fs.existsSync(srcHtmlPath)) throw new Error("Missing index.html");
if (!fs.existsSync(babelPath)) throw new Error("Missing vendor/babel.min.js");
fs.mkdirSync(wwwDir, { recursive: true });

const Babel = require(babelPath);
const html = fs.readFileSync(srcHtmlPath, "utf8");

const babelTagRe = /<script type="text\/babel">([\s\S]*?)<\/script>/;
const match = html.match(babelTagRe);
if (!match) {
  throw new Error('Could not find <script type="text/babel"> in index.html');
}

const t0 = Date.now();
const compiled = Babel.transform(match[1], {
  presets: ["react"],
  filename: "index.html",
  comments: false,
  compact: true
}).code;

// Verify compiled plain JS parses cleanly
new Function(compiled);

// Replace JSX block with precompiled plain JS (avoid String.replace $-pattern issues via function replacer)
let outHtml = html.replace(babelTagRe, () => `<script>\n${compiled}\n</script>`);

// Remove the 2.98 MB runtime babel.min.js script tag from the packaged shell
outHtml = outHtml.replace(/\s*<script src="\.\/vendor\/babel\.min\.js"><\/script>\s*/i, "\n");

fs.writeFileSync(outHtmlPath, outHtml, "utf8");

const wwwBabel = path.join(wwwDir, "vendor", "babel.min.js");
if (fs.existsSync(wwwBabel)) {
  fs.unlinkSync(wwwBabel);
}

console.log(
  `PRECOMPILE_OK elapsedMs=${Date.now() - t0} rawChars=${match[1].length} compiledChars=${compiled.length} savedBabelBytes=2983904`
);
