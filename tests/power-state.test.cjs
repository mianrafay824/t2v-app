const fs = require('node:fs');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const nodes = new Map();
const element = (key) => {
 if (!nodes.has(key)) nodes.set(key, {id:key, innerHTML:'', textContent:'', value:'', className:'',dataset:{},classList:{toggle(){}},insertAdjacentHTML(p,h){this.innerHTML+=h;}});
 return nodes.get(key);
};
const c = vm.createContext({
 document:{querySelector:element,querySelectorAll:()=>[],addEventListener(){},visibilityState:'visible'},
 localStorage:{}, navigator:{}, clearInterval(){}, setInterval(){return 1;}, clearTimeout(){}, setTimeout(){return 1;}
});
const job = fs.readFileSync(require('node:path').join(__dirname, '..', 'app.js'),'utf8');
vm.runInContext(job,c);
const get = (s) => vm.runInContext(s,c);
const eq = (s,exp) => assert.equal(get(s),exp);
for (const s of ['','queued','local-script','importing','planning','writing','review','approved','rendering']) eq(`jobPower({Status:${JSON.stringify(s)}}).kind`,'local');
for (const s of ['done','failed','rejected','planned']) eq(`jobPower({Status:${JSON.stringify(s)}}).kind`,'idle');
for (const s of ['cloud','cloud-queued','cloud-rendering']) eq(`jobPower({Status:${JSON.stringify(s)}}).kind`,'cloud');
eq("jobPower({Status:'cloud',Updated:'1970-01-01T00:00:00Z'},1800000).overdue",true);
eq("jobPower({Status:'cloud',Updated:'1970-01-01T00:00:00Z'},1799999).overdue",false);
eq("jobPower({Status:'cloud-queued',Updated:'1970-01-01T00:00:00Z'},1800000).overdue",false);
eq("jobPower({Status:'custom'}).kind",'unknown');
eq("queuePower([{Status:'cloud-rendering'},{Status:'rendering'}],true)[0]",'Keep the laptop awake: 1 job needs it.');
eq("queuePower([{Status:'cloud-rendering'},{Status:'done'}],true)[1]",'ok');
eq("queuePower([{Status:'cloud-rendering'},{Status:'custom'}],true)[1]",'err');
eq("queuePower([],false)[1]",'');
get("rows=[{row:2,Status:'cloud',Updated:'1970-01-01T00:00:00Z'},{row:3,Status:'rendering'}]; powerFreshUntil=Date.now()+1000; openJob(2);");
assert.match(element('#j-power').textContent,/cloudTick/);
assert.match(element('#power-summary').textContent,/1 job needs it/);
get("powerFreshUntil=0; renderPower();");
assert.match(element('#j-power').textContent,/unconfirmed/);
assert.match(element('#power-summary').textContent,/old queue/);
get("caps={laptopScript:true}; $('#n-script').value='script'; $('#n-route').value='laptop'; countWords()");
assert.match(element('#n-count').textContent,/Keep the laptop awake/);
get("$('#n-route').value='cloud'; countWords()");
assert.match(element('#n-count').textContent,/does not need your laptop/);
// a laptop job and a Kaggle job in the queue together
eq("queuePower([{Status:'local-script'},{Status:'cloud-queued'}],true)[0]",'Keep the laptop awake: 1 job needs it.');
eq("queuePower([{Status:'cloud'},{Status:'cloud-rendering'}],true)[1]",'ok');
eq("queuePower([{Status:'review',Approve:false},{Status:'cloud'}],true)[1]",'err');
eq("jobPower({Status:'review',Approve:false}).text.startsWith('Waiting for approval')",true);
eq("label({Status:'cloud',Updated:new Date().toISOString()})[0]",'waiting for Apps Script');
eq("label({Status:'cloud-queued'})[0]",'queued on Kaggle');
eq("label({Status:'cloud-rendering'})[0]",'rendering on Kaggle');
eq("label({Status:'cloud',Updated:'1970-01-01T00:00:00Z'})[0]",'cloud start overdue');
console.log('PASS: all mocked state and rendered UI assertions.');
