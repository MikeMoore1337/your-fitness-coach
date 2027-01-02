const pw=require('playwright-core'),assert=require('node:assert/strict'),fs=require('fs')
const url=require('url').pathToFileURL(process.cwd()+'/index.html').href
fs.mkdirSync('screens',{recursive:true})
async function run(k){
const b=await pw[k].launch()
try{
console.log(k,b.version())
for(let [width,height] of [[393,852],[1440,1000],[820,960],[1920,1080]])for(let theme of ['light','dark']){
const p=await b.newPage({viewport:{width,height},hasTouch:width===393,reducedMotion:'reduce'})
p.setDefaultTimeout(2500);let errors=[];p.on('pageerror',e=>{errors.push(e.message);console.error(e.message)})
await p.goto(url);await p.evaluate(()=>document.fonts.ready)
const l=s=>p.locator(s),click=s=>l(s).first().click(),btn=t=>p.getByRole('button',{name:t,exact:true}).click()
if(theme==='dark')await click('#theme')
let full=width===393||width===1440
async function shot(name){
assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth-innerWidth),0,name)
assert.ok(await l('textarea').count()<=1)
if((full&&['list','selected','preview'].includes(name))||name==='selected'||(k==='chromium'&&full))await p.screenshot({path:'screens/'+[k,width,theme,name].join('-')+'.png',fullPage:true})
}
await shot('list');await click('.row');await shot('selected')
await click('#private');await l('textarea').fill('Обсудить график на встрече.');await shot('note');await btn('Сохранить заметку');await click('#respond')
assert.equal(await l('textarea').inputValue(),'')
await l('textarea').fill('Да, оставим вес прежним. Запиши, сколько повторений осталось в запасе.')
await btn('Добавить задание');await l('label input').first().fill('Указать запас после приседаний');await l('input[type=datetime-local]').fill('2027-01-08T17:00')
await shot('reply');await btn('Проверить ответ');assert.ok(!(await l('#stage').innerText()).includes('график'));await shot('preview')
await btn('Изменить');await btn('Проверить ответ');await btn('Отправить клиенту');await shot('sent')
assert.match(await l('#waiting').innerText(),/21/);await click('#stage .primary');assert.match(await l('#person').innerText(),/Илья/);await btn('К списку');await click('#past');await click('.row');await shot('history');assert.equal(await l('#respond').count(),0)
async function sample(i,n=22){await btn('Сценарии');await l('#size').selectOption(String(n));await l('#sample').selectOption({index:i});await btn('Показать')}
for(let i=2;i<=7;i++){await sample(i);await shot(['','','missing','denied','loading','error','nutrition','long'][i])}
for(let n of [0,1,22,49,50,51,60,100,120]){
await sample(0,n);if(n<2)await shot(n?'single':'empty')
if(!n)continue
let ids=[]
for(let j=0;j<Math.ceil(n/6);j++){if(j)await l('#pager').selectOption(String(j));ids.push(...await l('.row').evaluateAll(a=>a.map(x=>x.id)))}
assert.deepEqual(ids,Array.from({length:n},(_,i)=>'row'+(i+1)))
await click('#row'+n);await btn('К списку');assert.equal(await p.evaluate(()=>document.activeElement.id),'row'+n)
}
await l('#query').fill('Мирный');await l('#week').selectOption('1');assert.equal(await l('.row').count(),2)
await click('.row');await p.goBack();assert.equal(await p.evaluate(()=>document.activeElement.id),'row14');await p.goForward();await p.reload();assert.match(await l('#person').innerText(),/Мирный/)
await p.evaluate(()=>document.documentElement.style.fontSize='200%');assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth-innerWidth),0,'200%')
await p.evaluate(()=>document.documentElement.style.fontSize='');await sample(0,49);await l('#pager').selectOption('8');await click('#row49');await btn('Проверено без ответа');await btn('Завершить проверку');await btn('К списку');assert.equal(await l('#pager').inputValue(),'7');assert.equal(await l('.row').count(),6)
await sample(1);await click('#respond');await l('textarea').fill('Черновик');p.once('dialog',d=>d.dismiss());await btn('К списку');assert.equal(await l('textarea').inputValue(),'Черновик');p.once('dialog',d=>d.accept());await btn('Отмена');await btn('Запись тренировки');await btn('К анкете');await btn('Программа тренировок');await btn('К анкете');assert.match(await l('#person').innerText(),/Вера/)
assert.deepEqual(errors,[]);console.log('PASS',k,width,theme);await p.close()
}
}finally{await b.close()}}
Promise.all(['chromium','webkit'].map(run)).catch(e=>{console.error(e);process.exitCode=1})
