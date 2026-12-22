// HTML blocks in memos: the user's (or Lily's) own HTML / CSS / JS, running
// inside the memo.
//
// The code runs in an iframe sandboxed WITHOUT allow-same-origin. That is the
// security boundary: memos can be shared by link and synced, so the code may
// come from someone else, and it must never reach the app's own page,
// IndexedDB or API keys. Do not add allow-same-origin.
//
// Because the frame has no storage of its own, what the page saves is sent to
// the memo with postMessage and kept in the block (lib/htmlAppState.ts):
//   - lily.get / set / remove / all / onChange / today
//   - localStorage (replaced by one backed by the same data)
//   - <input data-save="名前"> (saved without any JS; data-daily = 日ごと)

import { safeJson, type AppStore } from './htmlAppState';

export const APP_SANDBOX = 'allow-scripts allow-forms allow-modals allow-popups allow-popups-to-escape-sandbox';

const CSP = [
  "default-src 'none'",
  "script-src 'unsafe-inline' 'unsafe-eval' https:",
  "style-src 'unsafe-inline' https:",
  'img-src https: data: blob:',
  'media-src https: data: blob:',
  'font-src https: data:',
  'connect-src https:',
  "form-action 'none'",
].join('; ');

const THEME_VARS = [
  '--background', '--foreground', '--primary', '--primary-dark', '--primary-foreground',
  '--accent', '--muted', '--border', '--fg-muted',
];

/** The app's current colors as CSS declarations, so a block matches the memo around it. */
export function currentThemeCss(): string {
  const style = getComputedStyle(document.documentElement);
  return THEME_VARS
    .map(k => [k, style.getPropertyValue(k).trim()])
    .filter(([, v]) => v && !/[<>{};]/.test(v))
    .map(([k, v]) => `${k}:${v}`)
    .join(';');
}

const BASE_CSS = `
*,*::before,*::after{box-sizing:border-box}
body{margin:0;padding:12px;background:var(--background);color:var(--foreground);
font-family:"Noto Sans JP","Hiragino Sans",system-ui,sans-serif;font-size:16px;line-height:1.6;overflow-wrap:anywhere}
button,input,select,textarea{font:inherit;color:inherit}
input[type=checkbox],input[type=radio]{width:20px;height:20px;accent-color:var(--primary);vertical-align:middle}
`;

