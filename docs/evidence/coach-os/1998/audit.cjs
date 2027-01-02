const pw=require('playwright-core'),assert=require('node:assert/strict')
;(async()=>{for(const k of ['chromium','webkit']){
const b=await pw[k].launch()
try{const p=await b.newPage({viewport:{width:1440,height:1000}})
p.setDefaultTimeout(2500)
await p.goto(require('node:url').pathToFileURL(process.cwd()+'/index.html').href)
await p.locator('#row2').focus();await p.keyboard.press('Enter')
await p.locator('#respond').focus();await p.keyboard.press('Enter');await p.keyboard.type('Test')
for(const width of [820,393,320,1440]){
await p.setViewportSize({width,height:700})
assert.equal(await p.locator('textarea').inputValue(),'Test')
assert.equal(await p.locator('[aria-current=true]').getAttribute('id'),'row2')
assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth-innerWidth),0)
}
p.once('dialog',d=>d.dismiss());await p.locator('#row3').click();assert.equal(await p.locator('textarea').inputValue(),'Test')
p.once('dialog',d=>d.accept());await p.locator('#row3').click();await p.locator('#respond').click();assert.equal(await p.locator('textarea').inputValue(),'')
await p.getByText('Отмена',{exact:true}).click()
await p.getByText('К списку',{exact:true}).click()
assert.equal(await p.evaluate(()=>document.activeElement.id),'row3')
await p.keyboard.press('Tab');assert.equal(await p.evaluate(()=>document.activeElement.id),'row4')
assert.ok(await p.evaluate(()=>getComputedStyle(document.activeElement).outlineStyle!=='none'))
console.log(k,'PASS')
}finally{await b.close()}
}})()
