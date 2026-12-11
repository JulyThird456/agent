import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'http'
import { networkInterfaces } from 'os'
import type { AgentEvent, ReplayMessage } from '../shared/types'

interface SseClient {
  res: ServerResponse
}

export interface RemoteHandlers {
  getState: () => { running: boolean; provider: string; model: string; history: ReplayMessage[] }
  send: (prompt: string) => Promise<{ ok: boolean; error?: string }>
  abort: () => void
  permission: (id: string, allow: boolean, always: boolean) => void
}

export function getLanAddresses(): string[] {
  const out: string[] = []
  for (const list of Object.values(networkInterfaces())) {
    for (const ni of list ?? []) {
      if (ni.family === 'IPv4' && !ni.internal) out.push(ni.address)
    }
  }
  return out
}

function json(res: ServerResponse, status: number, body: unknown): void {
  const data = JSON.stringify(body)
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
  res.end(data)
}

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    let data = ''
    req.on('data', (c) => {
      data += c
      if (data.length > 2 * 1024 * 1024) {
        reject(new Error('body too large'))
        req.destroy()
      }
    })
    req.on('end', () => resolve(data))
    req.on('error', reject)
  })
}

const MOBILE_PAGE = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no">
<meta name="theme-color" content="#17191b">
<title>Agent 远程控制</title>
<style>
*{margin:0;padding:0;box-sizing:border-box;-webkit-tap-highlight-color:transparent}
body{font-family:-apple-system,'PingFang SC','Microsoft YaHei',sans-serif;background:#17191b;color:#d4d9dd;height:100dvh;display:flex;flex-direction:column;overflow:hidden}
header{display:flex;align-items:center;justify-content:space-between;padding:12px 14px;background:#212325;border-bottom:1px solid #3a3d40}
header .m{font-size:12px;color:#8b9297;margin-left:8px;flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
#status{font-size:12px;color:#8b9297;white-space:nowrap}
#status.run{color:#9b8df8}
#list{flex:1;overflow-y:auto;padding:14px;display:flex;flex-direction:column;gap:12px}
.item{max-width:92%}
.item.user{align-self:flex-end;background:#2a2d30;border:1px solid #3a3d40;border-radius:14px 14px 4px 14px;padding:9px 12px;font-size:14px;line-height:1.6;white-space:pre-wrap;word-break:break-word}
.item.ast{align-self:flex-start;width:100%;font-size:14px;line-height:1.7;white-space:pre-wrap;word-break:break-word}
.item.sys{align-self:center;font-size:11px;color:#8b9297}
.item.err{align-self:flex-start;color:#e77975;font-size:13px;border:1px solid rgba(231,121,117,.4);border-radius:10px;padding:8px 10px}
.tool{border:1px solid #3a3d40;border-radius:10px;background:#212325;margin:8px 0;font-size:13px}
.tool .h{display:flex;align-items:center;gap:8px;padding:8px 10px;cursor:pointer}
.tool .dot{width:8px;height:8px;border-radius:50%;background:#e6a52a;flex-shrink:0}
.tool.done .dot{background:#43b46a}
.tool.error .dot{background:#e77975}
.tool .n{font-family:monospace;font-size:12.5px;font-weight:600;flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.tool .r{margin-top:6px;padding:8px 10px;border-top:1px solid #3a3d40;font-family:monospace;font-size:11.5px;color:#8b9297;white-space:pre-wrap;word-break:break-all;max-height:140px;overflow-y:auto}
.thinking{display:inline-flex;gap:4px;padding:4px 0}
.thinking i{width:6px;height:6px;border-radius:50%;background:#9b8df8;animation:b 1.2s ease-in-out infinite}
.thinking i:nth-child(2){animation-delay:.15s}
.thinking i:nth-child(3){animation-delay:.3s}
@keyframes b{0%,60%,100%{transform:translateY(0);opacity:.4}30%{transform:translateY(-4px);opacity:1}}
#perm{display:none;margin:0 14px 10px;background:#212325;border:1px solid #7c6cf0;border-radius:12px;padding:12px}
#perm .pn{font-family:monospace;font-size:13px;color:#9b8df8;font-weight:600}
#perm .pi{font-family:monospace;font-size:11px;color:#8b9297;white-space:pre-wrap;word-break:break-all;max-height:90px;overflow-y:auto;margin:6px 0}
#perm .pb{display:flex;gap:8px;justify-content:flex-end}
#perm button{border:none;border-radius:8px;padding:8px 14px;font-size:13px;cursor:pointer}
#perm .deny{background:transparent;border:1px solid rgba(231,121,117,.4);color:#e77975}
#perm .always{background:#2a2d30;border:1px solid #3a3d40;color:#d4d9dd}
#perm .allow{background:#7c6cf0;color:#fff}
#bar{display:flex;gap:8px;padding:10px 12px;background:#212325;border-top:1px solid #3a3d40;align-items:flex-end}
#input{flex:1;background:#2a2d30;border:1px solid #3a3d40;border-radius:12px;padding:10px 12px;font-size:14px;color:#d4d9dd;resize:none;max-height:120px;font-family:inherit}
#send{width:42px;height:42px;border-radius:50%;border:none;background:#7c6cf0;color:#fff;font-size:18px;cursor:pointer;flex-shrink:0}
#send.stop{background:#e77975}
#send:disabled{opacity:.4}
</style>
</head>
<body>
<header>
<b>Agent</b><span class="m" id="model"></span><span id="status">未连接</span>
</header>
<div id="list"></div>
<div id="perm">
<div class="pn" id="permName"></div>
<div class="pi" id="permInput"></div>
<div class="pb">
<button class="deny" onclick="answerPerm(false,false)">拒绝</button>
<button class="always" onclick="answerPerm(true,true)">始终允许</button>
<button class="allow" onclick="answerPerm(true,false)">允许</button>
</div>
</div>
<div id="bar">
<textarea id="input" rows="1" placeholder="发消息控制电脑上的 Agent…"></textarea>
<button id="send" onclick="doSend()">➤</button>
</div>
<script>
var TOKEN = new URLSearchParams(location.search).get('t') || '';
var items = [];
var running = false;
var pendingPerm = null;
var lastStreaming = null;
var es = null;
function $(id){return document.getElementById(id)}
function esc(s){var d=document.createElement('div');d.textContent=String(s==null?'':s);return d.innerHTML}
function api(path, opts){
  opts = opts || {};
  opts.headers = Object.assign({'x-token': TOKEN}, opts.headers || {});
  return fetch(path, opts);
}
function el(cls, text){
  var d = document.createElement('div');
  d.className = cls;
  if (text != null) d.textContent = text;
  return d;
}
function lastItem(){
  return items.length ? items[items.length-1] : null;
}
function ensureStreaming(){
  var li = lastItem();
  if (!li || li.kind !== 'ast' || !li.open) {
    li = {kind:'ast', blocks:[], open:true};
    items.push(li);
  }
  lastStreaming = li;
  return li;
}
function findTool(id){
  for (var i = items.length-1; i >= 0; i--) {
    var it = items[i];
    if (it.kind !== 'ast' || !it.blocks) continue;
    for (var j = it.blocks.length-1; j >= 0; j--) {
      if (it.blocks[j].kind === 'tool' && it.blocks[j].id === id) return it.blocks[j];
    }
  }
  return null;
}
function pretty(v){
  if (v == null) return '';
  try { return typeof v === 'string' ? v : JSON.stringify(v, null, 2); }
  catch(e){ return String(v); }
}
function historyToItems(h){
  var out = [];
  h.forEach(function(t){
    var blocks = [];
    t.content.forEach(function(b){
      if (b.type === 'text') { if (b.text) blocks.push({kind:'text', text:b.text}); }
      else if (b.type === 'tool_use') {
        var tb = {kind:'tool', id:b.id, name:b.name, input:b.input, status:'done', result:''};
        blocks.push(tb);
      } else if (b.type === 'tool_result') {
        for (var k = blocks.length-1; k >= 0; k--) {
          if (blocks[k].kind === 'tool' && blocks[k].id === b.toolUseId) {
            blocks[k].result = b.content;
            blocks[k].status = b.isError ? 'error' : 'done';
            break;
          }
        }
      }
    });
    if (t.role === 'user' && blocks.length && blocks[0].kind === 'text') {
      out.push({kind:'user', text: blocks[0].text});
    } else if (t.role === 'assistant' && blocks.length) {
      out.push({kind:'ast', blocks:blocks, open:false});
    }
  });
  return out;
}
function apply(e){
  var li;
  if (e.type === 'system') { items.push({kind:'sys', text:e.text}); }
  else if (e.type === 'stream-text-start') { ensureStreaming().blocks.push({kind:'text', text:''}); }
  else if (e.type === 'stream-text-delta') {
    li = lastItem();
    if (li && li.blocks) { var b = li.blocks[li.blocks.length-1]; if (b && b.kind === 'text') b.text += e.text; }
  }
  else if (e.type === 'stream-tool-start') { ensureStreaming().blocks.push({kind:'tool', id:e.id, name:e.name, input:'', status:'running', result:''}); }
  else if (e.type === 'stream-tool-delta') {
    li = lastItem();
    if (li && li.blocks) { var t = li.blocks[li.blocks.length-1]; if (t && t.kind === 'tool' && t.status === 'running') t.input += e.partialJson; }
  }
  else if (e.type === 'assistant') {
    li = (lastStreaming && lastStreaming.open) ? lastStreaming : null;
    if (li) {
      li.open = false;
      e.blocks.forEach(function(b){
        if (b.kind === 'tool' && !li.blocks.some(function(x){return x.id === b.id})) {
          li.blocks.push({kind:'tool', id:b.id, name:b.name, input:pretty(b.input), status:'running', result:''});
        }
      });
    } else {
      items.push({kind:'ast', blocks:e.blocks.map(function(b){
        return b.kind === 'text' ? b : {kind:'tool', id:b.id, name:b.name, input:pretty(b.input), status:'running', result:''};
      }), open:false});
    }
    lastStreaming = null;
  }
  else if (e.type === 'tool-result') {
    var t = findTool(e.result.toolUseId);
    if (t) { t.status = e.result.isError ? 'error' : 'done'; t.result = e.result.content; }
  }
  else if (e.type === 'done') { running = false; lastStreaming = null; updateStatus(); }
  else if (e.type === 'error') { items.push({kind:'err', text:e.message}); }
  else if (e.type === 'permission-request') {
    pendingPerm = e;
    $('permName').textContent = e.toolName;
    $('permInput').textContent = pretty(e.input);
    $('perm').style.display = 'block';
  }
  render();
}
function render(){
  var list = $('list');
  list.innerHTML = '';
  items.forEach(function(it){
    if (it.kind === 'user') list.appendChild(el('item user', it.text));
    else if (it.kind === 'sys') list.appendChild(el('item sys', it.text));
    else if (it.kind === 'err') list.appendChild(el('item err', '出错:' + it.text));
    else if (it.kind === 'ast') {
      var wrap = el('item ast');
      it.blocks.forEach(function(b){
        if (b.kind === 'text') { var p = el('ast-text', b.text); wrap.appendChild(p); }
        else {
          var t = el('tool' + (b.status === 'error' ? ' error' : b.status === 'done' ? ' done' : ''));
          var h = el('h');
          h.innerHTML = '<span class="dot"></span><span class="n">' + esc(b.name) + '</span><span>' + (b.status === 'running' ? '执行中' : b.status === 'error' ? '失败' : '完成') + '</span>';
          t.appendChild(h);
          if (b.result) t.appendChild(el('r', b.result.length > 2000 ? b.result.slice(0,2000) + '…' : b.result));
          wrap.appendChild(t);
        }
      });
      list.appendChild(wrap);
    }
  });
  if (running && !(lastStreaming && lastStreaming.open)) {
    var th = document.createElement('div');
    th.innerHTML = '<span class="thinking"><i></i><i></i><i></i></span>';
    list.appendChild(th);
  }
  list.scrollTop = list.scrollHeight;
}
function updateStatus(){
  var s = $('status');
  s.textContent = running ? '运行中' : (es ? '已连接' : '未连接');
  s.className = running ? 'run' : '';
  $('send').textContent = running ? '■' : '➤';
  $('send').className = running ? 'stop' : '';
}
function loadState(){
  return api('/api/state').then(function(r){ return r.json(); }).then(function(st){
    items = historyToItems(st.history || []);
    running = !!st.running;
    $('model').textContent = (st.provider || '') + ' · ' + (st.model || '');
    updateStatus();
    render();
  }).catch(function(){ $('status').textContent = '连接失败'; });
}
function connect(){
  if (es) es.close();
  es = new EventSource('/api/events?t=' + encodeURIComponent(TOKEN));
  es.onmessage = function(m){ try { apply(JSON.parse(m.data)); } catch(e){} };
  es.onopen = function(){ updateStatus(); };
  es.onerror = function(){ es.close(); $('status').textContent = '重连中…'; setTimeout(connect, 4000); };
}
function doSend(){
  var v = $('input').value.trim();
  if (!v || running) return;
  api('/api/send', {method:'POST', headers:{'content-type':'application/json'}, body:JSON.stringify({prompt:v})})
    .then(function(r){ return r.json(); })
    .then(function(res){
      if (!res.ok) { items.push({kind:'err', text:res.error || '发送失败'}); render(); return; }
      items.push({kind:'user', text:v});
      running = true;
      $('input').value = '';
      updateStatus();
      render();
    });
}
function answerPerm(allow, always){
  if (!pendingPerm) return;
  api('/api/permission', {method:'POST', headers:{'content-type':'application/json'}, body:JSON.stringify({id:pendingPerm.id, allow:allow, always:always})})
    .catch(function(){});
  $('perm').style.display = 'none';
  pendingPerm = null;
}
$('input').addEventListener('input', function(){ this.style.height = 'auto'; this.style.height = Math.min(this.scrollHeight, 120) + 'px'; });
loadState().then(connect);
</script>
</body>
</html>`

export class RemoteServer {
  private server: Server | null = null
  private clients = new Set<SseClient>()
  private token = ''
  private port = 8799
  private handlers: RemoteHandlers | null = null
  private historyMirror: ReplayMessage[] = []

  setHandlers(h: RemoteHandlers): void {
    this.handlers = h
  }

  setHistory(h: ReplayMessage[]): void {
    this.historyMirror = h
  }

  getHistory(): ReplayMessage[] {
    return this.historyMirror
  }

  get url(): string | null {
    if (!this.server) return null
    const addr = getLanAddresses()[0] ?? '127.0.0.1'
    return `http://${addr}:${this.port}/?t=${encodeURIComponent(this.token)}`
  }

  start(token: string, port = 8799): void {
    if (this.server) {
      this.token = token
      return
    }
    this.token = token
    this.port = port
    const server = createServer((req, res) => {
      void this.handle(req, res)
    })
    server.on('error', () => {
      if (this.server === server) {
        this.port += 1
        if (this.port > 8802) this.server = null
        else server.listen(this.port, '0.0.0.0')
      }
    })
    this.server = server
    server.listen(this.port, '0.0.0.0')
  }

  stop(): void {
    for (const c of this.clients) {
      try {
        c.res.end()
      } catch {
        /* ignore */
      }
    }
    this.clients.clear()
    this.server?.close()
    this.server = null
  }

  push(e: AgentEvent): void {
    const data = `event: message\ndata: ${JSON.stringify(e)}\n\n`
    for (const c of this.clients) {
      try {
        c.res.write(data)
      } catch {
        this.clients.delete(c)
      }
    }
  }

  private authed(req: IncomingMessage): boolean {
    if (!this.token) return false
    const header = req.headers['x-token']
    if (typeof header === 'string' && header === this.token) return true
    const url = new URL(req.url ?? '/', 'http://localhost')
    return url.searchParams.get('t') === this.token
  }

  private async handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const url = new URL(req.url ?? '/', 'http://localhost')
    const path = url.pathname

    if (path === '/') {
      if (!this.authed(req)) {
        res.writeHead(403, { 'content-type': 'text/plain; charset=utf-8' })
        res.end('无权访问:请使用二维码中的完整链接')
        return
      }
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
      res.end(MOBILE_PAGE)
      return
    }

    if (!this.authed(req)) {
      json(res, 403, { error: 'unauthorized' })
      return
    }

    if (path === '/api/events' && req.method === 'GET') {
      res.writeHead(200, {
        'content-type': 'text/event-stream',
        'cache-control': 'no-cache',
        connection: 'keep-alive'
      })
      res.write(':ok\n\n')
      const client: SseClient = { res }
      this.clients.add(client)
      req.on('close', () => this.clients.delete(client))
      return
    }

    if (path === '/api/state' && req.method === 'GET') {
      const st = this.handlers?.getState() ?? { running: false, provider: '', model: '', history: [] }
      json(res, 200, st)
      return
    }

    if (path === '/api/send' && req.method === 'POST') {
      try {
        const body = JSON.parse(await readBody(req)) as { prompt?: string }
        const prompt = typeof body.prompt === 'string' ? body.prompt.trim() : ''
        if (!prompt) {
          json(res, 400, { ok: false, error: '内容为空' })
          return
        }
        const r = await (this.handlers?.send(prompt) ?? { ok: false, error: '服务未就绪' })
        json(res, 200, r)
      } catch {
        json(res, 400, { ok: false, error: '请求格式错误' })
      }
      return
    }

    if (path === '/api/abort' && req.method === 'POST') {
      this.handlers?.abort()
      json(res, 200, { ok: true })
      return
    }

    if (path === '/api/permission' && req.method === 'POST') {
      try {
        const body = JSON.parse(await readBody(req)) as { id?: string; allow?: boolean; always?: boolean }
        if (typeof body.id === 'string') {
          this.handlers?.permission(body.id, body.allow === true, body.always === true)
        }
        json(res, 200, { ok: true })
      } catch {
        json(res, 400, { ok: false })
      }
      return
    }

    json(res, 404, { error: 'not found' })
  }
}

export const remote = new RemoteServer()
