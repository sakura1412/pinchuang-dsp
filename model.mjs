
// Shared rules for the offline workspace and the team server.
function fresh(){return {seq:0,accounts:[],rows:[],requests:[],imports:[],audit:[],notes:[],plans:[]}}
function apply(data,action,user,now){
 const fail=(msg,status=400)=>{throw Object.assign(new Error(msg),{status})};
 if(!user||!['operator','reviewer'].includes(user.role))fail('当前角色只能查看数据',403);
 if(!action||typeof action!=='object'||Array.isArray(action))fail('请检查提交内容');
 const {type}=action;
 if((['decision','planDecision'].includes(type)?'reviewer':'operator')!==user.role)fail('当前角色无权执行此操作',403);
 const str=(v,n,label)=>{
  if(typeof v!=='string'||!v.trim()||v.trim().length>n||/[\u0000-\u001f\u007f]/.test(v))fail(`${label}需填写 1 至 ${n} 个字符，不能含控制符`);
  return v.trim()
 };
 const num=(v,max,precision,label)=>{
  if(typeof v!=='number'||!Number.isFinite(v)||v<0||v>max||Math.round(v*precision)/precision!==v)fail(`${label}格式或取值范围不正确`);
  return v
 };
 const idval=(v,label)=>{if(typeof v!=='string'||!/^[A-Za-z0-9_-]{1,40}$/.test(v))fail(label+'应为 1 至 40 位数字、字母、下划线或短横线');return v};
 const by=user.name,at=now,today=new Date(Date.parse(now)+28800000).toISOString().slice(0,10);
 const next=prefix=>prefix+String(++data.seq).padStart(5,'0');
 const note=(title,target,detail,account='')=>data.audit.unshift({id:next('L'),by,at,title,target,detail,account,role:user.role});
 const find=id=>data.accounts.find(a=>a.id===id)||fail('账户不存在，请刷新');
 const cap=v=>num(v,1e9,100,'月预算')||fail('月预算必须大于 0');
 const target=v=>num(v,1e8,100,'目标转化成本');
 const name=v=>str(v,60,'账户名称'),owner=v=>str(v,64,'负责人');
 const reserved=(a,month)=>(data.plans||[]).filter(p=>p.account===a.id&&p.start.slice(0,7)===month&&['approved','linked'].includes(p.state)).reduce((s,p)=>s+Math.round(p.amount*100),0);
 if(type==='plan'){
  const a=find(action.account),amount=cap(action.amount);
  const {start,end}=action;
  for(const dt of [start,end])if(typeof dt!=='string'||!/^\d{4}-\d\d-\d\d$/.test(dt)||dt<'2000-01-01'||!Number.isFinite(Date.parse(dt))||new Date(dt).toISOString().slice(0,10)!==dt)fail('请选择有效排期');
  if(start>end||start.slice(0,7)!==end.slice(0,7))fail('单份计划需在同一自然月内，跨月请拆分申请');
  if(reserved(a,start.slice(0,7))+Math.round(amount*100)>Math.round(a.cap*100))fail('当前月可分配额度不足，请先调额或降低计划预算');
  const title=str(action.title,60,'计划名称'),goal=str(action.goal,180,'投放目标和安排');
  const id=next('P');
  (data.plans??=[]).unshift({id,account:a.id,title,goal,amount,start,end,state:'pending',by,at});
  note('提交投放计划',title,id+' · '+a.name+' · '+start+' 至 '+end+' · ¥'+amount,a.id)
 }else if(['planDecision','linkAd','cancelPlan'].includes(type)){
  const p=(data.plans||[]).find(p=>p.id===action.id);
  if(!p)fail('未找到该计划');
  const a=find(p.account);
  if(type==='planDecision'){
   if(p.by===by)fail('申请人不能审批自己的计划',403);
   if(p.state!=='pending'||typeof action.approve!=='boolean')fail('请核对计划状态及审批结论');
   if(action.approve&&reserved(a,p.start.slice(0,7))+Math.round(p.amount*100)>Math.round(a.cap*100))fail('同期已批计划占用额度，当前可分配预算不足');
   const comment=str(action.comment,200,'审批意见');
   Object.assign(p,{comment,decidedBy:by,decidedAt:at,state:action.approve?'approved':'rejected'});
   note(action.approve?'通过投放计划':'驳回投放计划',p.title,p.id+' · '+comment,a.id)
  }else if(type==='cancelPlan'){
   if(!['pending','approved'].includes(p.state)||by!==p.by)fail('限本人撤回尚未关联广告的计划',403);
   p.state='cancelled';p.cancelledAt=at;note('撤回计划',p.title,p.id+' · '+a.name,a.id)
  }else{
   if(p.state!=='approved')fail('只能为已批准且待关联的计划登记广告');
   const campaign=idval(action.campaign,'广告 ID');
   if(data.plans.some(x=>x.account===p.account&&x.campaign===campaign&&x.start<=p.end&&p.start<=x.end))fail('此广告在排期内已经关联其他计划');
   Object.assign(p,{campaign,linkedBy:by,linkedAt:at,state:'linked'});
   note('关联媒体广告',p.title,p.id+' · '+a.media+' · 广告 '+campaign,a.id)
  }
 }else if(type==='account'){
  const media=action.media;
  if(!['巨量引擎','腾讯广告'].includes(media))fail('请先选择媒体');
  const code=idval(action.code,'账户 ID');
  if(data.accounts.some(a=>a.media===media&&a.code===code))fail('该媒体账户已存在');
  const a={media,code,name:name(action.name),client:str(action.client,50,'客户名称'),owner:owner(action.owner),cap:cap(action.cap),target:target(action.target??0),id:next('A')};
  data.accounts.push(a);
  note('新增账户',a.name,`${a.client} · ${a.media} ${code} · 负责人 ${a.owner} · 月预算 ¥${a.cap} · 目标成本 ${a.target||'未设置'}`,a.id)
 }else if(type==='edit'){
  const a=find(action.account),fields={name:name(action.name),owner:owner(action.owner),target:target(action.target)};
  const changes=Object.entries({name:'账户名称',owner:'负责人',target:'目标成本'}).filter(([k])=>fields[k]!==a[k]).map(([k,label])=>`${label} ${a[k]} → ${fields[k]}`);
  if(!changes.length)fail('账户资料没有变动');
  Object.assign(a,fields);note('编辑账户',a.name,changes.join(' · '),a.id)
 }else if(type==='budget'){
  const a=find(action.account),value=cap(action.cap),reason=str(action.reason,200,'申请理由');
  if(a.cap===value)fail('新预算与当前相同');
  if(data.requests.some(r=>r.account===a.id&&r.status==='pending'))fail('该账户有待审批的申请，请勿重复提交');
  const id=next('B');
  data.requests.unshift({id,account:a.id,before:a.cap,after:value,reason,status:'pending',by,at});
  note('申请调额',a.name,`${id} · ¥${a.cap} → ¥${value} · ${reason}`,a.id)
 }else if(type==='decision'||type==='withdraw'){
  const r=data.requests.find(x=>x.id===action.id);
  if(!r||r.status!=='pending')fail('该申请已处理或不存在');
  const a=find(r.account),cancel=type==='withdraw';
  if(cancel&&by!==r.by)fail('只可撤回本人的申请',403);
  if(type==='decision' && r.by===user.name)fail('申请人不能审批本人的申请',403);
  if(!cancel&&typeof action.approve!=='boolean')fail('未选择审批结论');
  const comment=cancel?'申请人撤回':str(action.comment,200,'审批意见'),ok=!cancel&&action.approve;
  if(ok&&r.before!==a.cap)fail('预算已变动，请撤回后重新申请',409);
  if(ok){
   const months=new Set((data.plans||[]).filter(p=>p.account===a.id&&p.end>=today.slice(0,7)+'-01').map(p=>p.start.slice(0,7)));
   for(const m of months)if(reserved(a,m)>Math.round(r.after*100))fail('新额度低于 '+m+' 已审批计划的预算合计');
   a.cap=r.after
  }
  Object.assign(r,{status:cancel?'withdrawn':ok?'approved':'rejected',closedBy:by,closedAt:at,comment});
  note(cancel?'撤回调额':ok?'通过调额':'驳回调额',a.name,`${r.id} · 申请 ¥${r.before} → ¥${r.after} · ${comment}`,a.id)
 }else if(type==='follow'){
  const a=find(action.account),text=str(action.text,250,'跟进记录');
  data.notes.unshift({id:next('N'),at,by,account:a.id,text});
  note('记录跟进',a.name,text,a.id)
 }else if(type==='import'){
  const file=str(action.file,120,'文件名');
  if(!Array.isArray(action.rows)||!action.rows.length||action.rows.length>1000)fail('一次可导入 1 至 1000 行');
  const key=r=>r.account+'|'+r.campaign+'|'+r.date,existing=new Map(data.rows.map((r,i)=>[key(r),i])),seen=new Set();
  const accounts=new Set(data.accounts.map(a=>a.id));
  let added=0,updated=0;
  const rows=action.rows.map((r,i)=>{
   if(!r||!accounts.has(r.account))fail(`第 ${i+1} 行账户不存在`);
   if(typeof r.date!=='string'||!/^\d{4}-\d\d-\d\d$/.test(r.date)||r.date<'2000-01-01'||r.date>today||!Number.isFinite(Date.parse(r.date))||new Date(r.date).toISOString().slice(0,10)!==r.date)fail(`第 ${i+1} 行日期无效`);
   const v={account:r.account,date:r.date,campaign:idval(r.campaign,'广告 ID'),name:str(r.name,80,'广告名称'),spend:num(r.spend,1e9,100,'消耗'),impressions:num(r.impressions,1e10,1,'曝光量'),clicks:num(r.clicks,1e10,1,'点击量'),conversions:num(r.conversions,1e10,1,'转化量')};
   if(v.clicks>v.impressions)fail(`第 ${i+1} 行点击量大于曝光量`);
   const k=key(v);
   if(seen.has(k))fail('同一天、账户和广告的记录重复');
   seen.add(k);
   if(existing.has(k))updated++;else added++;
   return v
  });
  const id=next('I');
  for(const v of rows){
   const i=existing.get(key(v));v.batch=id;
   if(i==null)data.rows.push(v);else data.rows[i]=v
  }
  data.imports.unshift({id,file,by,at,added,updated});
  note('导入日报',file,`${id} · 新增 ${added} 条 · 更新 ${updated} 条`)
 }else fail('不支持的操作')
}

export {fresh,apply};
