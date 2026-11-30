(()=>{
const Core=(()=>{const module={exports:{}};const globalThis={};
// CSV UTF-8: кавычки, запятые и переводы строк внутри полей.
function parseCSV(text) {
  text = text.replace(/^\uFEFF/, '');
  const rows=[]; let row=[],field='',quoted=false,closed=false,started=false;
  for(let i=0;i<text.length;i++) {
    const c=text[i]; started=true;
    if(quoted) {
      if(c==='"') { if(text[i+1]==='"'){field+='"';i++;} else {quoted=false;closed=true;} }
      else field+=c;
    } else if(c===',') {row.push(field);field='';closed=false;}
    else if(c==='\r'||c==='\n') {row.push(field);rows.push(row);row=[];field='';closed=false;started=false;if(c==='\r'&&text[i+1]==='\n')i++;}
    else if(c==='"'&&!field&&!closed) quoted=true;
    else {if(closed||c==='"')throw Error('Неверные кавычки в CSV.');field+=c;}
    if(field.length>65536)throw Error('Слишком длинное поле CSV.');
  }
  if(quoted)throw Error('В CSV не закрыта кавычка.');
  if(started||row.length||field.length) {row.push(field);rows.push(row);}
  return rows;
}
function csvText(rows){return '\uFEFF'+rows.map(r=>r.map(v=>{v=String(v);return /[",\r\n]/.test(v)?'"'+v.replaceAll('"','""')+'"':v;}).join(',')).join('\r\n')+'\r\n';}
function sortingRows(text,source=0){
  const rows=parseCSV(text);
  if(JSON.stringify(rows.shift())!==JSON.stringify(['ключ','значение']))throw Error('Нужен заголовок CSV: ключ,значение');
  if(rows.length>50000)throw Error('Для браузерной демонстрации допускается до 50 000 записей.');
  return rows.map((r,i)=>{
    if(r.length!==2)throw Error(`Запись ${i+2}: нужны две колонки.`);
    if(!/^[+-]?\d+$/.test(r[0])||r[0].length>21)throw Error(`Запись ${i+2}: ключ должен быть целым числом.`);
    const key=BigInt(r[0]);
    if(key<-(2n**63n)||key>=2n**63n)throw Error(`Запись ${i+2}: ключ вне диапазона int64.`);
    if([...r[1]].length>4096)throw Error(`Запись ${i+2}: значение длиннее 4096 символов.`);
    return {key,value:r[1],order:i,source};
  });
}
const cmp=(a,b)=>a.key<b.key?-1:a.key>b.key?1:a.source-b.source||a.order-b.order;
class Heap {
  a=[];
  push(x){let i=this.a.push(x)-1;while(i){const p=(i-1)>>1;if(cmp(this.a[p].r,x.r)<=0)break;this.a[i]=this.a[p];i=p;}this.a[i]=x;}
  pop(){const first=this.a[0],last=this.a.pop();if(this.a.length){let i=0;while(i*2+1<this.a.length){let j=i*2+1;if(j+1<this.a.length&&cmp(this.a[j+1].r,this.a[j].r)<0)j++;if(cmp(last.r,this.a[j].r)<=0)break;this.a[i]=this.a[j];i=j;}this.a[i]=last;}return first;}
}
function merge(runs){const heap=new Heap(),out=[];runs.forEach((a,s)=>{if(a.length)heap.push({r:a[0],s,i:0});});while(heap.a.length){const {r,s,i}=heap.pop();out.push(r);if(i+1<runs[s].length)heap.push({r:runs[s][i+1],s,i:i+1});}return out;}
function sortRows(rows,m,k){
  if(!Number.isInteger(m)||m<1||m>250000||!Number.isInteger(k)||k<2||k>32)throw Error('M: 1–250 000; k: 2–32, только целые числа.');
  let runs=[];const stages=[];
  for(let i=0;i<rows.length;i+=m){const r=rows.slice(i,i+m).sort(cmp);runs.push(r);if(runs.length<=40)stages.push({kind:'run',name:`Серия ${runs.length}`,rows:r.length,keys:r.slice(0,20).map(v=>String(v.key))});}
  const initial=runs.length;let passes=0;
  while(runs.length>1){passes++;const next=[];for(let i=0;i<runs.length;i+=k){const g=runs.slice(i,i+k);next.push(g.length===1?g[0]:merge(g));}stages.push({kind:'pass',name:`Проход ${passes}`,inputs:runs.length,outputs:next.length});runs=next;}
  return {rows:runs[0]||[],initial,passes,stages};
}
function mergeFiles(texts){
  if(texts.length<1||texts.length>32)throw Error('Выберите от 1 до 32 файлов.');
  const runs=texts.map((t,s)=>sortingRows(t,s));
  if(runs.reduce((n,r)=>n+r.length,0)>50000)throw Error('Допускается не более 50 000 записей суммарно.');
  runs.forEach((r,s)=>{for(let i=1;i<r.length;i++)if(r[i].key<r[i-1].key)throw Error(`Файл ${s+1} не отсортирован по возрастанию ключа.`);});
  return {rows:merge(runs),initial:runs.length,passes:runs.length>1?1:0,stages:[{kind:'pass',name:'Прямое слияние',inputs:runs.length,outputs:1}]};
}
const FEATURES=['moisture','protein','impurity','density','storage_days','damage'];
const CENTERS=[14,12,3,750,90,2], SCALES=[2,2,1,25,30,.6];
const METHODS={scratch:'Обучение с нуля',aligned:'Согласованное предобучение',shifted:'Предобучение со сдвигом'};
function normalize(x){if(x.length!==6)throw Error('Нужно шесть признаков.');return x.map((v,i)=>{if(!Number.isFinite(v))throw Error('Пропуски, NaN и бесконечность недопустимы.');const z=(v-CENTERS[i])/SCALES[i];if(z<-3-1e-10||z>3+1e-10)throw Error(`Признак ${FEATURES[i]} выходит за учебные границы.`);return z;});}
function sigmoid(x){return x>=0?1/(1+Math.exp(-x)):Math.exp(x)/(1+Math.exp(x));}
function probability(model,x){const z=normalize(x);return sigmoid(z.reduce((s,v,i)=>s+v*model.weights[i],model.bias));}
function featureRows(text){const rows=parseCSV(text),names=rows.shift()||[];if(new Set(names).size!==names.length||!FEATURES.every(f=>names.includes(f)))throw Error('CSV должен содержать шесть обязательных столбцов без повторяющихся заголовков.');const ids=FEATURES.map(f=>names.indexOf(f));if(!rows.length)throw Error('В файле нет записей.');if(rows.length>50000)throw Error('Допускается до 50 000 строк.');return rows.map((r,i)=>{const x=ids.map(j=>{if(!r[j]?.trim())throw Error(`Запись ${i+2}: пустое число.`);if(!/^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/.test(r[j].trim()))throw Error(`Запись ${i+2}: неверный формат числа.`);return Number(r[j]);});normalize(x);return x;});}
function fit(base,x,y,steps){
  const model={weights:[...base.weights],bias:base.bias},z=x.map(normalize),history=[];
  for(let s=0;s<steps;s++){
    const grad=Array(6).fill(0);let gb=0,loss=0;
    z.forEach((r,i)=>{const a=r.reduce((v,k,j)=>v+k*model.weights[j],model.bias),err=sigmoid(a)-y[i];gb+=err;for(let j=0;j<6;j++)grad[j]+=r[j]*err;loss+=Math.max(a,0)+Math.log1p(Math.exp(-Math.abs(a)))-y[i]*a;});
    history.push(loss/z.length+.005*model.weights.reduce((a,w)=>a+w*w,0));
    for(let j=0;j<6;j++)model.weights[j]-=.2*(grad[j]/z.length+.01*model.weights[j]);model.bias-=.2*gb/z.length;
  }return {...model,history};
}
function metrics(y,p){let tp=0,tn=0,fp=0,fn=0,ll=0,br=0;y.forEach((a,i)=>{const pred=p[i]>=.5;if(a&&pred)tp++;else if(!a&&!pred)tn++;else if(!a&&pred)fp++;else fn++;const q=Math.max(1e-15,Math.min(1-1e-15,p[i]));ll-=a*Math.log(q)+(1-a)*Math.log1p(-q);br+=(p[i]-a)**2;});return {accuracy:(tp+tn)/y.length,f1:2*tp/Math.max(2*tp+fp+fn,1),log_loss:ll/y.length,brier:br/y.length,tp,tn,fp,fn};}
function compare(f,n,steps){if(![64,256,1024].includes(n)||![5,25,100].includes(steps))throw Error('Неизвестная конфигурация.');return Object.keys(METHODS).map(method=>{const model=fit(f.bases[method],f.train.x.slice(0,n),f.train.y.slice(0,n),steps);return {method,model,validation_log_loss:metrics(f.validation.y,f.validation.x.map(x=>probability(model,x))).log_loss,...metrics(f.test.y,f.test.x.map(x=>probability(model,x)))};});}

return {parseCSV,FEATURES,featureRows,normalize,fit,probability,metrics};})();
function number(v){if(!String(v).trim()||!Number.isFinite(Number(v)))throw Error('Введите конечное число.');return Number(v);}function integer(v,a,b){const n=number(v);if(!Number.isInteger(n)||n<a||n>b)throw Error('Нужно целое число от '+a+' до '+b+'.');return n;}
function compute(v){const n=integer(v.steps,1,100),rows=Core.parseCSV(v.csv),names=rows.shift();if(names.join(',')!==[...Core.FEATURES,'label'].join(','))throw Error('Сохраните семь столбцов примера, включая label.');if(!rows.length||rows.length>100)throw Error('Нужно от 1 до 100 записей.');if(rows.some(r=>r.length!==7||!['0','1'].includes(r[6])))throw Error('label должен быть 0 или 1; в каждой строке семь полей.');const x=Core.featureRows(v.csv),y=rows.map(r=>+r[6]),z=x.map(Core.normalize),gradient=Core.FEATURES.map((_,j)=>z.reduce((s,r,i)=>s+r[j]*(.5-y[i]),0)/x.length),model=Core.fit({weights:Array(6).fill(0),bias:0},x,y,n),probs=x.map(r=>Core.probability(model,r)),loss=Core.metrics(y,probs).log_loss+.005*model.weights.reduce((s,a)=>s+a*a,0);return {metrics:{'Шагов':n,'Потери до обучения':Math.log(2),'Потери после обучения':loss,'Смещение b':model.bias},tables:[{title:'Преобразование признаков и коэффициенты',columns:['Признак','Норм. первая запись','Первый градиент','Итоговый вес'],rows:Core.FEATURES.map((f,j)=>[f,z[0][j],gradient[j],model.weights[j]])},{title:'Ответ модели',columns:['Запись','Метка','Вероятность класса 1','Класс при пороге 0,5'],rows:probs.map((p,i)=>[i+1,y[i],p,+(p>=.5)])}],note:'Шаг обучения 0,2; L2 = 0,01. Потери посчитаны после последнего обновления. Это учебная выборка, её результат не оценивает качество на новых данных.'};}
const spec={"title": "Шаги обучения классификатора", "description": "Начальная модель имеет нулевые коэффициенты. Расчёт показывает нормализацию, градиент первого шага и изменение функции потерь.", "fields": [{"name": "csv", "label": "Учебная выборка · шесть признаков и label", "value": "moisture,protein,impurity,density,storage_days,damage,label\n14,12,3,750,90,2,0\n16,10,4,725,120,2.6,1\n12,14,2,775,60,1.4,0", "type": "textarea"}, {"name": "steps", "label": "Число шагов · 1–100", "value": "5", "type": "number"}], "filename": "Результат — Шаги обучения классификатора"};
if(typeof document==="undefined"){module.exports={compute,spec};return;}
const root=document.querySelector('[data-code-lab]');
if(root){
 const el=(tag,text,cls)=>{const n=document.createElement(tag);if(text!==undefined)n.textContent=text;if(cls)n.className=cls;return n;};
 const form=root.querySelector('form'),fields=root.querySelector('.cl-fields'),out=root.querySelector('.cl-output'),status=root.querySelector('.cl-status');let last=null;
 for(const f of spec.fields){const label=el('label',f.label),input=el(f.options?'select':f.type==='textarea'?'textarea':'input');input.name=f.name;input.id='cl-'+f.name;
  if(f.options)for(const [v,t] of f.options){const o=el('option',t);o.value=v;input.append(o);}else if(f.type!=='textarea'){input.type=f.type||'text';if(f.type==='number')input.step='any';}
  input.value=f.value; if(f.type==='textarea'){input.rows=7;input.spellcheck=false;label.className='cl-wide';}label.htmlFor=input.id;label.append(input);fields.append(label);
 }
 const fmt=v=>v===null?'—':typeof v==='number'?Number.isInteger(v)?String(v):Number(v.toPrecision(7)).toLocaleString('ru-RU',{maximumFractionDigits:7}):String(v);
 function draw(result){out.replaceChildren();const metrics=el('div',undefined,'cl-metrics');for(const [k,v] of Object.entries(result.metrics||{})){const n=el('div');n.append(el('span',k),el('strong',fmt(v)));metrics.append(n);}out.append(metrics);
  for(const t of result.tables||[]){out.append(el('h4',t.title));const wrap=el('div',undefined,'cl-scroll'),table=el('table'),head=el('thead'),hr=el('tr');for(const c of t.columns)hr.append(el('th',c));head.append(hr);table.append(head);const body=el('tbody');for(const row of t.rows.slice(0,300)){const tr=el('tr');for(const c of row)tr.append(el('td',fmt(c)));body.append(tr);}table.append(body);wrap.append(table);out.append(wrap);if(t.rows.length>300)out.append(el('p','Показаны первые 300 строк; полный результат доступен в JSON.'));}
  if(result.note)out.append(el('p',result.note,'cl-note'));
 }
 function run(){try{const values=Object.fromEntries(spec.fields.map(f=>[f.name,form.elements.namedItem(f.name).value]));last=compute(values);draw(last);status.textContent='Расчёт выполнен. Измените данные и запустите снова.';status.dataset.state='success';root.querySelector('[data-cl-download]').disabled=false;}catch(e){last=null;out.replaceChildren();status.textContent=e.message;status.dataset.state='error';root.querySelector('[data-cl-download]').disabled=true;}}
 form.addEventListener('submit',e=>{e.preventDefault();run();});root.querySelector('[data-cl-reset]').onclick=()=>{for(const f of spec.fields)form.elements.namedItem(f.name).value=f.value;run();};
 root.querySelector('[data-cl-download]').onclick=()=>{if(!last)return;const blob=new Blob([JSON.stringify(last,null,2)],{type:'text/plain;charset=utf-8'}),u=URL.createObjectURL(blob),a=el('a');a.href=u;a.download=spec.filename+'.json';document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(u),3000);};run();
}

})();