// 真實Chrome執行UserManager與adminApi；Firebase Auth與HTTP資料使用隔離fixture，不連正式站。
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const { spawn } = require('node:child_process');
const { webpack } = require('next/dist/compiled/webpack/webpack');
const root = path.resolve(__dirname, '..');
const detailFixture=require('./order-detail.fixture.cjs');
const temp = fs.mkdtempSync('/private/tmp/lotus-ah-passenger-number-');
const write = (name, body) => { const file = path.join(temp, name); fs.writeFileSync(file, body); return file; };
const config = write('auth.js', `
const listeners = new Set();
export const db = {};
export const auth = { currentUser: { uid: 'test-admin', getIdToken: async () => 'fixture-token' } };
auth.onAuthStateChanged = callback => {
  const emit = user => callback(user && {...user, email:user.email || 'fixture@example.test',photoURL:'/fixture-avatar.svg'});
  listeners.add(emit);
  const timer = setTimeout(() => emit(auth.currentUser), 20);
  return () => { clearTimeout(timer); listeners.delete(emit); };
};
auth.signOut = async () => window.changeUser(null);
export const googleProvider = {};
export async function signInWithPopup() {
  window.changeUser('popup-user', window.popupEmail);
  return {user: auth.currentUser};
}
export function onAuthStateChanged(_auth, callback) { listeners.add(callback); queueMicrotask(() => callback(auth.currentUser)); return () => listeners.delete(callback); }
window.changeUser = (uid, email = 'fixture@example.test') => { auth.currentUser = uid ? { uid, email, getIdToken: async () => 'fixture-token' } : null; listeners.forEach(fn => fn(auth.currentUser)); };
`);
const unusedScreen = write('unused-screen.js', 'export default function Screen(){return null}');
const shellAliases = Object.fromEntries(['QueueAreaManager','HintAreaManager','MaintenanceManager','AdminManager']
  .map(name => ['../components/' + name, unusedScreen]));