// Runs inside the frame before the user's code. Written as plain ES5-ish source
// because it is inlined as text. __STORE__ is replaced with the saved data.
const RUNTIME = `(function(){
var store=__STORE__, listeners=[], P=window.parent, has=function(k){return Object.prototype.hasOwnProperty.call(store,k)};
function post(m){P.postMessage(m,'*')}
function pad(n){return (n<10?'0':'')+n}
function today(offset){var d=new Date();d.setDate(d.getDate()+(offset||0));return d.getFullYear()+'-'+pad(d.getMonth()+1)+'-'+pad(d.getDate())}
function live(k){return has(k)&&store[k][0]!==null}
function get(k,fallback){k=String(k);return live(k)?JSON.parse(JSON.stringify(store[k][0])):(fallback===undefined?null:fallback)}
function set(k,v){k=String(k);v=v===undefined?null:JSON.parse(JSON.stringify(v));
  if(JSON.stringify(v)===JSON.stringify(live(k)?store[k][0]:null))return;
  var e=[v,Math.max(Date.now(),has(k)?store[k][1]+1:0)];
  Object.defineProperty(store,k,{value:e,enumerable:true,configurable:true,writable:true});
  post({lilyApp:'save',key:k,entry:e})}
function keys(){return Object.keys(store).filter(live)}
function all(){var o={};keys().forEach(function(k){o[k]=get(k)});return o}
window.lily={get:get,set:set,remove:function(k){set(k,null)},all:all,today:today,
  onChange:function(f){if(typeof f==='function')listeners.push(f)}};

function area(api){var methods={getItem:1,setItem:1,removeItem:1,clear:1,key:1,length:1};
  return new Proxy({},{
    get:function(_,k){if(typeof k!=='string')return undefined;
      if(k==='length')return api.keys().length;return methods[k]?api[k]:(api.getItem(k)===null?undefined:api.getItem(k))},
    set:function(_,k,v){api.setItem(k,v);return true},
    deleteProperty:function(_,k){api.removeItem(k);return true},
    has:function(_,k){return api.getItem(k)!==null},
    ownKeys:function(){return api.keys()},
    getOwnPropertyDescriptor:function(_,k){var v=typeof k==='string'?api.getItem(k):null;
      return v===null?undefined:{value:v,enumerable:true,configurable:true,writable:true}}})}
function storage(ks,read,write){var api={keys:ks,getItem:function(k){return read(String(k))},
  setItem:function(k,v){write(String(k),String(v))},removeItem:function(k){write(String(k),null)},
  clear:function(){ks().forEach(function(k){write(k,null)})},key:function(i){var k=ks()[i];return k===undefined?null:k}};
  return area(api)}
var local=storage(keys,function(k){var v=get(k);return v===null||typeof v==='string'?v:JSON.stringify(v)},set);
var mem=new Map(), session=storage(function(){return Array.from(mem.keys())},
  function(k){return mem.has(k)?mem.get(k):null},function(k,v){v===null?mem.delete(k):mem.set(k,v)});
Object.defineProperty(window,'localStorage',{value:local,configurable:true});
Object.defineProperty(window,'sessionStorage',{value:session,configurable:true});

function keyOf(el){return el.getAttribute('data-save')+(el.hasAttribute('data-daily')?'@'+today():'')}
function restore(el){var k=keyOf(el),v=get(k);
  if(el.type==='checkbox')el.checked=live(k)?!!v:el.defaultChecked;
  else if(el.type==='radio')el.checked=live(k)?v===el.value:el.defaultChecked;
  else if(el.type==='file')return;
  else if(el.tagName==='SELECT'){if(live(k))el.value=v;else el.selectedIndex=Math.max(0,Array.from(el.options).findIndex(function(o){return o.defaultSelected}))}
  else el.value=live(k)?v:el.defaultValue}
var SEL='input[data-save],select[data-save],textarea[data-save]';
function restoreAll(){document.querySelectorAll(SEL).forEach(function(el){if(el!==document.activeElement||el.type==='checkbox'||el.type==='radio')restore(el)})}
function onEdit(e){var el=e.target;if(!el||!el.matches||!el.matches(SEL)||el.type==='file')return;
  if(el.type==='radio'){if(el.checked)set(keyOf(el),el.value)}
  else set(keyOf(el),el.type==='checkbox'?el.checked:el.value)}
document.addEventListener('input',onEdit,true);document.addEventListener('change',onEdit,true);
new MutationObserver(function(list){list.forEach(function(m){m.addedNodes.forEach(function(n){
  if(n.nodeType!==1)return;var sel=n.closest('select[data-save]');if(sel)restore(sel);
  if(n.matches(SEL))restore(n);n.querySelectorAll(SEL).forEach(restore)})})})
  .observe(document,{childList:true,subtree:true});
document.addEventListener('DOMContentLoaded',restoreAll);
var day=today();function rollover(){if(today()!==day){day=today();restoreAll();notify()}}
function notify(){listeners.forEach(function(f){try{f()}catch(e){setTimeout(function(){throw e})}})}
setInterval(rollover,30000);document.addEventListener('visibilitychange',rollover);

window.addEventListener('message',function(e){
  if(e.source!==P||!e.data||e.data.lilyApp!=='store')return;
  e.stopImmediatePropagation();
  var changed=[];Object.keys(e.data.store).forEach(function(k){var n=e.data.store[k];
    if(has(k)&&n[1]<=store[k][1])return;var old=local.getItem(k);
    Object.defineProperty(store,k,{value:n,enumerable:true,configurable:true,writable:true});
    if(local.getItem(k)!==old)changed.push([k,old])});
  if(!changed.length)return;
  restoreAll();notify();
  changed.forEach(function(c){window.dispatchEvent(new StorageEvent('storage',{key:c[0],oldValue:c[1],newValue:local.getItem(c[0])}))})});
window.addEventListener('error',function(e){if(e.message)post({lilyApp:'error',message:String(e.message)})});
window.addEventListener('unhandledrejection',function(e){post({lilyApp:'error',message:String(e.reason&&e.reason.message||e.reason)})});

var last=0;function measure(){if(!document.body)return;
  var h=Math.ceil(Math.max(document.documentElement.getBoundingClientRect().height,document.body.scrollHeight));
  if(h!==last){last=h;post({lilyApp:'height',height:h})}}
document.addEventListener('DOMContentLoaded',function(){measure();
  var ro=new ResizeObserver(measure);ro.observe(document.documentElement);ro.observe(document.body)});
window.addEventListener('load',function(){measure();setTimeout(function(){post({lilyApp:'alive'})},700)});
post({lilyApp:'hello'});
})();`;

