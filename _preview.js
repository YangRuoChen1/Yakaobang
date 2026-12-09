const http = require('http'), fs = require('fs'), path = require('path');
const mime = { '.html':'text/html;charset=utf-8', '.js':'application/javascript', '.css':'text/css', '.json':'application/json', '.png':'image/png', '.woff2':'font/woff2' };
http.createServer((req, res) => {
  const u = decodeURIComponent(req.url.split('?')[0]);
  const f = path.join(process.cwd(), u === '/' ? 'index.html' : u);
  if (fs.existsSync(f) && fs.statSync(f).isFile()) {
    res.writeHead(200, { 'Content-Type': mime[path.extname(f)] || 'application/octet-stream' });
    fs.createReadStream(f).pipe(res);
  } else { res.writeHead(404); res.end('Not Found'); }
}).listen(8765, () => console.log('本地测试地址已就绪，请用浏览器打开: http://localhost:8765  (按 Ctrl+C 关闭)'));