const loader = write('loader.cjs', `const ts=require(${JSON.stringify(require.resolve('typescript'))});module.exports=function(source){return ts.transpileModule(source,{compilerOptions:{target:ts.ScriptTarget.ES2020,module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX,esModuleInterop:true},fileName:this.resourcePath}).outputText}`);
const entry = write('entry.js', `import {startSystemLog,logScreen} from ${JSON.stringify(path.join(root,'src/lib/systemLogs/client.ts'))}; import React from 'react'; import {createRoot} from 'react-dom/client'; import Manager from ${JSON.stringify(path.join(root,'src/components/UserManager.tsx'))}; import Orders from ${JSON.stringify(path.join(root,'src/components/OrderManager.tsx'))}; import Drivers from ${JSON.stringify(path.join(root,'src/components/DriverManager.tsx'))}; import DispatchMap from ${JSON.stringify(path.join(root,'src/components/DispatchMap.tsx'))}; import Workspace from ${JSON.stringify(path.join(root,'src/app/page.tsx'))}; const view=createRoot(document.getElementById('root')); window.showDutyMap=()=>view.render(React.createElement(DispatchMap,{apiKey:''})); window.showWorkspace=()=>view.render(React.createElement(Workspace)); const createLog=window.LotusSystemLog.create; window.LotusSystemLog.create=o=>createLog({...o,intervalMs:20,uploadIntervalMs:0,minUploadMs:0,priorityDelayMs:0});startSystemLog();window.showView=which=>{logScreen(which);view.render(React.createElement(which==='orders'?Orders:which==='drivers'?Drivers:Manager))}; window.showView('users');`);
const store = write('firestore.js', `
export const collection=(_db,name)=>({name});
window.orderListeners=new Map();window.orderReadFailures=new Set();
const orderSnapshot=id=>{const data=window.fixture.orders.find(d=>d.id===id)?.data;return {id,exists:()=>!!data,data:()=>data,metadata:{fromCache:false}}};
window.emitOrder=id=>{for(const listener of window.orderListeners.get(id)||[])listener.emit()};
window.captureOrder=id=>{const snap=orderSnapshot(id),callbacks=[...(window.orderListeners.get(id)||[])].map(l=>l.callback);return ()=>callbacks.forEach(fn=>fn(snap))};
export const onSnapshot=(ref,...args)=>{
 const [callback,error]=typeof args[0]==='function'?args:args.slice(1);
 let active=true;
 if(ref.path?.startsWith('orders/')){
  const listener={callback,emit:()=>{if(active){if(window.orderReadFailures.has(ref.id))error({code:'permission-denied'});else callback(orderSnapshot(ref.id))}}};
  const listeners=window.orderListeners.get(ref.id)||new Set();listeners.add(listener);window.orderListeners.set(ref.id,listeners);queueMicrotask(listener.emit);
  return()=>{active=false;listeners.delete(listener);if(!listeners.size)window.orderListeners.delete(ref.id)};
 }
 const emit=()=>{if(active)callback({metadata:{fromCache:false},forEach:fn=>(window.fixture[ref.name]||[]).forEach(d=>fn({id:d.id,data:()=>d.data}))})};if(ref.name==='orders')window.reemitOrders=emit;if(ref.name==='users')window.reemitUsers=emit;if(ref.name==='drivers')window.reemitDrivers=emit;queueMicrotask(emit);return()=>{active=false}
};
export const getDoc=async ref=>{
 if(ref.path==='admins/guest@example.test')return {exists:()=>false};
 if(ref.path==='admins/fixture@example.test')return {exists:()=>true,data:()=>({name:'測試管理員'})};
 throw Error('Unexpected document read: '+ref.path);
};
export const Timestamp={now:()=>({toDate:()=>new Date()}),fromDate:v=>v};
export const addDoc=()=>{throw Error('Unexpected write')};export const deleteDoc=addDoc;
export async function runTransaction(_db,action){
 await action({
   get:async ref=>({exists:()=>window.fixture.drivers.some(d=>d.id===ref.id)}),
   set:(ref,data)=>{
     if(window.fixture.drivers.some(d=>d.id===ref.id))throw Error('Unexpected overwrite');
     window.fixture.drivers.push({id:ref.id,data});window.reemitDrivers();
   }
 });
}
export const updateDoc=async(ref,fields)=>{
 if(!window.driverEdits || ref.path!=='drivers/c')throw Error('Unexpected update');
 window.driverEdits.push(fields);
 Object.assign(window.fixture.drivers.find(d=>d.id==='c').data,fields);window.reemitDrivers();
};
export const doc=(_db,...parts)=>({path:parts.join('/'),id:parts.at(-1)});export const serverTimestamp=()=>null;
`);
const fixture = `
window.archiveWrites=[];window.archiveUncertain=false;window.archiveStale=false;window.archiveHold=false;window.archiveVersion={seconds:123,nanoseconds:456};window.cancelWrites=[];window.cancelUncertain=false;window.cancelStale=false;window.cancelHold=false;window.cancelApplied=new Set();window.countReads=[];window.countOffset=0;window.countsFailure=false;window.holdCounts=false;window.heldCounts=[];
window.confirm=()=>false;window.alerts=[];window.alert=m=>alerts.push(m);window.statusWrites=[];window.statusUncertain=false;window.uploadedLogs=[];window.fetch=async(url,init)=>{
 if(String(url).endsWith('/webAdmin')){
  const body=JSON.parse(init.body);
  if(body.action==='COUPONS')return {ok:true,json:async()=>({items:[{id:'demo',title:'測試券',type:1,status:'active',discountAmount:50}],after:null})};
  if(body.action==='COUPON_LEDGER')return {ok:true,json:async()=>({items:[{id:'coupon1',name:'測試券',amount:50,driverId:'cab',driverName:'司機',carPlate:'AB-123',redeemedAt:1,settledAt:2,readableId:'123456',orderId:'order1',passengerName:'乘客',passengerId:'p',passengerNumber:'654098',batchId:'batch'}],driver:{id:'cab',name:'司機',carPlate:'AB-123'},after:null})};
  if(body.action==='SYSTEM_CANCEL_ORDER'){
    cancelWrites.push(body);
    if(cancelHold)await new Promise(r=>window.releaseCancel=r);
    if(cancelStale)return {ok:false,status:409,json:async()=>({error:'訂單已更新，請重新整理後再操作',code:'STALE_OPERATION'})};
    const duplicate=cancelApplied.has(body.operationId);cancelApplied.add(body.operationId);
    const order=fixture.orders.find(o=>o.id===body.orderId);if(order){order.data.status='CANCELLED_BY_SYSTEM';reemitOrders();}
    if(cancelUncertain)return {ok:false,status:503,json:async()=>({error:'操作結果待確認'})};
    return {ok:true,status:200,json:async()=>({status:'CANCELLED_BY_SYSTEM',duplicate})};
  }
  if(body.action==='USERS')return {ok:true,status:200,json:async()=>({items:fixture.users.filter(u=>u.id===body.userId).map(u=>({id:u.id,accountStatus:u.data.accountStatus,version:archiveVersion}))})};
  if(body.action==='DELETE_MEMBER'){
    archiveWrites.push(body);
    if(archiveHold)await new Promise(r=>window.releaseArchive=r);
    if(archiveStale)return {ok:false,status:409,json:async()=>({error:'會員資料已更新，請重新整理後再操作。'})};
    fixture.users.find(u=>u.id===body.userId).data.accountStatus='DELETED';reemitUsers();
    if(archiveUncertain)return {ok:false,status:503,json:async()=>({error:'封存結果待確認'})};
    return {ok:true,status:200,json:async()=>({deleted:true,userId:body.userId})};
  }
  if(body.action==='SET_DRIVER_STATUS'){
    const driver=fixture.drivers.find(d=>d.id===body.driverId);
    if(driver.data.accountStatus!==body.expectedStatus)throw Error('Wrong expected status');
    driver.data.accountStatus=body.accountStatus;reemitDrivers();
    return {ok:true,status:200,json:async()=>({accountStatus:body.accountStatus})};
  }
  if(body.action==='SET_MEMBER_STATUS'){
    statusWrites.push(body);if(statusUncertain)return {ok:false,status:503,json:async()=>({error:'操作結果待確認'})};
    fixture.users.find(u=>u.id===body.userId).data.accountStatus=body.accountStatus;reemitUsers();
    return {ok:true,status:200,json:async()=>({accountStatus:body.accountStatus})};
  }
  if(body.action!=='PASSENGER_COUNTS')throw Error('Unexpected action');
  if(init.headers.Authorization!=='Bearer fixture-token')throw Error('Missing token');
  countReads.push(body);
  if(countsFailure)return {ok:false,status:503,json:async()=>({error:'統計暫時無法讀取'})};
  const result={items:body.userIds.map(id=>({userId:id,counts:id==='MEMBER-private-2'?null:id==='MEMBER-private-3'?{completedTripCount:11,cancelAfterAcceptCount:7,noShowCount:0}:id==='MEMBER-private-4'?{completedTripCount:1,cancelAfterAcceptCount:2,noShowCount:10}:{completedTripCount:id==='MEMBER-private-1'?0:20+countOffset,cancelAfterAcceptCount:id==='MEMBER-private-1'?0:5,noShowCount:id==='MEMBER-private-1'?0:1}}))};
  if(holdCounts)await new Promise(resolve=>heldCounts.push(resolve));
  return {ok:true,status:200,json:async()=>result};
 }
if(String(url).endsWith('/uploadSystemLogs')){const b=JSON.parse(init.body);window.uploadedLogs.push(b);return {ok:true,json:async()=>({batchId:b.batchId,accepted:b.events.length})}}throw Error('Unexpected network')};
const numbers=['000123','123456','0123456','00001234',null];
window.fixture={users:numbers.map((number,i)=>({id:'MEMBER-private-'+i,data:{passengerName:'乘客'+i,passengerNumber:number,tripStatus:'IDLE',accountStatus:'ACTIVE',createdAt:{toDate:()=>new Date('2026-11-13T00:00:00Z')},updatedAt:{toDate:()=>new Date('2026-11-13T00:00:00Z')}}})),drivers:[],orders:numbers.map((_,i)=>({id:'order-private-'+i,data:{userId:'MEMBER-private-'+i,passengerId:'MEMBER-private-'+i,passengerName:'乘客'+i,readableId:'8'+String(i).padStart(5,'0'),status:'COMPLETED',isScheduled:i===1,isElderlyCare:i===1,couponId:i===1?'coupon-1':'',pickupLocation:i===0?{lat:23.991,lng:121.601}:undefined,destination:i===1?{lat:24.01,lng:121.62}:i===2?{lat:91,lng:121}:i===3?{lat:24,lng:'121'}:undefined,driverName:i===0?'測試司機':'',carPlate:i===0?'TEA-5596':'',startAddress:i===0?'花蓮縣花蓮市富裕二街30-1號':'花蓮',endAddress:i===0?'':'花蓮縣新城鄉北埔路415-1號',createdAt:{toDate:()=>new Date('2026-11-13T00:00:00Z')},updatedAt:{toDate:()=>new Date('2026-11-13T00:00:00Z')}}}))};
`;
(async () => {
  await new Promise((resolve,reject)=>webpack({mode:'production',plugins:[new webpack.DefinePlugin({'process.env.NEXT_PUBLIC_GOOGLE_MAPS_API_KEY':JSON.stringify('fixture-maps-key')})],entry,output:{path:temp,filename:'bundle.js'},
    resolve:{extensions:['.tsx','.ts','.js'],modules:[path.join(root,'node_modules'),'node_modules'],alias:{...shellAliases,'../firebase/config':config,'../../firebase/config':config,'firebase/auth':config,'firebase/firestore':store}},
    module:{rules:[{test:/\.tsx?$/,use:loader}]},optimization:{minimize:false}},(err,stats)=>err?reject(err):stats.hasErrors()?reject(Error(stats.toString({all:false,errors:true}))):resolve()));
  const cssFile = fs.readdirSync(path.join(root,'.next/static/chunks')).find(f=>f.endsWith('.css'));
  const server = http.createServer((req,res)=>{
    if(req.url==='/bundle.js'){res.setHeader('Content-Type','text/javascript');res.end(fs.readFileSync(path.join(temp,'bundle.js')));}
    else if(req.url==='/style.css'){res.setHeader('Content-Type','text/css');res.end(fs.readFileSync(path.join(root,'.next/static/chunks',cssFile)));}
    else if(req.url==='/passenger-avatar-default.svg'||req.url==='/fixture-avatar.svg'){res.setHeader('Content-Type','image/svg+xml');res.end(fs.readFileSync(path.join(root,'public/passenger-avatar-default.svg')));}
    else if(req.url==='/missing-avatar.png'){res.statusCode=404;res.end();}
    else if(req.url.startsWith('/passenger-order/')){
      const name=req.url.split('?')[0],file=path.join(root,'public',name);
      if(!file.startsWith(path.join(root,'public/passenger-order/'))||!fs.existsSync(file)){res.statusCode=404;res.end();return;}
      res.setHeader('Content-Type',name.endsWith('.css')?'text/css':name.endsWith('.js')?'text/javascript':'text/html');
      res.end(name.endsWith('/google-maps.js')?detailFixture.maps:fs.readFileSync(file));
    }
    else {res.setHeader('Content-Type','text/html');res.end('<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><link rel="stylesheet" href="/style.css"><div id="root" style="padding:24px"></div><script>'+fixture+detailFixture.api+'</script><script src="/bundle.js"></script>');}
  });
  await new Promise(r=>server.listen(0,'127.0.0.1',r));
  const profile=path.join(temp,'chrome');fs.mkdirSync(profile);
  let chrome, ws;
  let serial=0;const waiting=new Map(),errors=[];
  async function connectChrome() {
    chrome=spawn('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',['--headless=new','--no-first-run','--no-default-browser-check','--remote-debugging-port=0',`--user-data-dir=${profile}`,'about:blank'],{stdio:'ignore'});
    const portFile=path.join(profile,'DevToolsActivePort');
    for(let i=0;i<100&&!fs.existsSync(portFile);i++)await new Promise(r=>setTimeout(r,100));
    const port=fs.readFileSync(portFile,'utf8').split('\n')[0];
    const tabs=await(await fetch(`http://127.0.0.1:${port}/json`)).json();
    ws=new WebSocket(tabs.find(t=>t.type==='page').webSocketDebuggerUrl);await new Promise((resolve,reject)=>{ws.onopen=resolve;ws.onerror=reject;});
    ws.onmessage=event=>{const m=JSON.parse(event.data);if(m.id){const p=waiting.get(m.id);waiting.delete(m.id);m.error?p.reject(m.error):p.resolve(m.result);}else if(m.method==='Runtime.exceptionThrown')errors.push(m.params.exceptionDetails);};
  }
  try {
    await connectChrome();
    const send=(method,params={})=>new Promise((resolve,reject)=>{const id=++serial;waiting.set(id,{resolve,reject});ws.send(JSON.stringify({id,method,params}));});
    const run=async expression=>{const r=await send('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true}).catch(error=>{throw Error(JSON.stringify(error)+' expression: '+expression)});assert.equal(r.exceptionDetails,undefined,JSON.stringify(r.exceptionDetails));return r.result.value;};
    const wait=async expression=>{for(let i=0;i<250;i++){if(await run(expression))return;await new Promise(r=>setTimeout(r,30));}console.error('fixture runtime errors',errors);console.error('fixture diagnostics',await run(`({errors:document.body.innerText,frame:document.querySelector('iframe')?.contentDocument?.body.innerText,reads:window.adminReads,statusWrites:window.statusWrites,alerts:window.alerts})`));assert.fail(expression);};
    const click=label=>run(`[...document.querySelectorAll('button')].find(b=>b.textContent===${JSON.stringify(label)}).click()`);
    const fill=async(selector,value)=>{await run(`(()=>{const el=document.querySelector(${JSON.stringify(selector)});Object.getOwnPropertyDescriptor(el instanceof HTMLSelectElement?HTMLSelectElement.prototype:el instanceof HTMLTextAreaElement?HTMLTextAreaElement.prototype:HTMLInputElement.prototype,'value').set.call(el,${JSON.stringify(value)});el.dispatchEvent(new Event('input',{bubbles:true}));el.dispatchEvent(new Event('change',{bubbles:true}));})()`);};
    await send('Runtime.enable');await send('Page.enable');
    await send('Emulation.setDeviceMetricsOverride',{width:1440,height:1000,deviceScaleFactor:1,mobile:false});
    await send('Emulation.setTimezoneOverride',{timezoneId:'America/Los_Angeles'});
    await send('Page.navigate',{url:`http://127.0.0.1:${server.address().port}`});
    await wait(`document.querySelectorAll('tbody tr').length===5`);
    assert.equal(await run(`document.querySelector('[data-syslog="users.filter.ACTIVE"]').getAttribute('aria-pressed')`),'true');
    await run(`fixture.users[1].data.accountStatus='BANNED';fixture.users[2].data.accountStatus='DELETED';fixture.users[3].data.accountStatus='UNKNOWN';reemitUsers()`);
    await wait(`document.querySelectorAll('tbody tr').length===2`);
    const accountCases=[['ACTIVE','啟用 (2)',2,'rgb(102, 178, 146)'],['BANNED','停用 (1)',1,'rgb(214, 179, 92)'],['DELETED','封存 (1)',1,'rgb(196, 123, 139)'],['ALL','全部 (5)',5,'rgb(129, 147, 171)']];
    for(const [status,label,count,color] of accountCases){
      await run(`document.querySelector('[data-syslog="users.filter.${status}"]').click()`);
      await wait(`document.querySelectorAll('tbody tr').length===${count}`);
      assert.equal(await run(`document.querySelector('[data-syslog="users.filter.${status}"]').textContent`),label);
      await wait(`document.querySelector('[data-syslog="users.filter.${status}"]').getAttribute('aria-pressed')==='true' && getComputedStyle(document.querySelector('[data-syslog="users.filter.${status}"]')).backgroundColor===${JSON.stringify(color)}`);
    }
    await fill('.search-input','乘客2');await wait(`document.querySelectorAll('tbody tr').length===1`);
    assert.equal(await run(`document.querySelector('[data-syslog="users.filter.ALL"]').textContent`),'全部 (5)');
    await run(`document.querySelector('[data-syslog="users.filter.ACTIVE"]').click()`);
    await wait(`document.body.innerText.includes('找不到符合篩選條件的乘客')`);
    await run(`document.querySelector('[data-syslog="users.filter.DELETED"]').click()`);
    await wait(`document.querySelectorAll('tbody tr').length===1`);
    await fill('.search-input','');
    await run(`fixture.users.forEach(u=>u.data.accountStatus='ACTIVE');reemitUsers()`);
    await run(`document.querySelector('[data-syslog="users.filter.ACTIVE"]').click()`);
    await wait(`document.querySelectorAll('tbody tr').length===5`);
    assert.equal(await run(`!!document.querySelector('[data-syslog="users.currentOrder.filter"]')`),false);
    assert.equal(await run(`document.querySelector('.search-wrapper').getBoundingClientRect().top>=document.querySelector('.order-status-toolbar').getBoundingClientRect().bottom`),true);
    console.log('PASS: 乘客分類預設啟用、四類筆數與共用配色、未知值歸全部、分類與搜尋交集、獨立搜尋列。');
    // 缺值、空白、無效型別及載入失敗皆顯示本機預設頭像；新網址可恢復。
    await run(`fixture.users.forEach((u,i)=>{u.data.pictureUrl=[undefined,'','  ',42,'/missing-avatar.png'][i]});reemitUsers()`);
    await wait(`[...document.querySelectorAll('.passenger-identity img')].every(i=>i.getAttribute('src')==='/passenger-avatar-default.svg'&&i.complete&&i.naturalWidth>0)`);
    await run(`fixture.users[4].data.pictureUrl='/fixture-avatar.svg';reemitUsers()`);
    await wait(`document.querySelector('img[alt="乘客4"]')?.getAttribute('src')==='/fixture-avatar.svg'&&document.querySelector('img[alt="乘客4"]').naturalWidth>0`);
    await run(`fixture.users[4].data.pictureUrl='';reemitUsers()`);
    await wait(`document.querySelector('img[alt="乘客4"]')?.getAttribute('src')==='/passenger-avatar-default.svg'`);
    console.log('PASS: 乘客頭像缺值／空白／無效型別／404轉本機SVG，有效新網址恢復，清空後回預設圖。');
    for (const size of ['100', '20', '50', '10']) {
      await fill('[aria-label="每頁顯示筆數"]', size);
      await wait(`document.querySelector('[aria-label="每頁顯示筆數"]')?.value==='${size}'`);
      assert.equal(await run(`document.querySelectorAll('.list-pagination button:disabled').length`), 2);
    }
    assert.equal(await run(`document.querySelector('tbody').textContent.includes('MEMBER-private')`),false);
    assert.equal(await run(`document.querySelector('tbody').textContent.includes('000123')`),true);
    assert.equal(await run(`document.querySelector('tbody').textContent.includes('—')`),true);
    for(const [query,expected] of [
      ['000123',['000123','00001234']],
      ['123456',['123456','0123456']],
      ['0123456',['0123456']],
      ['00001234',['00001234']],
      ['123',['000123','123456','0123456','00001234']],
      ['  456  ',['123456','0123456']],
      ['999',[]],
    ]) {
      await fill('input.search-input',query);await wait(`document.querySelectorAll('tbody tr').length===${expected.length}`);
      assert.deepEqual(await run(`[...document.querySelectorAll('tbody tr .passenger-number')].map(el=>el.textContent.trim()).sort()`),expected.sort());
    }
    console.log('PASS: 乘客編號部分搜尋、重疊編號全部命中、前導零與六七八碼、空白修剪、無匹配。');
    await fill('input.search-input','MEMBER-private');await wait(`document.querySelectorAll('tbody tr').length===0`);
    await fill('input.search-input','');await wait(`document.querySelectorAll('tbody tr').length===5`);
    await wait(`document.querySelector('tbody tr .passenger-count')?.textContent==='20'`);
    assert.deepEqual(await run(`[...document.querySelectorAll('thead th')].map(el=>el.innerText.replaceAll('\\n','').trim())`),['乘客姓名/編號','當前訂單','完成搭乘/棄單/未出現','註冊時間最近登入','登入次數','帳號狀態','操作']);
    assert.deepEqual(await run(`[...document.querySelectorAll('tbody tr')].slice(0,3).map(r=>[...r.querySelectorAll('.passenger-count')].map(c=>c.textContent))`),[['20','5','1'],['0','0','0'],['—','—','—']]);
    assert.equal(await run(`document.querySelector('tbody').innerText.includes('2026/11/13 08:00:00')`),true);
    assert.equal(await run(`document.body.innerText.includes('聯絡電話')||document.body.innerText.includes('棄單次數')`),false);
    const verifyColumnSort = async (scope, key, selector, numeric) => {
      const readCells = () => run(`[...document.querySelectorAll('tbody tr')].map(row=>row.querySelector('${selector}').textContent.trim())`);
      const original = await readCells();
      const known = original.filter(value=>value!=='—').sort((a,b)=>numeric?Number(a)-Number(b):a.localeCompare(b));
      assert.ok(new Set(known).size>=2,key);
      const missing = original.filter(value=>value==='—');
      const button = `[data-syslog="${scope}.sort.${key}"]`;
      for (const [icon,expected] of [['up',known],['down',[...known].reverse()]]) {
        await run(`document.querySelector('${button}').click()`);
        await wait(`!!document.querySelector('${button} .lucide-chevron-${icon}')`);
        assert.deepEqual(await readCells(),[...expected,...missing],key+' '+icon);
        assert.equal(await run(`document.querySelectorAll('thead svg').length`),1);
      }
    };
    await run(`fixture.users.forEach(({data},i)=>{
      if(i!==2) {
        data.loginCount=[10,2,0,0,8][i];
        data.lastLoginAt={toDate:()=>new Date(Date.UTC(2026,10,20-i))};
        data.createdAt={toDate:()=>new Date(Date.UTC(2026,10,13+i))};
      }
    });reemitUsers()`);
    await wait(`document.querySelector('tbody .passenger-count')?.textContent==='20'`);
    for (const [index,key] of ['completedTripCount','cancelAfterAcceptCount','noShowCount'].entries())
      await verifyColumnSort('users',key,'.trip-count-values span:nth-child('+(index+1)+')',true);
    const verifyLoginSorts = async scope => {
      await verifyColumnSort(scope,'createdAt','.account-times span:first-child',false);
      await verifyColumnSort(scope,'lastLoginAt','.account-times span:last-child',false);
      await verifyColumnSort(scope,'loginCount','td:nth-last-child(3)',true);
    };
    await verifyLoginSorts('users');
    await run(`document.querySelector('[data-syslog="users.sort.name"]').click()`);
    await fill('input.search-input','0999000000');await wait(`document.querySelectorAll('tbody tr').length===0`);
    await fill('input.search-input','');await wait(`document.querySelectorAll('tbody tr').length===5`);
    await run(`document.querySelector('[data-syslog="users.sort.number"]').click()`);
    await wait(`document.querySelector('tbody .passenger-number').textContent==='—'`);
    await run(`document.querySelector('[data-syslog="users.sort.name"]').click()`);
    await wait(`document.querySelector('tbody .passenger-name').textContent==='乘客0'`);
    // Only explicit current links are read; existing historical orders never become current.
    assert.deepEqual(await run(`[...document.querySelectorAll('.passenger-current-order')].map(el=>el.textContent.trim())`),['—','—','—','—','—']);
    assert.equal(await run(`orderListeners.size`),0);
    await run(`window.savedOrderData=fixture.orders.map(o=>({...o.data}));fixture.users[0].data.currentOrderId='order-private-0';fixture.users[1].data.currentOrderId='order-private-1';fixture.orders[0].data.status='DRIVER_CANCELLED';fixture.orders[1].data.status='ACCEPTED';reemitUsers()`);
    await wait(`document.querySelectorAll('.passenger-current-order .order-status').length===2`);
    await run(`document.getAnimations().forEach(a=>a.finish())`);
    fs.writeFileSync(path.join(temp,'users-current-order.png'),Buffer.from((await send('Page.captureScreenshot',{format:'png'})).data,'base64'));
    await send('Emulation.setDeviceMetricsOverride',{width:390,height:900,deviceScaleFactor:1,mobile:true});
    await run(`document.querySelector('.admin-table-container').scrollLeft=document.querySelector('.passenger-current-order').offsetLeft-document.querySelector('tbody td').offsetLeft`);
    fs.writeFileSync(path.join(temp,'users-current-order-390.png'),Buffer.from((await send('Page.captureScreenshot',{format:'png'})).data,'base64'));
    await run(`document.querySelector('.admin-table-container').scrollLeft=0`);
    await send('Emulation.setDeviceMetricsOverride',{width:1440,height:1000,deviceScaleFactor:1,mobile:false});

    const cases=[['PENDING',null,'等待派車','waiting'],['MATCHING',null,'媒合中','waiting'],['FAILED_MATCH',null,'媒合失敗／待乘客決定','waiting'],['DRIVER_CANCELLED',null,'司機中止服務／待乘客決定','waiting'],['NO_SHOW',null,'乘客未出現／待乘客決定','waiting'],['ACCEPTED',null,'前往上車地點','serving'],['ARRIVED',null,'已抵達','serving'],['IN_PROGRESS',null,'載客中','serving'],['SCHEDULED','OPEN','預約待承接','waiting'],['SCHEDULED','CLAIMED','預約已承接','serving'],['SCHEDULED','CONFIRMED','預約已確認','serving']];
    for(const [status,reservationState,label,group] of cases){
      await run(`fixture.orders[0].data.status=${JSON.stringify(status)};fixture.orders[0].data.reservationState=${JSON.stringify(reservationState)};emitOrder('order-private-0')`);
      await wait(`document.querySelector('.passenger-current-order').textContent.trim()===${JSON.stringify(label)}`);
      assert.equal(await run(`document.querySelector('.passenger-current-order .order-status').classList.contains('order-tone-${group}')`),true);
      assert.equal(await run(`getComputedStyle(document.querySelector('.passenger-current-order .order-status')).borderColor`),group==='serving'?'rgb(102, 178, 146)':'rgb(214, 179, 92)');
    }
    await run(`fixture.orders[0].data.status='NO_SHOW';emitOrder('order-private-0')`);
    await wait(`document.querySelector('.passenger-current-order').textContent.trim()==='乘客未出現／待乘客決定'`);
    assert.equal(await run(`document.querySelectorAll('tbody tr').length`),5);
    await run(`document.querySelector('[data-syslog="users.sort.currentOrder"]').click()`);
    await wait(`!!document.querySelector('[data-syslog="users.sort.currentOrder"] svg')`);
    const labels=await run(`[...document.querySelectorAll('.passenger-current-order')].map(el=>el.textContent.trim())`);
    assert.deepEqual(labels,await run(`[...document.querySelectorAll('.passenger-current-order')].map(el=>el.textContent.trim()).sort((a,b)=>a.localeCompare(b))`));
    await run(`document.querySelector('[data-syslog="users.sort.name"]').click()`);
    await wait(`document.querySelector('.passenger-name').textContent==='乘客0'`);
    for(const status of ['COMPLETED','CANCELLED_BY_USER']){
      await run(`fixture.orders[0].data.status='${status}';emitOrder('order-private-0')`);
      await wait(`document.querySelector('.passenger-current-order').textContent.trim()==='—'`);
      assert.equal(await run(`document.querySelectorAll('.passenger-current-order .order-tone-closed').length`),0);
    }
    await run(`fixture.orders[0].data.status='OTHER_STATUS';emitOrder('order-private-0')`);
    await wait(`document.querySelector('.passenger-current-order').textContent.includes('訂單狀態待確認')`);
    await run(`fixture.orders[0].data.status='ACCEPTED';fixture.orders[0].data.userId='another-member';emitOrder('order-private-0')`);
    await wait(`document.querySelector('.passenger-current-order').textContent.includes('訂單狀態待確認')`);
    await run(`fixture.orders[0].data.userId='MEMBER-private-0';orderReadFailures.add('order-private-0');emitOrder('order-private-0')`);
    await wait(`document.querySelector('[role="alert"]')?.textContent.includes('當前訂單讀取失敗')`);
    assert.equal(await run(`document.querySelector('.passenger-current-order').textContent.trim()`),'讀取失敗');
    await run(`orderReadFailures.clear();document.querySelector('[data-syslog="users.retry"]').click()`);
    await wait(`document.querySelector('.passenger-current-order').textContent.includes('前往上車地點')&&!document.querySelector('[role="alert"]')`);
    await run(`window.lateOrder=captureOrder('order-private-0');fixture.users[0].data.currentOrderId='missing-order';reemitUsers()`);
    await wait(`orderListeners.has('missing-order')&&!orderListeners.has('order-private-0')&&document.querySelector('.passenger-current-order').textContent.includes('訂單狀態待確認')`);
    await run(`lateOrder()`);assert.equal(await run(`document.querySelector('.passenger-current-order').textContent.trim()`),'訂單狀態待確認');
    await run(`window.lateOwner=captureOrder('order-private-1');changeUser('other-admin');lateOwner()`);
    await wait(`document.querySelectorAll('tbody tr').length===0&&orderListeners.size===0`);
    await run(`changeUser('test-admin');fixture.users.forEach(u=>delete u.data.currentOrderId);fixture.orders.forEach((o,i)=>{o.data=savedOrderData[i]});document.querySelector('[data-syslog="users.retry"]').click()`);
    await wait(`document.querySelectorAll('tbody tr').length===5&&document.querySelector('tbody .passenger-count')?.textContent==='20'&&orderListeners.size===0`);
    await wait(`uploadedLogs.some(b=>b.events.some(e=>e.type==='ENTITY_STATE'&&e.details.reason==='CURRENT_ORDER'&&e.details.orderId==='order-private-0'))`);
    // Later privacy checks focus on the stats request; current-order tracing intentionally includes orderId.
    console.log('PASS: 當前訂單只跟明確關聯、11種狀態同文案／黃綠色、終態回空、篩選排序、讀失敗重試、缺單／錯會員／未知狀態、撤監聽及晚回應隔離、sysLog。');
    await run(`countsFailure=true;document.querySelector('[data-syslog="users.reload"]').click()`);
    await wait(`document.querySelector('[role="alert"]')?.innerText.includes('統計暫時無法讀取')`);
    assert.equal(await run(`document.querySelector('tbody .passenger-count').textContent`),'讀取失敗');
    await run(`countsFailure=false;document.querySelector('[data-syslog="users.retry"]').click()`);
    await wait(`!document.querySelector('[role="alert"]')&&document.querySelector('tbody .passenger-count')?.textContent==='20'`);
    // 較新 snapshot 已更新時，晚回應不可覆蓋；換身分立即清空。
    await run(`holdCounts=true;reemitUsers()`);await wait(`heldCounts.length===1`);
    await run(`holdCounts=false;countOffset=100;reemitUsers()`);
    await wait(`document.querySelector('tbody .passenger-count')?.textContent==='120'`);
    await run(`heldCounts.shift()()`);await new Promise(r=>setTimeout(r,100));
    assert.equal(await run(`document.querySelector('tbody .passenger-count').textContent`),'120');
    await run(`holdCounts=true;reemitUsers()`);await wait(`heldCounts.length===1`);
    await run(`changeUser('other-admin');heldCounts.shift()()`);
    await wait(`document.querySelectorAll('tbody tr').length===0&&document.body.innerText.includes('登入身分已變更')`);
    await run(`holdCounts=false;countOffset=0;changeUser('test-admin');document.querySelector('[data-syslog="users.retry"]').click()`);
    await wait(`document.querySelector('tbody .passenger-count')?.textContent==='20'`);
    // 超過 100 人的統計請求分批，UI 分頁仍沿既有 10 人。
    await run(`window.savedUsers=fixture.users;fixture.users=Array.from({length:101},(_,i)=>({id:'batch-'+i,data:{...savedUsers[0].data,passengerName:'批次'+i}}));countReads=[];reemitUsers()`);
    await wait(`countReads.length===2&&document.querySelector('tbody .passenger-count')?.textContent==='20'`);
    assert.deepEqual(await run(`countReads.map(r=>r.userIds.length)`),[100,1]);
    assert.equal(await run(`document.querySelectorAll('tbody tr').length`),10);
    await run(`fixture.users=savedUsers;reemitUsers()`);
    await wait(`document.querySelectorAll('tbody tr').length===5&&document.querySelector('tbody .passenger-count')?.textContent==='20'`);
    console.log('PASS: 乘客姓名編號合欄與雙排序、移除電話／舊棄單、Taipei跨時區、三統計0／缺值／錯誤重試、100人分批、晚回應與帳號隔離。');
    await run(`document.getAnimations().forEach(a=>a.finish())`);
    fs.writeFileSync(path.join(temp,'users.png'),Buffer.from((await send('Page.captureScreenshot',{format:'png'})).data,'base64'));
    await run(`fixture.users[0].data.passengerName='BruceAppRD 陳威廷 Ready 長姓名測試';reemitUsers()`);
    await send('Emulation.setDeviceMetricsOverride',{width:390,height:900,deviceScaleFactor:1,mobile:true});
    await wait(`Array.from(document.querySelectorAll('tbody tr')).some(row=>row.querySelector('.passenger-name').textContent.includes('BruceAppRD')&&row.querySelector('.passenger-count').textContent==='20')`);
    assert.equal(await run(`document.querySelector('.admin-table-container').scrollWidth>document.querySelector('.admin-table-container').clientWidth`),true);
    await run(`document.getAnimations().forEach(a=>a.finish())`);
    fs.writeFileSync(path.join(temp,'users-390.png'),Buffer.from((await send('Page.captureScreenshot',{format:'png'})).data,'base64'));
    await run(`document.querySelector('.admin-table-container').scrollLeft=99999`);
    assert.equal(await run(`document.querySelector('tbody tr td:last-child').getBoundingClientRect().right<=innerWidth`),true);
    await wait(`uploadedLogs.some(b=>b.events.some(e=>e.type==='REQUEST_SENT'&&e.details?.action==='PASSENGER_COUNTS'))`);
    assert.equal(await run(`JSON.stringify(uploadedLogs).includes('MEMBER-private')`),false);
    if(process.argv.includes('--users-only')){console.log('PASS: 390px長姓名／表格橫捲與統計sysLog，無會員內碼／姓名內容。Screenshots: '+temp);return;}
    await run(`fixture.users[0].data.passengerName='乘客0';reemitUsers()`);
    await send('Emulation.setDeviceMetricsOverride',{width:1440,height:1000,deviceScaleFactor:1,mobile:false});
    await run(`document.querySelector('[data-syslog="users.filter.ALL"]').click()`);
    await run(`fixture.users[1].data.accountStatus='DELETED';fixture.users[2].data.accountStatus='UNKNOWN';reemitUsers()`);
    await wait(`document.querySelector('tbody').textContent.includes('已封存')`);
    assert.equal(await run(`document.querySelectorAll('tbody button[data-syslog="users.accountStatus.toggle"]:disabled').length`),1);
    await run(`window.confirm=()=>true;statusUncertain=true;document.querySelector('tbody button[data-syslog="users.accountStatus.toggle"]').click()`);
    await wait(`alerts.length===1`);
    await wait(`document.querySelector('button[title="重試確認上一筆帳號操作"]')?.disabled===false`);
    await run(`statusUncertain=false;document.querySelector('button[title="重試確認上一筆帳號操作"]').click()`);
    await wait(`document.querySelector('tbody').textContent.includes('已停權')`);
    assert.deepEqual(await run(`statusWrites[0]`),await run(`statusWrites[1]`),'不確定結果沿相同operationId重送');
    await run(`document.querySelector('button[title="啟用帳號"]').click()`);
    await wait(`statusWrites.length===3 && document.querySelector('button[title="停用帳號"]')?.disabled===false`);
    assert.equal(await run(`statusWrites[2].expectedStatus`),'BANNED');
    await run(`fixture.users.forEach(u=>u.data.accountStatus='ACTIVE');reemitUsers();window.confirm=()=>false`);
    console.log('PASS: 管理停權透過API、結果不確定同請求重送、解除停權、DELETED／未知值停用操作。');
    await run(`document.querySelector('[data-syslog="users.archive.open"]').click()`);
    await wait(`document.querySelector('[data-syslog="users.archive.confirm"]')?.disabled===false`);
    assert.equal(await run(`document.activeElement.id`),'member-archive-title');
    assert.equal(await run(`document.querySelector('dialog').textContent.includes('無法恢復')`),true);
    await send('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:false});
    assert.equal(await run(`(()=>{const r=document.querySelector('dialog').getBoundingClientRect();return r.left>=0&&r.right<=innerWidth&&r.top>=0&&r.bottom<=innerHeight})()`),true);
    fs.writeFileSync(path.join(temp,'archive-mobile.png'),Buffer.from((await send('Page.captureScreenshot',{format:'png'})).data,'base64'));
    await send('Emulation.setDeviceMetricsOverride',{width:1440,height:1000,deviceScaleFactor:1,mobile:false});
    await run(`document.querySelector('[data-syslog="users.archive.cancel"]').click()`);
    assert.equal(await run(`archiveWrites.length`),0);
    await run(`document.querySelector('[data-syslog="users.archive.open"]').click()`);
    await wait(`document.querySelector('[data-syslog="users.archive.confirm"]')?.disabled===false`);
    await run(`archiveUncertain=true;archiveHold=true;document.querySelector('[data-syslog="users.archive.confirm"]').click();document.querySelector('[data-syslog="users.archive.confirm"]').click()`);
    await wait(`archiveWrites.length===1&&!!releaseArchive`);
    assert.equal(await run(`document.querySelector('[data-syslog="users.archive.cancel"]').disabled`),true);
    await run(`archiveHold=false;releaseArchive()`);
    await wait(`document.querySelector('[data-syslog="users.archive.confirm"]')?.textContent==='重試封存'`);
    assert.equal(await run(`document.querySelector('[data-syslog="users.archive.cancel"]').disabled`),true);
    await run(`archiveUncertain=false;archiveVersion={seconds:999,nanoseconds:1};document.querySelector('[data-syslog="users.archive.confirm"]').click()`);
    await wait(`!document.querySelector('dialog')`);
    assert.deepEqual(await run(`archiveWrites[0]`),await run(`archiveWrites[1]`),'結果不明保持原會員與版本，已封存仍能確認結果');
    assert.equal(await run(`Array.from(document.querySelectorAll('tbody tr')).find(r=>r.textContent.includes('乘客0')).lastElementChild.textContent`),'—');
    await run(`document.querySelector('[data-syslog="users.archive.open"]').click()`);
    await wait(`document.querySelector('[data-syslog="users.archive.confirm"]')?.disabled===false`);
    await run(`archiveStale=true;document.querySelector('[data-syslog="users.archive.confirm"]').click()`);
    await wait(`document.querySelector('dialog [role="alert"]')?.textContent.includes('已更新')`);
    assert.equal(await run(`document.querySelector('[data-syslog="users.archive.confirm"]').disabled`),true);
    await run(`document.querySelector('[data-syslog="users.archive.cancel"]').click();archiveStale=false;fixture.users.forEach(u=>u.data.accountStatus='ACTIVE');reemitUsers()`);
    await run(`document.querySelector('[data-syslog="users.archive.open"]').click()`);
    await wait(`document.querySelector('[data-syslog="users.archive.confirm"]')?.disabled===false`);
    await run(`changeUser('archive-other-admin')`);await wait(`!document.querySelector('dialog')`);
    assert.equal(await run(`archiveWrites.length`),3);
    await run(`changeUser('test-admin');document.querySelector('[data-syslog="users.retry"]').click()`);await wait(`document.querySelectorAll('tbody tr').length===5`);
    console.log('PASS: 封存確認／取消不寫入、雙擊單請求、原版本重試、已封存無操作、過期版本明示。');
    await run(`showView('orders')`);await wait(`document.querySelector('[data-syslog="order.filter.serving"]')?.getAttribute('aria-pressed')==='true'`);await run(`document.querySelector('[data-syslog="order.filter.all"]').click()`);await wait(`document.querySelectorAll('tbody tr').length===5`);
    assert.equal(await run(`document.querySelector('tbody').textContent.includes('MEMBER-private')`),false);
    await run(`fixture.orders[0].data.status='CANCELLED_BY_SYSTEM';reemitOrders()`);
    await wait(`document.querySelector('[data-log-order="order-private-0"] .order-tone-closed')?.textContent==='系統取消'`);
    await run(`fixture.orders[0].data.status='COMPLETED';reemitOrders()`);
    await fill('input.search-input','123456');await wait(`document.querySelectorAll('tbody tr').length===2`);
    assert.equal(await run(`document.querySelector('tbody').textContent.includes('123456')`),true);
    await fill('input.search-input','000123');await wait(`document.querySelector('tbody').textContent.includes('000123')`);
    await fill('input.search-input','');await wait(`document.querySelectorAll('tbody tr').length===5`);
    await run(`document.querySelector('[data-syslog="order.sort.passengerNumber"]').click()`);
    await wait(`document.querySelector('tbody .order-passenger-number')?.textContent==='—'`);
    assert.equal(await run(`!!document.querySelector('[data-syslog="order.sort.passengerNumber"] svg')&&!document.querySelector('[data-syslog="order.sort.passengerName"] svg')`),true);
    await run(`document.querySelector('[data-syslog="order.sort.passengerNumber"]').click()`);
    await wait(`document.querySelector('tbody .order-passenger-number')?.textContent==='123456'`);
    await run(`document.querySelector('[data-syslog="order.sort.passengerName"]').click()`);
    await wait(`document.querySelector('tbody .order-passenger strong')?.textContent==='乘客0'`);
    assert.equal(await run(`!!document.querySelector('[data-syslog="order.sort.passengerName"] svg')&&!document.querySelector('[data-syslog="order.sort.passengerNumber"] svg')`),true);
    await run(`document.querySelector('[data-syslog="order.sort.passengerName"]').click()`);
    await wait(`document.querySelector('tbody .order-passenger strong')?.textContent==='乘客4'`);
    await run(`document.querySelector('[data-syslog="order.sort.passengerName"]').click()`);
    await wait(`document.querySelector('tbody .order-passenger strong')?.textContent==='乘客0'`);
    await run(`document.getAnimations().forEach(a=>a.finish())`);
    fs.writeFileSync(path.join(temp,'orders.png'),Buffer.from((await send('Page.captureScreenshot',{format:'png'})).data,'base64'));
    assert.equal(await run(`document.querySelectorAll('thead th').length`),5);
    assert.equal(await run(`document.querySelector('thead th:first-child button').textContent.trim()`),'訂單狀態');
    assert.equal(await run(`['乘客編號：','車號司機：','上車地：','目的地：'].some(t=>document.querySelector('tbody').innerText.includes(t))`),false);
    assert.deepEqual(await run(`[...document.querySelectorAll('tbody a.order-map-link')].map(a=>({href:a.href,target:a.target,rel:a.rel}))`),[
      {href:'https://www.google.com/maps/search/?api=1&query=23.991%2C121.601',target:'_blank',rel:'noopener noreferrer'},
      {href:'https://www.google.com/maps/search/?api=1&query=24.01%2C121.62',target:'_blank',rel:'noopener noreferrer'}
    ]);
    assert.equal(await run(`document.querySelector('[data-log-order="order-private-0"] .order-recorded-at .order-tags').innerText`),'即時');
    assert.equal(await run(`document.querySelector('[data-log-order="order-private-1"] .order-recorded-at .order-tags').innerText.replaceAll('\\n',' ')`),'預約 優惠券 敬老');
    assert.equal(await run(`document.querySelectorAll('tbody td:nth-child(2) .order-tags').length`),0);
    const tagButtons = '.order-tag-filters button';
    assert.deepEqual(await run(`[...document.querySelectorAll('${tagButtons}')].map(b=>[b.textContent.trim(),b.getAttribute('aria-pressed')])`),
      ['即時','預約','優惠券','敬老'].map(label=>[label,'false']));
    for (const width of [390,1440]) {
      await send('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:false});
      assert.equal(await run(`['.order-tag-filters','[data-log-order="order-private-1"] .order-tags'].every(selector=>{
        const group=document.querySelector(selector);
        const cells=[...group.children].map(el=>el.getBoundingClientRect());
        return cells.every(cell=>cell.top===cells[0].top) && cells.at(-1).right<=group.closest('th,td').getBoundingClientRect().right;
      })`),true);
    }
    const toggleOrderTag = async (kind, expected) => {
      await run(`document.querySelector('[data-syslog="order.tag.${kind}"]').click()`);
      await wait(`document.querySelectorAll('tbody tr[data-log-order]').length===${expected}`);
    };
    await run(`fixture.orders[2].data.couponId='coupon-2';fixture.orders[3].data.isElderlyCare=true;reemitOrders()`);
    await wait(`document.querySelectorAll('tbody [data-kind="coupon"]').length===2`);
    await toggleOrderTag('coupon',2);
    await toggleOrderTag('elderly',1);
    await toggleOrderTag('instant',0);
    await wait(`document.body.innerText.includes('目前沒有符合條件的訂單')`);
    await toggleOrderTag('scheduled',1);
    assert.equal(await run(`document.querySelector('[data-syslog="order.tag.instant"]').getAttribute('aria-pressed')`),'false');
    await toggleOrderTag('scheduled',1);
    await toggleOrderTag('coupon',2);
    await toggleOrderTag('elderly',5);
    await run(`delete fixture.orders[2].data.couponId;delete fixture.orders[3].data.isElderlyCare;reemitOrders()`);
    await wait(`document.querySelectorAll('tbody [data-kind="coupon"]').length===1`);
    // 攔截導頁，只驗證真實連結點擊的 sysLog，不開外部地圖。
    await run(`document.querySelector('a.order-map-link').addEventListener('click',e=>e.preventDefault());document.querySelector('a.order-map-link').click()`);

    assert.equal(await run(`document.body.innerText.includes('手動派遣叫車') || document.body.innerText.includes('車資費用') || document.body.innerText.includes('派遣時間')`),false);
    assert.equal(await run(`document.querySelector('tbody').innerText.includes('2026/11/13 08:00:00')`),true);
    await fill('input.search-input','TEA-5596');await wait(`document.querySelectorAll('tbody tr').length===1`);
    assert.equal(await run(`document.querySelector('tbody').innerText.includes('測試司機') && document.querySelector('tbody').innerText.includes('未輸入')`),true);
    await fill('input.search-input','HIS-0001');await wait(`document.querySelectorAll('tbody tr').length===1`);
    assert.equal(await run(`document.querySelector('tbody tr').dataset.logOrder`),'order-private-1');
    assert.equal(await run(`document.querySelector('tbody').innerText.includes('歷史快照司機')`),true);
    await fill('input.search-input','歷史快照');await wait(`document.querySelectorAll('tbody tr').length===1`);
    assert.equal(await run(`document.querySelector('tbody tr').dataset.logOrder`),'order-private-1');
    await fill('input.search-input','23456');await wait(`document.querySelectorAll('tbody tr').length===2`);
    assert.deepEqual(await run(`[...document.querySelectorAll('tbody tr')].map(r=>r.dataset.logOrder).sort()`),['order-private-1','order-private-2']);
    assert.equal(await run(`document.body.innerText.includes('乘車類型')`),false);
    assert.equal(await run(`document.querySelector('input.search-input').placeholder.includes('乘客編號')`),true);
    await fill('input.search-input','');
    await run(`window.listFailure='order-private-1'`);await click('重新整理');
    await wait(`document.querySelector('[role="alert"]')?.textContent.includes('部分司機資料讀取失敗')`);
    assert.equal(await run(`document.querySelector('[data-log-order="order-private-1"]').innerText.includes('司機資料讀取失敗')`),true);
    await run(`window.listFailure=null`);await click('重新整理');
    await wait(`document.querySelector('[data-log-order="order-private-1"]')?.innerText.includes('歷史快照司機')`);
    assert.equal(await run(`document.querySelector('[role="alert"]')===null`),true);
    const detailReadsBeforeCache=await run(`adminReads.filter(p=>p.action==='ORDER_DETAIL').length`);
    await run(`reemitOrders()`);await wait(`!document.querySelector('[data-syslog="order.refresh"]').disabled`);
    assert.equal(await run(`adminReads.filter(p=>p.action==='ORDER_DETAIL').length`),detailReadsBeforeCache);
    console.log('PASS: 完單原司機空值取詳情快照、車牌與司機部分搜尋、乘客部分編號、移除乘車類型、讀取失敗提示及重試恢復。');
    await fill('input.search-input','#800000');await wait(`document.querySelectorAll('tbody tr').length===1`);
    await fill('input.search-input','');await wait(`document.querySelectorAll('tbody tr').length===5`);
    // 不同瀏覽器時區仍顯示 Asia/Taipei；updatedAt 決定預設順序，獨立於 createdAt。
    await send('Emulation.setTimezoneOverride',{timezoneId:'America/Los_Angeles'});
    await run(`fixture.orders[0].data.updatedAt={toDate:()=>new Date('2026-11-14T02:00:00Z')};fixture.orders[1].data.updatedAt={toDate:()=>new Date('2026-11-14T03:00:00Z')};showView('users')`);
    await wait(`document.body.innerText.includes('乘客管理')`);
    await run(`showView('orders')`);await wait(`document.querySelector('[data-syslog="order.filter.serving"]')?.getAttribute('aria-pressed')==='true'`);await run(`document.querySelector('[data-syslog="order.filter.all"]').click()`);await wait(`document.querySelectorAll('tbody tr').length===5`);
    assert.equal(await run(`document.querySelector('tbody tr').getAttribute('data-log-order')`),'order-private-1');
    assert.equal(await run(`document.querySelector('tbody tr').innerText.includes('2026/11/14 11:00:00')`),true);
    await run(`document.getAnimations().forEach(a=>a.finish())`);
    fs.writeFileSync(path.join(temp,'orders-desktop.png'),Buffer.from((await send('Page.captureScreenshot',{format:'png'})).data,'base64'));
    await send('Emulation.setDeviceMetricsOverride',{width:1100,height:900,deviceScaleFactor:1,mobile:false});
    fs.writeFileSync(path.join(temp,'orders-1100.png'),Buffer.from((await send('Page.captureScreenshot',{format:'png'})).data,'base64'));

    // v4：完整現行狀態矩陣，分類以整單生命週期判定，預約必須讀子狀態。
    await run(`window.savedOrders=fixture.orders;fixture.orders=[['ACCEPTED'],['ARRIVED'],['IN_PROGRESS'],['SCHEDULED','CLAIMED'],['SCHEDULED','CONFIRMED'],['SCHEDULED','OPEN'],['PENDING'],['MATCHING'],['FAILED_MATCH'],['DRIVER_CANCELLED'],['NO_SHOW'],['COMPLETED'],['CANCELLED_BY_USER'],['FUTURE_STATUS']].map(([status,reservationState],i)=>({id:'state-'+i,data:{...savedOrders[0].data,status,reservationState,readableId:String(700000+i)}}));showView('users')`);
    await wait(`document.body.innerText.includes('乘客管理')`);
    await run(`showView('orders')`);
    await wait(`document.querySelectorAll('tbody tr').length===5`);
    assert.equal(await run(`document.querySelector('[aria-pressed="true"]').textContent`),'服務中 (5)');
    const ids=()=>run(`[...document.querySelectorAll('tbody tr')].map(r=>r.dataset.logOrder).sort()`);
    assert.deepEqual(await ids(),['state-0','state-1','state-2','state-3','state-4']);
    // 保持同一個詳情視窗開啟；列表用 Firestore fixture，詳情讀 adminApi fixture。
    const claimRow = '[data-log-order="state-3"]';
    const claimPlate = `document.querySelector('${claimRow} .order-plate')?.textContent`;
    const detailPlate = "document.querySelector('iframe')?.contentDocument?.querySelector('.driver-identity .taxi-plate')?.textContent";
    await run(`window.claimOrder=fixture.orders.find(o=>o.id==='state-3').data;
      Object.assign(claimOrder,{reservationDriverId:'first',reservationSnapshot:{driver:{id:'first',name:'司機甲',carPlate:'A-0916'}}});
      window.reservationDetailDriver={name:'司機甲',carPlate:'A-0916'};reemitOrders()`);
    await wait(`${claimPlate}==='A-0916'`);
    await fill('input.search-input','A-0916');await wait("document.querySelectorAll('tbody tr').length===1");
    await run(`document.querySelector('${claimRow} [data-syslog="order.detail_open"]').click()`);
    await wait(`${detailPlate}==='A-0916'`);
    await run("Object.assign(claimOrder,{reservationState:'OPEN',reservationDriverId:''});window.reservationDetailDriver=null;reemitOrders()");
    await wait("document.querySelector('iframe')?.contentDocument?.querySelector('.order-card h3')?.textContent==='預約待承接' && !document.querySelector('iframe').contentDocument.querySelector('.driver-identity')");
    await run("Object.assign(claimOrder,{reservationState:'CONFIRMED',reservationDriverId:'second'});reemitOrders()");
    await fill('input.search-input','');
    await wait(`document.querySelector('${claimRow} .order-driver')?.textContent==='未提供'`);
    await run("claimOrder.reservationSnapshot={driver:{id:'second',name:'司機乙',carPlate:'B-1234'}};window.reservationDetailDriver={name:'司機乙',carPlate:'B-1234'};reemitOrders()");
    await wait(`${claimPlate}==='B-1234' && ${detailPlate}==='B-1234'`);
    await click('關閉');await wait("!document.querySelector('iframe')");
    await run("claimOrder.reservationState='CLAIMED';reemitOrders()");
    await wait("document.querySelectorAll('tbody tr').length===5");

    assert.equal(await run(`document.querySelectorAll('[data-syslog="order.system_cancel"]').length`),0);
    assert.equal(await run(`getComputedStyle(document.querySelector('.order-status')).borderColor`),'rgb(102, 178, 146)');
    await run(`document.querySelector('[data-syslog="order.filter.waiting"]').click()`);await wait(`document.querySelectorAll('tbody tr').length===6`);
    assert.deepEqual(await ids(),['state-10','state-5','state-6','state-7','state-8','state-9']);
    assert.equal(await run(`document.querySelectorAll('.order-status').length`),6);
    assert.equal(await run(`document.querySelectorAll('[data-syslog="order.system_cancel"]').length`),6);
    assert.equal(await run(`getComputedStyle(document.querySelector('.order-status')).borderColor`),'rgb(214, 179, 92)');
    assert.equal(await run(`document.querySelector('[data-log-order="state-9"]').innerText.includes('司機中止服務／待乘客決定')`),true);
    await click('重新整理');await wait(`document.querySelectorAll('tbody tr').length===6`);
    assert.equal(await run(`document.querySelector('[data-syslog="order.filter.waiting"]').getAttribute('aria-pressed')`),'true');
    await run(`document.querySelector('[data-syslog="order.filter.closed"]').click()`);await wait(`document.querySelectorAll('tbody tr').length===2`);
    assert.deepEqual(await ids(),['state-11','state-12']);
    assert.equal(await run(`document.querySelectorAll('[data-syslog="order.system_cancel"]').length`),0);
    assert.equal(await run(`getComputedStyle(document.querySelector('.order-status')).borderColor`),'rgb(196, 123, 139)');
    await run(`document.querySelector('[data-syslog="order.filter.all"]').click()`);await wait(`document.querySelectorAll('tbody tr').length===10`);
    await fill('input.search-input','#700013');await wait(`document.querySelectorAll('tbody tr').length===1`);
    assert.equal(await run(`document.querySelector('.order-status').textContent`),'訂單狀態待確認');
    assert.equal(await run(`getComputedStyle(document.querySelector('.order-status')).borderColor`),'rgb(129, 147, 171)');
    await fill('input.search-input','');await wait(`document.querySelectorAll('tbody tr').length===10`);
    await run(`document.getAnimations().forEach(a=>a.finish())`);
    fs.writeFileSync(path.join(temp,'orders-v4.png'),Buffer.from((await send('Page.captureScreenshot',{format:'png'})).data,'base64'));
    await wait(`window.uploadedLogs.some(b=>b.events.some(e=>e.type==='UI_CLICK'&&e.details.control==='order.refresh'))`);
    // v4.5：子選單跟隨選中的大類；各細項、重整保留、跨分類重設、搜尋交集。
    for (const [group, keys, expected] of [
      ['serving',['ACCEPTED','ARRIVED','IN_PROGRESS','SCHEDULED.CLAIMED','SCHEDULED.CONFIRMED'],[0,1,2,3,4]],
      ['waiting',['SCHEDULED.OPEN','PENDING','MATCHING','FAILED_MATCH','DRIVER_CANCELLED','NO_SHOW'],[5,6,7,8,9,10]],
      ['closed',['COMPLETED','CANCELLED_BY_USER'],[11,12]],
      ['all',['UNKNOWN'],[13]],
    ]) {
      await run(`document.querySelector('[data-syslog="order.filter.${group}"]').click()`);
      await wait(`document.querySelector('.order-subcategory')?.value==='all'`);
      assert.equal(await run(`document.querySelectorAll('.order-subcategory').length`),1);
      assert.equal(await run(`document.querySelector('.order-subcategory').previousElementSibling.dataset.syslog`),'order.filter.'+group);
      for (let i=0;i<keys.length;i++) {
        await fill('.order-subcategory',keys[i]);await wait(`document.querySelectorAll('tbody tr').length===1`);
        assert.deepEqual(await ids(),['state-'+expected[i]]);
      }
    }
    await run(`document.querySelector('[data-syslog="order.filter.waiting"]').click()`);
    await fill('.order-subcategory','FAILED_MATCH');await wait(`document.querySelectorAll('tbody tr').length===1`);
    await click('重新整理');await wait(`!document.querySelector('[data-syslog="order.refresh"]').disabled`);
    assert.equal(await run(`document.querySelector('.order-subcategory').value`),'FAILED_MATCH');
    assert.deepEqual(await ids(),['state-8']);
    await fill('input.search-input','#700009');await wait(`document.querySelectorAll('tbody tr').length===0`);
    await fill('input.search-input','');await wait(`document.querySelectorAll('tbody tr').length===1`);
    await send('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:false});
    assert.equal(await run(`(()=>{const s=document.querySelector('.order-subcategory').getBoundingClientRect(), b=document.querySelector('[aria-pressed="true"]').getBoundingClientRect();return Math.abs(s.top+s.height/2-b.top-b.height/2)<2 && s.right<=390;})()`),true);
    await send('Emulation.setDeviceMetricsOverride',{width:1440,height:1000,deviceScaleFactor:1,mobile:false});
    await run(`document.getAnimations().forEach(a=>a.finish())`);
    fs.writeFileSync(path.join(temp,'orders-v4.5.png'),Buffer.from((await send('Page.captureScreenshot',{format:'png'})).data,'base64'));
    await wait(`window.uploadedLogs.some(b=>b.events.some(e=>e.details.control==='order.subcategory'&&e.details.action==='FAILED_MATCH'))`);
    console.log('PASS: v4.5 各子類精確篩選、選單隨大類移動、切換重設、重整保留、搜尋交集、390px 成組換行與 sysLog。');
    // 管理單筆取消：全部篩選仍依每筆狀態；已確認請求跨頁重送、身分隔離。
    await run(`fixture.orders.forEach(o=>o.data.updatedAt={seconds:1794700000,nanoseconds:123,toDate:()=>new Date('2026-11-15T01:00:00Z')});reemitOrders();document.querySelector('[data-syslog="order.filter.all"]').click()`);
    await fill('input.search-input','#700006');await wait(`document.querySelectorAll('tbody tr').length===1`);
    await wait(`!document.querySelector('[data-syslog="order.system_cancel"]').disabled`);
    await run(`window.confirm=()=>false;document.querySelector('[data-syslog="order.system_cancel"]').click()`);
    assert.equal(await run(`cancelWrites.length`),0);
    await run(`window.confirm=()=>true;window.cancelUncertain=true;const b=document.querySelector('[data-syslog="order.system_cancel"]');b.click();b.click()`);
    await wait(`document.body.innerText.includes('取消結果待確認')&&!document.querySelector('[data-syslog="order.system_cancel_retry"]').disabled`);
    assert.equal(await run(`cancelWrites.length`),1);
    assert.equal(await run(`document.querySelectorAll('[data-syslog="order.system_cancel"]').length`),0);
    assert.equal(await run(`JSON.parse(sessionStorage.getItem('lotus-order-cancellation:test-admin')).request.operationId===cancelWrites[0].operationId`),true);
    await run(`showView('users')`);await wait(`document.body.innerText.includes('乘客管理')`);
    await run(`showView('orders')`);await wait(`!!document.querySelector('[data-syslog="order.system_cancel_retry"]')`);
    await run(`window.cancelUncertain=false;document.querySelector('[data-syslog="order.system_cancel_retry"]').click()`);
    await wait(`document.body.innerText.includes('已系統取消')&&!document.querySelector('[data-syslog="order.system_cancel_retry"]')`);
    assert.equal(await run(`cancelWrites.length===2&&cancelWrites[0].operationId===cancelWrites[1].operationId&&cancelApplied.size===1`),true);
    assert.equal(await run(`sessionStorage.getItem('lotus-order-cancellation:test-admin')`),null);
    await run(`document.querySelector('[data-syslog="order.filter.waiting"]').click()`);
    await wait(`!!document.querySelector('[data-log-order="state-7"] [data-syslog="order.system_cancel"]')`);
    await run(`window.cancelStale=true;document.querySelector('[data-log-order="state-7"] [data-syslog="order.system_cancel"]').click()`);
    await wait(`document.body.innerText.includes('訂單已更新')&&!document.querySelector('[data-syslog="order.system_cancel_retry"]')`);
    assert.equal(await run(`sessionStorage.getItem('lotus-order-cancellation:test-admin')`),null);
    await run(`window.cancelStale=false;window.cancelHold=true;document.querySelector('[data-log-order="state-7"] [data-syslog="order.system_cancel"]').click()`);
    await wait(`typeof releaseCancel==='function'`);
    await run(`changeUser('cancel-other-admin');releaseCancel()`);
    await wait(`!document.querySelector('[data-syslog="order.system_cancel_retry"]')`);
    assert.equal(await run(`!!sessionStorage.getItem('lotus-order-cancellation:test-admin')&&sessionStorage.getItem('lotus-order-cancellation:cancel-other-admin')===null`),true);
    await run(`window.cancelHold=false;changeUser('test-admin')`);
    await wait(`!!document.querySelector('[data-syslog="order.system_cancel_retry"]')`);
    await click('重試確認結果');await wait(`!document.querySelector('[data-syslog="order.system_cancel_retry"]')`);
    assert.equal(await run(`cancelWrites.at(-1).operationId===cancelWrites.at(-2).operationId`),true);
    await wait(`uploadedLogs.some(b=>b.events.some(e=>e.type==='ACTION_RESULT'&&e.details.action==='SYSTEM_CANCEL_ORDER'))`);
    await click('重新整理');await wait(`!!document.querySelector('[data-log-order="state-5"]')`);
    await run(`document.getAnimations().forEach(a=>a.finish())`);
    fs.writeFileSync(path.join(temp,'orders-system-cancel.png'),Buffer.from((await send('Page.captureScreenshot',{format:'png'})).data,'base64'));
    console.log('PASS: 單筆取消只限待處理、全部篩選同規則、確認取消／連點防重、結果不明移出列表仍可重試、跨頁同請求、409重整、跨帳號晚回應隔離及sysLog。');
    await run(`fixture.orders=savedOrders`);

    console.log('PASS: v4 預設服務中、全部現行狀態／預約子狀態、待決定仍進行中、黃綠紅框、未知狀態、分類筆數與重新整理保留條件。');
    // 重現 68 筆選 100 後仍能改回各筆數，切換筆數回第一頁。
    await run(`window.paginationOrders=fixture.orders;fixture.orders=Array.from({length:68},(_,i)=>({id:'pagination-'+i,data:{...fixture.orders[0].data,status:'COMPLETED'}}));reemitOrders();document.querySelector('[data-syslog="order.filter.all"]').click()`);
    await wait(`document.querySelectorAll('tbody tr').length===10`);
    await click('下一頁');
    for (const size of [100, 20, 50, 10]) {
      await fill('[aria-label="每頁顯示筆數"]', String(size));
      await wait(`document.querySelectorAll('tbody tr').length===${Math.min(size,68)}&&document.querySelector('.list-pagination [aria-current="page"]')?.textContent.trim()==='1'`);
      assert.equal(await run(`document.querySelector('[aria-label="每頁顯示筆數"]').value`), String(size));
    }
    await fill('[aria-label="每頁顯示筆數"]','100');
    await wait(`document.querySelectorAll('tbody tr').length===68`);
    fs.writeFileSync(path.join(temp,'orders-pagination-100.png'),Buffer.from((await send('Page.captureScreenshot',{format:'png',captureBeyondViewport:true})).data,'base64'));
    await fill('[aria-label="每頁顯示筆數"]','10');
    await run(`fixture.orders=paginationOrders;reemitOrders()`);
    await wait(`uploadedLogs.some(b=>b.events.some(e=>e.type==='UI_CHANGE'&&e.details.control==='pagination.page_size'&&e.details.count===100))`);
    console.log('PASS: 單頁保留分頁元件、68筆選100再改20/50/10、筆數變更回第一頁。');
    // 分頁與預約狀態篩選仍可用；只有當頁呈現資料列。
    await run(`fixture.orders=Array.from({length:12},(_,i)=>({id:'page-'+i,data:{...fixture.orders[0].data,readableId:String(900000+i),status:i===0?'SCHEDULED':'COMPLETED'}}));showView('users')`);
    await wait(`document.body.innerText.includes('乘客管理')`);
    await run(`showView('orders')`);await wait(`document.querySelector('[data-syslog="order.filter.serving"]')?.getAttribute('aria-pressed')==='true'`);await run(`document.querySelector('[data-syslog="order.filter.all"]').click()`);await wait(`document.querySelectorAll('tbody tr').length===10`);
    await click('下一頁');await wait(`document.querySelectorAll('tbody tr').length===2`);
    await run(`document.querySelector('[data-syslog="order.filter.waiting"]').click()`);await wait(`document.querySelectorAll('tbody tr').length===1`);
    assert.equal(await run(`document.querySelector('tbody').innerText.includes('預約狀態待確認')`),true);
    assert.equal(await run(`document.body.innerText.includes('MEMBER-private')`),false);
    await wait(`window.uploadedLogs.some(b=>b.events.some(e=>e.type==='STREAM_STATE'))`);
    await wait(`window.uploadedLogs.some(b=>b.events.some(e=>e.type==='UI_CLICK'&&e.details.control==='order.pickup_map'&&e.details.orderId==='order-private-0'))`);
    assert.equal(await run(`uploadedLogs.every(b=>b.source==='webAdmin'&&['test-admin','other-admin'].includes(b.owner))`),true);
    assert.equal(await run(`uploadedLogs.filter(b=>b.owner==='other-admin').every(b=>b.events.every(e=>e.details.reason!=='CURRENT_ORDER'))`),true);
    assert.equal(await run(`JSON.stringify(uploadedLogs).includes('fixture-token')`),false);

    // v5.2：兩個新增欄位皆可升降冪，缺目的地仍可排序。
    await run(`document.querySelector('[data-syslog="order.filter.all"]').click()`);await wait(`document.querySelectorAll('tbody tr').length===10`);
    await run(`document.querySelector('[data-syslog="order.sort.number"]').click()`);await wait(`document.querySelector('tbody tr').dataset.logOrder==='page-0'`);
    await run(`document.querySelector('[data-syslog="order.sort.number"]').click()`);await wait(`document.querySelector('tbody tr').dataset.logOrder==='page-11'`);
    await run(`fixture.orders.forEach((o,i)=>o.data.endAddress=i===0?undefined:'目的地'+String(i));reemitOrders()`);
    await run(`document.querySelector('[data-syslog="order.sort.destination"]').click()`);await wait(`document.querySelector('tbody tr').dataset.logOrder==='page-0'`);
    await run(`document.querySelector('[data-syslog="order.sort.destination"]').click()`);await wait(`document.querySelector('tbody tr').dataset.logOrder==='page-11'`);

    // v3：真實 OrderDetail + iframe + 共用乘客卡／地圖／對話，HTTP/Maps 使用隔離資料。
    await run(`document.querySelector('[data-syslog="order.filter.all"]').click()`);await wait(`document.querySelectorAll('tbody tr').length===10`);
    await click('下一頁');await wait(`document.querySelectorAll('tbody tr').length===2`);
    await run(`window.beforeShrink=fixture.orders;fixture.orders=fixture.orders.slice(0,5)`);await click('重新整理');
    await wait(`document.querySelectorAll('tbody tr').length===5`);
    await run(`fixture.orders=beforeShrink`);await click('重新整理');await wait(`document.querySelectorAll('tbody tr').length===10`);
    await click('下一頁');await wait(`document.querySelectorAll('tbody tr').length===2`);
    assert.equal(await run(`document.querySelector('[data-syslog="order.delete"]')===null`),true);
    await run(`document.querySelector('[data-syslog="order.detail_open"]').click()`);
    await wait(`document.querySelector('iframe')?.contentDocument?.querySelector('.order-card')`);
    const fr=expr=>run(`(()=>{const w=document.querySelector('iframe').contentWindow,d=w.document;return (${expr});})()`);
    // 使用真正的滑鼠滾輪，避免 scrollIntoView 可越過 overflow:hidden 而誤判。
    const wheelDetailToBottom=async()=>{
      await fr(`(w.scrollTo(0,0),d.body.scrollTo(0,0))`);
      const before=await run(`({top:document.querySelector('.order-detail-dialog>header').getBoundingClientRect().top,scroll:document.scrollingElement.scrollTop})`);
      const point=await run(`(()=>{const r=document.querySelector('iframe').getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2};})()`);
      await send('Input.dispatchMouseEvent',{type:'mouseWheel',...point,deltaX:0,deltaY:500});
      await wait(`document.querySelector('iframe').contentDocument.body.scrollTop+document.querySelector('iframe').contentWindow.scrollY>0`);
      for(let i=0;i<20;i++){
        if(await fr(`d.querySelector('.order-timeline li:last-child').getBoundingClientRect().bottom<=w.innerHeight`))break;
        await send('Input.dispatchMouseEvent',{type:'mouseWheel',...point,deltaX:0,deltaY:500});
        await new Promise(r=>setTimeout(r,60));
      }
      assert.equal(await fr(`d.querySelector('.order-timeline li:last-child').getBoundingClientRect().bottom<=w.innerHeight`),true);
      assert.deepEqual(await run(`({top:document.querySelector('.order-detail-dialog>header').getBoundingClientRect().top,scroll:document.scrollingElement.scrollTop})`),before);
    };
    await wheelDetailToBottom();
    await send('Page.captureScreenshot',{format:'png'}).then(r=>fs.writeFileSync(path.join(temp,'timeline-desktop-wheel.png'),Buffer.from(r.data,'base64')));

    assert.equal(await fr(`d.querySelector('.rebook-button').disabled`),true);
    assert.deepEqual(await fr(`[...d.querySelectorAll('.order-timeline li>span')].map(e=>e.textContent)`),['乘客下單','派送司機　AAA-1111','司機拒絕　AAA-1111','派送司機　BBB-2222','行程完成']);
    assert.equal(await fr(`d.querySelector('.order-timeline time').textContent`),'2026/11/14 11:46:40');
    assert.deepEqual(await fr(`(()=>{const p=d.querySelector('.order-timeline .taxi-plate'),s=w.getComputedStyle(p);return {color:s.color,background:s.backgroundColor,display:s.display,compact:p.getBoundingClientRect().width<p.parentElement.getBoundingClientRect().width/2};})()`),{color:'rgb(181, 31, 50)',background:'rgb(255, 255, 255)',display:'inline-block',compact:true});

    assert.equal(await fr(`d.body.innerText.includes('本次搭乘已完成')`),false);
    assert.equal(await fr(`d.querySelector('.rebook-button').textContent`),'重新叫車');
    assert.equal(await fr(`w.getComputedStyle(d.querySelector('.order-card')).borderRightColor`),'rgb(196, 123, 139)');
    assert.equal(await fr(`d.querySelector('.driver-name').textContent==='TOYOTA RAV4 快照司機'&&d.body.innerText.includes('新戶券 · 100 元')`),true);
    await wait(`document.querySelector('iframe').contentDocument.querySelector('.order-map-canvas')`);
    await fr(`d.querySelector('.order-map-preview').click()`);
    await wait(`document.querySelector('iframe').contentDocument.querySelector('dialog[open] .order-map-canvas')`);
    assert.equal(await fr(`d.querySelector('dialog h2').textContent`),'行程軌跡');
    assert.equal(await fr(`w.__mapLines.filter(l=>l.map&&l.strokeWeight===4).every(l=>l.path.length===2)`),true);
    await fr(`d.querySelector('dialog [data-close]').click()`);
    await wait(`!document.querySelector('iframe').contentDocument.querySelector('dialog[open]')`);
    await fr(`(d.body.scrollTo(0,140),w.savedScroll=d.body.scrollTop,d.querySelector('.chat-entry').click())`);
    await wait(`document.querySelector('iframe').contentDocument.querySelectorAll('.chat-bubble').length===51`);
    assert.equal(await fr(`d.querySelector('.chat-composer').hidden`),true);
    assert.equal(await fr(`d.querySelectorAll('.chat-segment').length`),2);
    await fr(`d.querySelector('.chat-segment button').click()`);
    await wait(`document.querySelector('iframe').contentDocument.querySelectorAll('.chat-bubble').length===56`);
    assert.equal(await fr(`d.querySelectorAll('.chat-bubble img').length`),0);
    assert.equal(await fr(`d.querySelector('.chat-bubble a').rel`),'noopener noreferrer');
    await send('Page.captureScreenshot',{format:'png'}).then(r=>fs.writeFileSync(path.join(temp,'detail-chat.png'),Buffer.from(r.data,'base64')));
    await fr(`d.querySelector('.order-chat header button').click()`);
    assert.equal(await fr(`d.body.scrollTop===w.savedScroll`),true);
    await send('Page.captureScreenshot',{format:'png'}).then(r=>fs.writeFileSync(path.join(temp,'detail-card.png'),Buffer.from(r.data,'base64')));
    await send('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:false});
    await send('Page.captureScreenshot',{format:'png'}).then(r=>fs.writeFileSync(path.join(temp,'detail-390.png'),Buffer.from(r.data,'base64')));
    assert.equal(await fr(`d.documentElement.scrollWidth<=w.innerWidth`),true);
    await wheelDetailToBottom();
    await send('Page.captureScreenshot',{format:'png'}).then(r=>fs.writeFileSync(path.join(temp,'timeline-390.png'),Buffer.from(r.data,'base64')));
    await click('關閉');await wait(`!document.querySelector('dialog[open]')`);
    assert.equal(await run(`document.querySelectorAll('tbody tr').length`),2);
    await run(`window.detailDenied=true;document.querySelector('[data-syslog="order.detail_open"]').click()`);
    await wait(`document.querySelector('iframe')?.contentDocument?.querySelector('[role="alert"]')`);
    assert.equal(await fr(`d.querySelector('.order-card')===null`),true);
    await run(`window.detailDenied=false`);await fr(`d.querySelector('#detail>button').click()`);
    await wait(`document.querySelector('iframe').contentDocument.querySelector('.order-card')`);
    await click('關閉');await wait(`!document.querySelector('iframe')`);
    await run(`window.timelineFixture={incomplete:true,events:[{label:'其他訂單事件',occurredAt:null}]};document.querySelector('[data-syslog="order.detail_open"]').click()`);
    await wait(`document.querySelector('iframe')?.contentDocument?.querySelector('.order-timeline')`);
    assert.equal(await fr(`d.querySelector('.order-timeline').innerText.includes('歷程資料不完整')&&d.querySelector('.order-timeline').innerText.includes('時間未記錄')`),true);
    await click('關閉');await wait(`!document.querySelector('iframe')`);
    await run(`window.timelineFixture={incomplete:true,events:[]};document.querySelector('[data-syslog="order.detail_open"]').click()`);
    await wait(`document.querySelector('iframe')?.contentDocument?.querySelector('.order-timeline')`);
    assert.equal(await fr(`d.querySelector('.order-timeline').innerText.includes('尚無可顯示的歷程')`),true);
    await click('關閉');await wait(`!document.querySelector('iframe')`);
    console.log('PASS: v5.2 訂單編號／目的地雙向排序、事件順序與重複派送、時間格式、舊資料與空歷程、390px 排版。');
    await run(`window.holdDetail=true;document.querySelector('[data-syslog="order.detail_open"]').click()`);
    await wait(`typeof releaseDetail==='function'`);
    await run(`changeUser('different-admin');releaseDetail()`);
    await wait(`!document.querySelector('iframe')`);
    assert.equal(await run(`adminReads.every(p=>['ORDER_DETAIL','ORDER_MAP','ORDER_CHAT','ORDER_CHAT_SEGMENT','ORDER_CHAT_MESSAGES'].includes(p.action))`),true);
    console.log('PASS: v3 snapshot card, disabled rebook, map segments, 2 chat segments/earlier pages/XSS, read-only, back/close/page preservation, 390px, permission failure/retry and late response identity isolation.');
    await run(`fixture.drivers = [
      {id:'d',data:{name:'A',carColor:''}},
      {id:'c',data:{name:'B',phone:'0912000000',carPlate:'ZZZ',plateNumber:'OLD',avatar:'/fixture-avatar.svg',carColor:'黃',carMaker:'TOYOTA',carModel:'RAV4'}},
      {id:'b',data:{name:'C',carPlate:'AAA',avatar:'/missing-avatar.png',carColor:'水泥灰'}},
      {id:'a',data:{name:'D',plateNumber:'BBB',avatar:'https://images.unsplash.com/photo-1535713875002-d1d0cf377fde?w=150',carColor:'銀色'}}
    ];showView('drivers')`);
    await wait(`document.querySelector('[data-syslog="drivers.filter.ACTIVE"]')?.getAttribute('aria-pressed')==='true'`);
    await run(`document.querySelector('[data-syslog="drivers.filter.ALL"]').click()`);
    await wait(`document.querySelectorAll('tbody tr').length===4 && document.querySelectorAll('tbody img[src="/passenger-avatar-default.svg"]').length===3`);
    assert.equal(await run(`document.querySelector('thead th:first-child').textContent.trim()`),'勤務狀態');
    await run(`fixture.drivers.slice(0,3).forEach(({data},i)=>{
      data.createdAt={toDate:()=>new Date(Date.UTC(2026,10,10+i))};
      data.lastLoginAt={toDate:()=>new Date(Date.UTC(2026,10,20-i))};
      data.loginCount=[10,2,0][i];
    });reemitDrivers()`);
    await wait(`document.querySelector('tbody tr td:nth-last-child(3)').textContent==='10'`);
    await verifyLoginSorts('drivers');
    await run(`[...document.querySelectorAll('thead button')].find(b=>b.textContent==='司機').click()`);
    const dutySelector = "document.querySelector('tbody tr:first-child td:first-child .driver-duty')";
    const gray = 'rgb(129, 147, 171)', red = 'rgb(255, 119, 124)', green = 'rgb(102, 178, 146)';
    for (const [fields, label, color] of [
      [{tripStatus:'OFFLINE'}, '下線', gray],
      [{tripStatus:'IDLE'}, '空車', red],
      [{tripStatus:'IN_QUEUE'}, '排班中', red],
      [{tripStatus:'BUSY'}, '私人忙碌', 'rgb(182, 154, 242)'],
      [{tripStatus:'DISPATCHED'}, '收到派單', 'rgb(214, 179, 92)'],
      [{tripStatus:'EN_ROUTE'}, '前往上車地點', green],
      [{tripStatus:'ARRIVED'}, '已抵達', green],
      [{tripStatus:'IN_SERVICE'}, '載客中', green],
      [{tripStatus:0, status:'1'}, '下線', gray],
      [{status:'1'}, '空車', red],
      [{status:2}, '載客中', green],
      [{status:'WAIT_APPROVAL'}, '下線', gray],
      [{tripStatus:'NEW_STATE',status:'0'}, '未知', gray],
      [{}, '未知', gray]
    ]) {
      await run(`fixture.drivers[0].data = {name:'A', ...${JSON.stringify(fields)}}; reemitDrivers()`);
      await wait(`${dutySelector}?.textContent === ${JSON.stringify(label)} && getComputedStyle(${dutySelector}).color === ${JSON.stringify(color)}`);
    }
    console.log('PASS: 司機勤務五色八態、缺值與未知值、舊欄位及數字勤務值。');
    await wait(`document.querySelector('.list-pagination')?.textContent.includes('共 4 筆資料')`);
    assert.equal(await run(`document.querySelector('[data-syslog="pagination.previous"]').disabled && document.querySelector('[data-syslog="pagination.next"]').disabled`),true);
    await run(`fixture.drivers.push(...Array.from({length:9},(_,i)=>({id:'extra'+i,data:{name:'Extra '+i}})));reemitDrivers()`);
    await wait(`document.querySelectorAll('tbody tr').length===10`);
    await run(`document.querySelector('[data-syslog="pagination.next"]').click()`);
    await wait(`document.querySelectorAll('tbody tr').length===3 && document.querySelector('.list-pagination').textContent.includes('11 - 13')`);
    await fill('.list-pagination select','20');
    await wait(`document.querySelectorAll('tbody tr').length===13 && document.querySelector('[aria-current="page"]').textContent==='1'`);
    await run(`fixture.drivers.splice(4);reemitDrivers()`);
    await wait(`document.querySelectorAll('tbody tr').length===4`);
    assert.deepEqual(await run(`[...document.querySelectorAll('tbody td:nth-child(3)')].map(td=>td.textContent)`),
      ['', 'TOYOTA RAV4', '', '']);
    assert.equal(await run(`document.querySelector('tbody .order-plate')?.textContent`),'ZZZ');
    assert.equal(await run(`document.querySelectorAll('tbody .order-plate').length`),3);
    for (const [label,first] of [['帳號','a'],['帳號','d'],['車牌','d'],['車牌','c'],['司機','d'],['司機','a']]) {
      await run(`[...document.querySelectorAll('thead button')].find(b=>b.textContent==='${label}').click()`);
      await wait(`document.querySelector('tbody .passenger-identity img + div > div')?.textContent==='${first}'`);
    }
    await run(`Object.assign(fixture.drivers[0].data,{accountStatus:'PENDING'});Object.assign(fixture.drivers[2].data,{accountStatus:'SUSPENDED'});
      Object.assign(fixture.drivers[3].data,{accountStatus:'ARCHIVED'});reemitDrivers()`);
    await wait(`document.querySelector('[data-syslog="drivers.filter.SUSPENDED"]').textContent==='停用 (2)'`);
    await run(`window.confirm=()=>true;document.querySelector('[data-syslog="drivers.filter.ARCHIVED"]').click()`);
    await wait(`document.querySelectorAll('tbody tr').length===1 && document.querySelector('tbody td:nth-last-child(2) .status-pill').textContent==='已封存'`);
    await run(`document.querySelector('[data-syslog="drivers.status.SUSPENDED"]').click()`);
    await wait(`document.querySelector('[data-syslog="drivers.filter.SUSPENDED"]').textContent==='停用 (3)'`);
    await run(`document.querySelector('[data-syslog="drivers.filter.SUSPENDED"]').click()`);
    await wait(`document.querySelectorAll('tbody tr').length===3`);
    await run(`document.querySelector('[data-syslog="drivers.status.ARCHIVED"]').click()`);
    await wait(`document.querySelector('[data-syslog="drivers.filter.ARCHIVED"]').textContent==='封存 (1)'`);
    await run(`document.querySelector('[data-syslog="drivers.filter.ARCHIVED"]').click()`);
    await wait(`document.querySelectorAll('tbody tr').length===1`);
    await run(`document.querySelector('[data-syslog="drivers.status.ACTIVE"]').click()`);
    await wait(`document.querySelector('[data-syslog="drivers.filter.ACTIVE"]').textContent==='啟用 (2)'`);
    await run(`window.confirm=()=>false;document.querySelector('[data-syslog="drivers.filter.ALL"]').click();
      document.querySelector('[data-syslog="drivers.reload"]').click()`);
    await wait(`document.querySelectorAll('tbody tr').length===4`);
    assert.equal(await run(`[...document.querySelectorAll('option')].some(o=>o.textContent==='全部行程狀態')`),false);
    assert.equal(await run(`document.querySelector('table').textContent.includes('手機') || document.querySelector('table').textContent.includes('0912000000')`),false);
    await fill('input[placeholder^="搜尋司機"]','0912000000');
    await wait(`document.body.textContent.includes('找不到符合篩選條件的司機。')`);
    for (const query of ['toyota','rav4',' Toyota Rav4 ']) {
      await fill('input[placeholder^="搜尋司機"]',query);
      await wait(`document.querySelectorAll('tbody tr').length===1 && document.querySelector('.order-plate')?.textContent==='ZZZ'`);
    }
    await run(`document.querySelector('[data-syslog="drivers.filter.SUSPENDED"]').click()`);
    await wait(`document.body.textContent.includes('找不到符合篩選條件的司機。')`);
    await run(`document.querySelector('[data-syslog="drivers.filter.ALL"]').click()`);
    await wait(`document.querySelector('.order-plate')?.textContent==='ZZZ'`);
    await fill('input[placeholder^="搜尋司機"]','ZZZ');
    await wait(`document.querySelectorAll('tbody tr').length===1 && document.querySelector('.order-plate')?.textContent==='ZZZ'`);
    await run(`document.querySelector('button[data-syslog="drivers.edit"]').click()`);
    await wait(`document.querySelector('input[placeholder="ABC-1234"]')?.value==='ZZZ'`);
    assert.deepEqual(await run(`[...document.querySelectorAll('form .form-label')].map(el=>el.textContent)`),
      ['帳號','車牌','司機','廠牌','車款','備註']);
    assert.equal(await run(`document.querySelector('#driver-account').disabled`),true);
    assert.deepEqual(await run(`[...document.querySelectorAll('.driver-edit-fields input')].map(i=>[i.placeholder,i.required])`),
      [['ABC-1234',true],['行大運',true],['TOYOTA',false],['Altis',false]]);
    for (const width of [1440,390]) {
      await send('Emulation.setDeviceMetricsOverride',{width,height:844,deviceScaleFactor:1,mobile:false});
      await wait(`(()=>{const boxes=[...document.querySelectorAll('.driver-edit-fields input')].map(i=>i.getBoundingClientRect());
        return boxes[0].top===boxes[1].top && boxes[2].top===boxes[3].top && boxes[0].bottom<=boxes[2].top && boxes[2].right<=boxes[3].left &&
          boxes[0].right<=boxes[1].left && boxes.every(r=>r.width>60 && r.left>=0 && r.right<=innerWidth)})()`);
      // 模擬自動填寫工具在焦點欄位旁掛載的零高度節點。
      const measureFocus = (name, accessory) => run(`(() => {
        const fields = document.querySelector('.driver-edit-fields');
        const input = fields.querySelector('[name="${name}"]');
        input.focus();
        fields.querySelector('[data-autofill-fixture]')?.remove();
        if (${accessory}) {
          const host = document.createElement('span');
          host.dataset.autofillFixture = '';
          host.style.cssText = 'width:0;height:0';
          input.after(host);
        }
        const origin = fields.getBoundingClientRect().top;
        return [...fields.querySelectorAll('input')].map(el => el.getBoundingClientRect().top - origin);
      })()`);
      const positions = await measureFocus('carPlate', false);
      for (const name of ['carPlate', 'name', 'carMaker', 'carModel']) {
        const focused = await measureFocus(name, true);
        assert.deepEqual(focused, positions, width + 'px ' + name + ' focus');
      }
    }
    assert.equal(await run(`document.querySelectorAll('form select').length`),0);
    await run(`window.driverEdits=[];Object.assign(fixture.drivers[1].data,{tripStatus:'IN_QUEUE',accountStatus:'ACTIVE',name:'Updated'})`);
    await fill('[name="note"]','舊戶測試');
    await fill('input[name="carModel"]','');
    await run(`document.querySelector('form').requestSubmit()`);
    await wait(`!document.querySelector('form') && driverEdits.length===1`);
    assert.deepEqual(await run(`Object.keys(driverEdits[0]).sort()`),['carModel','note','updatedAt']);
    assert.equal(await run(`fixture.drivers[1].data.phone`),'0912000000');
    await run(`delete fixture.drivers[1].data.phone;reemitDrivers()`);
    await run(`document.querySelector('button[data-syslog="drivers.edit"]').click()`);
    await run(`document.querySelector('input[name="carPlate"]').focus()`);
    assert.equal(await run(`document.querySelector('[name="note"]').value`),'舊戶測試');
    await fill('[name="note"]','');
    await fill('input[name="carPlate"]','abc-1234');
    await run(`document.querySelector('input[name="name"]').focus()`);
    await wait(`document.querySelector('input[name="carPlate"]').value==='ABC-1234'`);
    await fill('input[name="name"]','新司機');
    assert.deepEqual(await run(`[document.querySelector('[name="carMaker"]').value,document.querySelector('[name="carModel"]').value]`),['TOYOTA','']);
    await fill('input[name="carMaker"]','Tesla');
    await fill('input[name="carModel"]','Model Y');
    await run(`document.querySelector('form').requestSubmit()`);
    await wait(`driverEdits.length===2 && !document.querySelector('form')`);
    assert.deepEqual(await run(`[driverEdits[1].carPlate,driverEdits[1].plateNumber,driverEdits[1].name,driverEdits[1].carMaker,driverEdits[1].carModel]`),
      ['ABC-1234','ABC-1234','新司機','Tesla','Model Y']);
    assert.equal(await run(`Object.hasOwn(fixture.drivers[1].data,'phone')`),false);
    assert.equal(await run(`fixture.drivers[1].data.note`),'');
    await fill('input[placeholder^="搜尋司機"]','ABC-1234');
    await wait(`document.querySelector('tbody td:nth-child(3)')?.textContent==='Tesla Model Y'`);
    assert.equal(await run(`[...document.querySelectorAll('button')].some(b=>b.textContent.includes('註冊新司機'))`),false);
    assert.equal(await run(`document.querySelector('[data-syslog="drivers.edit"]').textContent.trim()`),'編輯');
    console.log('PASS: 司機列表編輯文字按鈕、封存雙向恢復、輸入欄位焦點穩定、車牌大寫、手機保留及缺值儲存。');
    const openCreate = () => run(`document.querySelector('[data-syslog="drivers.create"]').click()`);
    const submitDriver = () => run(`document.querySelector('form button[type="submit"]').click()`);
    await openCreate();
    await wait(`document.querySelector('.modal-title')?.textContent==='新增司機資訊'`);
    assert.equal(await run(`document.querySelector('#driver-account').required`),true);
    await fill('#driver-account','invalid-email');
    await submitDriver();
    await wait(`alerts.at(-1)==='請輸入有效的 Email 地址' && !!document.querySelector('form')`);
    await fill('#driver-account',' Peter123@Example.COM ');
    await submitDriver();
    await wait(`document.querySelector('form') && document.body.textContent.includes('請填寫車牌與司機姓名')`);
    await fill('[name="carPlate"]','xyz-1234');
    await fill('[name="name"]','預建測試');
    await fill('[name="note"]','老闆提供');
    await submitDriver();
    await wait(`!document.querySelector('form') && document.querySelector('[data-syslog="drivers.filter.SUSPENDED"]').getAttribute('aria-pressed')==='true'`);
    const created = await run(`fixture.drivers.find(d=>d.id==='peter123@example.com').data`);
    assert.deepEqual([created.email,created.name,created.carPlate,created.plateNumber,created.note,created.accountStatus,created.tripStatus,created.loginCount],
      ['peter123@example.com','預建測試','XYZ-1234','XYZ-1234','老闆提供','PENDING','OFFLINE',0]);
    assert.equal(Object.hasOwn(created,'lastLoginAt'),false);
    assert.equal(await run(`document.body.textContent.includes('老闆提供')`),false);
    await openCreate();
    await fill('#driver-account','PETER123@example.com');
    await submitDriver();
    await wait(`alerts.at(-1)==='此司機帳號已存在'`);
    await run(`fixture.drivers.push({id:'racing@example.com',data:{name:'既有',accountStatus:'ACTIVE'}});alerts.length=0`);
    await fill('#driver-account','Racing@example.com');
    await fill('[name="name"]','第二位');
    await fill('[name="carPlate"]','ABC-123');
    await submitDriver();
    await wait(`alerts.at(-1)==='此司機帳號已存在' && !!document.querySelector('form')`);
    assert.deepEqual(await run(`fixture.drivers.find(d=>d.id==='racing@example.com').data`),{name:'既有',accountStatus:'ACTIVE'});
    await run(`document.querySelector('.modal-footer button[type="button"]').click()`);
    console.log('PASS: 預建小寫帳號、必填、備註只在表單顯示、登入零次、停用分類及兩種重複帳號檢查。');
    await run(`fixture.orders=fixture.orders.slice(0,2);fixture.orders.forEach((o,i)=>Object.assign(o.data,{
      status:'ACCEPTED',carPlate:i?'AAA-1000':'ZZZ-9000',driverName:i?'Zed':'Amy'
    }));showView('orders')`);
    await wait(`document.querySelectorAll('.order-driver').length===2`);
    for (const [key,firstPlate] of [['carPlate','AAA-1000'],['carPlate','ZZZ-9000'],['driverName','ZZZ-9000'],['driverName','AAA-1000']]) {
      await run(`document.querySelector('[data-syslog="order.sort.${key}"]').click()`);
      await wait(`document.querySelector('.order-plate')?.textContent==='${firstPlate}'`);
      assert.equal(await run(`document.querySelector('thead .passenger-heading button:has(svg)').dataset.syslog`),'order.sort.'+key);
    }
    console.log('PASS: 車號與司機獨立升降排序，司機頭像、帳號／車牌／司機排序與車款顯示。');
    assert.deepEqual(errors,[]);
    console.log('PASS: 訂單v2精簡標籤、時間下方特性、地圖URL／新分頁設定、無效座標隱藏與點擊sysLog；既有搜尋／排序／時區／分頁／預約回歸通過。');
    // 勤務地圖的篩選和排序固定，只有卡片捲動。
    await run(`fixture.drivers=Array.from({length:40},(_,i)=>({id:'driver-'+i,data:{
      name:'司機'+String(40-i).padStart(2,'0'),carPlate:'CAR-'+String(i+1).padStart(2,'0'),
      presenceStatus:i%2?'DISCONNECTED':'CONNECTED',tripStatus:'IDLE',
      currentLocation:{lat:25.03+i/1000,lng:121.53+i/1000,speed:[39,68,0][i]}
    }}));showDutyMap()`);
    await wait("document.querySelectorAll('.driver-map-item').length===40");
    for (const [plate, label] of [['CAR-01','39 km/h'],['CAR-02','68 km/h'],['CAR-03','靜止']]) {
      const speed = await run(`[...document.querySelectorAll('.driver-map-meta')].find(row => row.querySelector('input').value === ${JSON.stringify(plate)}).lastElementChild.textContent`);
      assert.equal(speed, label);
    }
    const firstPlate = "document.querySelector('.driver-map-item input').value";
    const sortBy = key => run(`document.querySelector('[data-syslog="dutyMap.sort.${key}"]').click()`);
    await run("document.querySelector('.driver-map-pick').click()");
    for (const [key,plate] of [['name','CAR-40'],['name','CAR-01'],['plateNumber','CAR-01'],['plateNumber','CAR-40'],['tripStatus','CAR-01'],['tripStatus','CAR-02']]) {
      await sortBy(key);
      await wait(firstPlate+'==='+JSON.stringify(plate));
      assert.equal(await run("document.querySelector('.driver-map-item.selected input').value"),'CAR-01');
      assert.equal(await run("document.querySelector('.duty-map-marker.selected .duty-marker-label').textContent.startsWith('CAR-01')"),true);
    }
    assert.equal(await run("Math.abs(document.querySelector('.duty-status-sort').getBoundingClientRect().right-document.querySelector('.duty-map-sort').getBoundingClientRect().right)<1"),true);
    await sortBy('plateNumber');
    await sortBy('plateNumber');
    await run("document.querySelector('.duty-map-filters button').click()");
    await wait("document.querySelectorAll('.driver-map-item').length===20");
    assert.equal(await run(firstPlate),'CAR-39');
    const headerTop = "document.querySelector('.duty-map-header').getBoundingClientRect().top";
    await run("Promise.all(document.querySelector('.map-overlay-panel').getAnimations().map(a=>a.finished)).then(()=>true)");
    const beforeScroll = await run(headerTop);
    const listPoint = await run("(()=>{const r=document.querySelector('.duty-map-list').getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2}})()");
    await send('Input.dispatchMouseEvent',{type:'mouseWheel',...listPoint,deltaX:0,deltaY:420});
    await wait("document.querySelector('.duty-map-list').scrollTop>0");
    assert.equal(await run(headerTop),beforeScroll);
    assert.equal(await run("document.querySelector('.map-overlay-panel').scrollTop"),0);
    await sortBy('name');
    await wait(firstPlate+'==="CAR-39"');
    assert.deepEqual(errors,[]);
    console.log('PASS: 勤務地圖司機與車牌升降排序、選車與 marker、分類後排序及長名單獨立捲動。');
    // Exercise the actual sidebar and workspace tabs with all five list components.
    await run(`showWorkspace()`);
    const pages = [
      ['司機管理','drivers.filter','SUSPENDED','ACTIVE'],
      ['乘客管理','users.filter','BANNED','ACTIVE'],
      ['訂單管理','order.filter','closed','serving'],
      ['優惠券管理','coupon.filter','invalid','valid'],
      ['優惠券結帳','settlement.filter','settled','unsettled']
    ];
    const clickReady = async selector => {
      const node = 'document.querySelector(' + JSON.stringify(selector) + ')';
      await wait(node + ' && !' + node + '.disabled');
      await run(node + '.click()');
    };
    const control = (group,value) => '[data-syslog="' + group + '.' + value + '"]';
    const pressed = async (group,value) => wait('document.querySelector(' +
      JSON.stringify(control(group,value)) + ')?.getAttribute("aria-pressed")==="true"');
    const onlyMap = "document.querySelectorAll('.workspace-tab-pill').length === 1 && document.querySelector('.workspace-tab-pill.active')?.title === '勤務地圖' && !!document.querySelector('.map-overlay-panel')";
    await wait(onlyMap);
    assert.equal(await run("document.querySelector('.logo-text').textContent"),'豐建車隊');
    assert.equal(await run("document.querySelector('.sidebar-menu button').title"),'勤務地圖');
    assert.equal(await run(`!!document.querySelector('[title="儀表板總覽"]')`),false);
    assert.equal(await run("document.querySelector('.admin-sidebar').getBoundingClientRect().width"),216);
    assert.equal(await run("!!document.querySelector('.tab-close-btn')"),false);
    await clickReady('.menu-item[title="司機管理"]');
    await clickReady('button[aria-label="關閉勤務地圖分頁"]');
    for (const collapsed of [false, true]) {
      if (collapsed) await clickReady('.sidebar-toggle-btn');
      await clickReady('.menu-item[title="勤務地圖"]');
      await wait("document.querySelector('.workspace-tab-pill.active').title==='勤務地圖'");
      assert.equal(await run("document.querySelector('.admin-sidebar').classList.contains('collapsed')"),collapsed);
      await clickReady('button[aria-label="關閉勤務地圖分頁"]');
    }
    await clickReady('.sidebar-toggle-btn');
    for (const [label,group,value,initial] of pages) {
      await clickReady('.menu-item[title="' + label + '"]');
      await pressed(group,initial);
      await clickReady(control(group,value));
      await pressed(group,value);
      if (group==='order.filter') {
        await fill('.order-subcategory','COMPLETED');
        await clickReady(control('order.tag','coupon'));
      }
      if (group==='settlement.filter') {
        await wait(`!!document.querySelector('.order-subcategory option[value="cab"]')`);
        await fill('.order-subcategory','cab');
      }
    }
    const iconStrokes = {
      '司機管理': 'rgb(16, 185, 129)',
      '乘客管理': 'rgb(248, 250, 252)',
      '訂單管理': 'rgb(99, 102, 241)',
      '優惠券管理': 'rgb(245, 158, 11)'
    };
    for (const nav of ['.workspace-tab-pill','.menu-item']) {
      for (const [label,group,value] of pages) {
        await clickReady(nav + '[title="' + label + '"]');
        await pressed(group,value);
        if (iconStrokes[label]) {
          for (const container of ['.menu-item', '.workspace-tab-pill']) {
            const selector = container + '[title="' + label + '"] > svg';
            const style = 'getComputedStyle(document.querySelector(' + JSON.stringify(selector) + '))';
            assert.equal(await run(style + '.stroke'), iconStrokes[label]);
            assert.equal(await run(style + '.backgroundColor'), 'rgba(0, 0, 0, 0)');
            assert.equal(await run(style + '.borderTopWidth'), '0px');
          }
        }
        if (group==='order.filter') {
          await wait(`document.querySelector('.order-subcategory').value==='COMPLETED'`);
          await pressed('order.tag','coupon');
        }
        if (group==='settlement.filter') await wait(`document.querySelector('.order-subcategory').value==='cab'`);
      }
    }
    for (const [label,group,,initial] of pages) {
      await clickReady('button[aria-label="關閉' + label + '分頁"]');
      await clickReady('.menu-item[title="' + label + '"]');
      await pressed(group,initial);
    }
    await clickReady('.btn-signout');
    await wait("!document.querySelector('.admin-shell')");
    await wait("!!document.querySelector('.login-card')");
    assert.equal(await run("document.querySelector('.login-card h1').textContent.trim()"), '豐建車隊');
    assert.equal(await run("document.querySelector('.login-card p').textContent.trim()"), '後台管理系統');
    assert.equal(await run("document.querySelectorAll('.login-card button').length"), 1);
    await run("window.popupEmail = 'guest@example.test'");
    await clickReady('.btn-google-login');
    await wait("document.querySelector('.login-card')?.textContent.includes('尚未被授權為後台管理員')");
    assert.equal(await run("!!document.querySelector('.admin-shell')"), false);
    await run("window.popupEmail = 'fixture@example.test'");
    await clickReady('.btn-google-login');
    await wait(onlyMap);
    console.log('PASS: 登入頁品牌與 Google 單一入口，未授權帳號顯示錯誤，授權帳號進入勤務地圖。');
    console.log('PASS: 還原登入及登出再登入只開勤務地圖，品牌、側欄寬度、手動收合及重開地圖通過。');
    console.log('PASS: 五個列表透過側欄及頁籤切換均保留分類、訂單子類及結帳司機，關閉重開恢復預設。');
    // Re-enter the fixture identity restored by a full browser reload.
    await run("changeUser('test-admin')");
    const go = title => clickReady('.menu-item[title="' + title + '"]');
    const sortCases = [
      ['勤務地圖', '[data-syslog="dutyMap.sort.tripStatus"]'],
      ['司機管理', 'thead th:first-child', 20],
      ['乘客管理', '[data-syslog="users.sort.number"]', 50],
      ['訂單管理', '[data-syslog="order.sort.destination"]', 100],
      ['優惠券管理', 'thead th:nth-child(3) button', 20],
      ['優惠券結帳', '[data-syslog="settlement.sort.carPlate"]', 50]
    ];
    async function openSortPage(title) {
      await go(title);
      if (title === '訂單管理') await clickReady(control('order.filter','all'));
      if (title === '優惠券結帳') await clickReady(control('settlement.filter','all'));
    }
    function descending(selector) {
      const node = 'document.querySelector(' + JSON.stringify(selector) + ')';
      return '!!' + node + '?.querySelector(".lucide-chevron-down") || ' + node + '?.textContent.includes("↓")';
    }
    const pageSizeSelector = '[aria-label="每頁顯示筆數"]';
    const expectSize = size => wait(`document.querySelector('${pageSizeSelector}')?.value === '${size}'`);
    for (const [title,selector,size] of sortCases) {
      await openSortPage(title);
      if (size) {
        await expectSize(10);
        await fill(pageSizeSelector, String(size));
      }
      await clickReady(selector);
      await clickReady(selector);
      await wait(descending(selector));
      if (size) await expectSize(size);
    }
    for (const [title,selector,size] of sortCases) {
      await openSortPage(title);
      await wait(descending(selector));
      if (size) await expectSize(size);
    }
    async function verifyRestoredSorts() {
      await wait("typeof showWorkspace === 'function' && !document.querySelector('.admin-shell')");
      await run("fixture.drivers=[{id:'demo',data:{name:'司機',tripStatus:'IDLE'}}];showWorkspace()");
      await wait(onlyMap);
      for (const [title,selector,size] of sortCases) {
        await openSortPage(title);
        await wait(descending(selector));
        if (size) await expectSize(size);
      }
    }
    await send('Page.reload');
    await verifyRestoredSorts();
    const exited = new Promise(resolve => chrome.once('exit', resolve));
    await send('Browser.close');
    await exited;
    // Chrome can leave its old ephemeral debugging port in the temp profile.
    fs.rmSync(path.join(profile,'DevToolsActivePort'), {force:true});
    await connectChrome();
    await send('Page.enable');
    await send('Page.navigate',{url:`http://127.0.0.1:${server.address().port}`});
    await verifyRestoredSorts();
    await clickReady('.btn-signout');
    await wait("!!document.querySelector('.login-card')");
    assert.equal(await run("Object.keys(localStorage).filter(key=>key.startsWith('lotus.listSort.') || key.startsWith('lotus.listPageSize.')).length"),0);
    await run("changeUser('test-admin')");
    await wait(onlyMap);
    assert.equal(await run("!!document.querySelector('.duty-map-sort svg')"),false);
    await go('司機管理');
    await wait("!!document.querySelector('thead .passenger-heading button:last-child .lucide-chevron-up')");
    for (const [title,,size] of sortCases) {
      if (!size) continue;
      await openSortPage(title);
      await expectSize(10);
    }
    console.log('PASS: 五個管理列表各自保留每頁筆數；切頁、重新整理、重開 Chrome 後還原，登出再登入均回到 10 筆。');
    console.log('PASS: 六個列表分別保留排序欄位與降冪，切頁、重載、關閉並重開 Chrome 均還原，登出再以同 UID 登入恢復預設。');
    console.log('sysLog auth/stream upload fixture PASS. Screenshots: '+temp);
  } finally {ws?.close();chrome.kill('SIGTERM');await new Promise(r=>server.close(r));}
})().catch(e=>{console.error(e);process.exitCode=1;});
