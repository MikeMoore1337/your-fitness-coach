// Run only with an isolated, disposable YFC dev API + PostgreSQL on loopback.
const { chromium, webkit, expect } = require('@playwright/test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const baseURL = 'http://127.0.0.1:18408'
const out = process.env.UX08_RESULTS
if (!out || !fs.existsSync(out)) throw Error('Укажите отдельную папку UX08_RESULTS')
const id = Date.now()
const results = []
const field = key => '#nutrition-quick-' + key
function disclose(){
  const time = document.querySelector('#nutrition-quick-time').closest('.ui-field')
  const source = document.querySelector('#nutrition-quick-source').closest('.ui-field')
  time.id='time-field'
  source.id='source-field'
  const toggle = document.createElement('button')
  toggle.type='button'
  toggle.className='ui-button ui-button--secondary'
  toggle.style.cssText='min-height:44px;width:100%;border:1px solid currentColor;border-radius:12px;background:transparent;color:inherit'
  toggle.setAttribute('aria-controls','time-field source-field')
  time.before(toggle)
  function show(open){
    for (const el of [time,source]) el.style.display=open?'':'none'
    toggle.style.gridColumn=open?'1 / -1':''
    toggle.textContent=open?'Скрыть время и источник':'Время и источник'
    toggle.setAttribute('aria-expanded',String(open))
  }
  show(false)
  toggle.onclick=()=>show(toggle.getAttribute('aria-expanded')==='false')
}
async function run(browser,engine,width,theme,uid){
  const touch=width<700,height=touch?852:900
  const context=await browser.newContext({baseURL,viewport:{width,height},locale:'ru-RU',timezoneId:'Europe/Moscow',colorScheme:theme,hasTouch:touch,isMobile:touch,serviceWorkers:'block',reducedMotion:'reduce'})
  const login=await context.request.post('/api/v1/auth/dev-login',{data:{telegram_user_id:uid,full_name:'Тест формы'}})
  assert.equal(login.status(),200)
  const {access_token:token}=await login.json()
  const p=await context.newPage()
  const errors=[]
  p.on('pageerror',e=>{errors.push(e.message);console.error(engine,width,theme,e.name,e.message.slice(0,120))})
  p.setDefaultTimeout(7500)
  await p.addInitScript(({theme,token})=>{sessionStorage.setItem('fit_access_token',token);localStorage.setItem('app-theme',theme)},{token,theme})
  const tasks=['snack','meal']
  for(let trial=0;trial<2;trial++) for(const task of tasks) {
    const order=(trial+tasks.indexOf(task)+(theme==='light'?1:0))%2?'BA':'AB'
    for(const variant of order){
      const detail=task==='meal'
      await p.goto('/app?section=nutrition&quick_add=food')
      const form=p.locator('.nutrition-quick-add')
      const input=k=>p.locator(field(k))
      await expect(input('calories')).toBeFocused()
      if(variant==='B')await p.evaluate(disclose)
      await p.evaluate(()=>document.fonts.ready)
      await expect(input('calories')).toBeFocused()
      await expect(input('source')).toHaveValue('manual')
      await expect(input('time')).toHaveValue('')
      const initial=await form.evaluate(el=>{
        const visible=[...el.querySelectorAll('input,select')].filter(n=>n.getClientRects().length)
        const fits=n=>{const r=n.getBoundingClientRect();return r.top>=0&&r.bottom<=innerHeight}
        return {visible:visible.length,inViewport:visible.filter(fits).length,saveVisible:fits(el.querySelector('[type=submit]'))}
      })
      assert.equal(initial.visible,variant==='A'?7:5)
      const slug=[engine,width,theme,variant].join('-')
      if(task==='snack'&&!trial) await p.screenshot({path:path.join(out,slug+'.png')})
      await p.evaluate(()=>{
        const form=document.querySelector('.nutrition-quick-add')
        const stats=window.stats={focus:[],scroll:0,errors:0,clicks:0}
        document.addEventListener('focusin',e=>{if(form.contains(e.target))stats.focus.push(e.target.id.replace('nutrition-quick-','')||e.target.type)},true)
        form.addEventListener('invalid',()=>stats.errors++,true)
        form.addEventListener('click',()=>stats.clicks++,true)
        document.addEventListener('scroll',e=>{if(e.target===document||e.target.contains(form)||form.contains(e.target))stats.scroll++},true)
      })
      const press=async el=>touch?el.tap():el.click()
      const start=performance.now()
      await input('calories').fill(detail?'540':'320')
      if(detail){
        if(variant==='B')await press(form.getByRole('button',{name:'Время и источник'}))
        await input('time').fill('12:35')
        await input('source').selectOption('restaurant')
        for(const [key,value] of [['protein','31'],['fat','20'],['carbs','59']]){
          await press(input(key))
          await input(key).fill(value)
        }
      }
      const received=p.waitForResponse(r=>r.url().endsWith('/nutrition/diary/entries')&&r.request().method()==='POST')
      await press(form.locator('button[type=submit]'))
      const reply=await received
      const elapsedMs=Math.round(performance.now()-start)
      assert.ok(reply.ok(),'HTTP '+reply.status())
      const entry=await reply.json()
      const stats=await p.evaluate(()=>window.stats)
      const saved=await context.request.get('/api/v1/nutrition/diary?diary_date='+entry.diary_date,{headers:{Authorization:'Bearer '+token}})
      assert.ok(saved.ok())
      const copy=(await saved.json()).meals.flatMap(m=>m.entries).find(x=>x.id===entry.id)
      assert.ok(copy)
      assert.equal(copy.nutrition_source,detail?'restaurant':'manual')
      assert.equal(copy.logged_at?.slice(0,5)??null,detail?'12:35':null)
      assert.equal(Number(copy.nutrition.energy_kcal),detail?540:320)
      assert.deepEqual(['protein_g','fat_g','carbs_g'].map(k=>copy.nutrition[k]===null?null:Number(copy.nutrition[k])),detail?[31,20,59]:[null,null,null])
      await expect(form).toHaveCount(0)
      assert.equal(errors.length,0)
      results.push({engine,width,height,theme,input:touch?'touch':'mouse',task,variant,trial:trial+1,order,...initial,...stats,disclosures:Number(detail&&variant==='B'),corrections:0,elapsedMs,success:true})
      fs.writeFileSync(path.join(out,'results.json'),JSON.stringify(results,null,2)+'\n')
    }
  }
  await context.close()
}
async function main(){
  let i=0
  for(const [engine,type] of Object.entries({webkit,chromium})){
    const b=await type.launch()
    try{ for(const width of [1440,393]) for(const theme of ['dark','light']){
      await run(b,engine,width,theme,id+i++)
      console.log(engine,b.version(),width,theme,results.length)
    } } finally {await b.close()}
  }
}
if(require.main===module)main().catch(e=>{console.error(e);process.exitCode=1})
module.exports={disclose}
