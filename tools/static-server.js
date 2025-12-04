const http = require('http');
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..', 'public');
const port = process.env.PORT || 8080;

const mime = {
  '.html':'text/html', '.js':'application/javascript', '.css':'text/css', '.png':'image/png', '.jpg':'image/jpeg', '.svg':'image/svg+xml' 
};

const server = http.createServer((req,res)=>{
  let urlPath = req.url.split('?')[0];
  if (urlPath === '/') urlPath = '/index.html';
  const fp = path.join(root, decodeURIComponent(urlPath));
  if (!fp.startsWith(root)) { res.writeHead(403); res.end('Forbidden'); return; }
  fs.stat(fp, (err, st)=>{
    if (err || !st.isFile()) { res.writeHead(404); res.end('Not found'); return; }
    const ext = path.extname(fp).toLowerCase();
    res.writeHead(200, { 'Content-Type': mime[ext] || 'application/octet-stream' });
    fs.createReadStream(fp).pipe(res);
  });
});

server.listen(port, ()=>{
  console.log('Static server serving', root, 'on port', port);
});

process.on('SIGINT', ()=>{ server.close(()=>process.exit(0)); });