/** The full page for the iframe's srcdoc. `code` may be a fragment or a whole document. */
export function buildAppDoc(code: string, store: AppStore, themeCss: string): string {
  const body = code
    .replace(/^\s*<!doctype[^>]*>/i, '')
    // The frame grows to fit its content, so a height measured from the frame
    // (100vh) would make it grow forever. Read vh as that of a 600px screen.
    .replace(/(\d*\.?\d+)[dsl]?vh\b/g, (_m, n: string) => `${Number(n) * 6}px`);
  const runtime = RUNTIME.replace('__STORE__', () => safeJson(store));
  return `<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${CSP}">`
    + `<meta name="viewport" content="width=device-width,initial-scale=1"><base target="_blank">`
    + `<style>:root{${themeCss}}${BASE_CSS}</style><script>${runtime}</script>${body}`;
}

// ── starting points offered by an empty block ──────────────────────────────

const MEDICINE = `<!-- 薬の記録。TIMES を書き換えると項目を変えられます -->
<style>
  .nav { display: flex; align-items: center; justify-content: space-between; margin-bottom: 8px; }
  .nav button { width: 44px; height: 40px; border: 1px solid var(--border); border-radius: 8px; background: none; }
  .nav button:disabled { opacity: .3; }
  .dose { display: flex; align-items: center; gap: 12px; min-height: 48px; padding: 0 12px;
    border: 1px solid var(--border); border-radius: 8px; margin-bottom: 8px; }
  .dose time { margin-left: auto; font-size: 14px; opacity: .7; }
  table { width: 100%; border-collapse: collapse; margin-top: 16px; font-size: 14px; text-align: center; }
  th, td { border: 1px solid var(--border); padding: 4px; font-weight: normal; }
</style>

<div class="nav">
  <button id="prev" aria-label="前の日">‹</button>
  <strong id="date"></strong>
  <button id="next" aria-label="次の日">›</button>
</div>
<div id="doses"></div>
<table id="week"></table>

<script>
  const TIMES = ['朝', '昼', '晩'];
  let offset = 0; // 0 = 今日、-1 = 昨日

  const key = (day, time) => day + ' ' + time;
  const label = day => {
    const d = new Date(day + 'T00:00');
    return (d.getMonth() + 1) + '/' + d.getDate() + '（' + '日月火水木金土'[d.getDay()] + '）';
  };

  function render() {
    const day = lily.today(offset);
    date.textContent = label(day) + (offset === 0 ? ' 今日' : '');
    next.disabled = offset === 0;

    doses.innerHTML = TIMES.map((time, i) => {
      const taken = lily.get(key(day, time));
      return '<label class="dose"><input type="checkbox" data-i="' + i + '"' + (taken ? ' checked' : '') + '>'
        + time + '<time>' + (taken || '') + '</time></label>';
    }).join('');

    let rows = '<tr><th>日付</th>' + TIMES.map(t => '<th>' + t + '</th>').join('') + '</tr>';
    for (let n = 0; n > -7; n--) {
      const d = lily.today(n);
      rows += '<tr><td>' + label(d) + '</td>'
        + TIMES.map(t => '<td>' + (lily.get(key(d, t)) ? '✓' : '') + '</td>').join('') + '</tr>';
    }
    week.innerHTML = rows;
  }

  doses.onchange = e => {
    const k = key(lily.today(offset), TIMES[e.target.dataset.i]);
    const now = new Date();
    if (e.target.checked) {
      // 今日の分は飲んだ時刻も残す
      lily.set(k, offset === 0 ? now.getHours() + ':' + String(now.getMinutes()).padStart(2, '0') : '記録済み');
    } else {
      lily.remove(k);
    }
    render();
  };
  prev.onclick = () => { offset--; render(); };
  next.onclick = () => { offset++; render(); };

  lily.onChange(render); // 他の端末でチェックしたとき・日付が変わったとき
  render();
</script>
`;

const DAILY = `<!-- data-save を付けた入力は自動で保存されます。data-daily を付けると毎日リセットされます -->
<style>
  label { display: flex; align-items: center; gap: 12px; min-height: 44px; border-bottom: 1px solid var(--border); }
  textarea { width: 100%; margin-top: 12px; padding: 8px; border: 1px solid var(--border); border-radius: 8px; background: none; }
</style>

<label><input type="checkbox" data-save="運動" data-daily>運動</label>
<label><input type="checkbox" data-save="読書" data-daily>読書</label>
<label><input type="checkbox" data-save="早寝" data-daily>早寝</label>
<textarea data-save="ひとこと" data-daily rows="2" placeholder="今日のひとこと"></textarea>
`;

export const APP_TEMPLATES = [
  { label: '薬の記録（朝・昼・晩）', code: MEDICINE },
  { label: '毎日のチェック（JSなし）', code: DAILY },
];
