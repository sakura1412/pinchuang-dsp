// Shared rules for the offline workspace and the team server.
function fresh(){return {seq:0,accounts:[],rows:[],requests:[],imports:[],audit:[],notes:[],plans:[]}}
function coreApply(data,action,user,now){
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
 const reserved=(a,month)=>allocation(data,a,month).occupied;
 if(type==='plan'){
  const a=find(action.account),amount=cap(action.amount);
  const {start,end}=action;
  for(const dt of [start,end])if(typeof dt!=='string'||!/^\d{4}-\d\d-\d\d$/.test(dt)||dt<'2000-01-01'||!Number.isFinite(Date.parse(dt))||new Date(dt).toISOString().slice(0,10)!==dt)fail('请选择有效排期');
  if(start>end||start.slice(0,7)!==end.slice(0,7))fail('单份计划需在同一自然月内，跨月请拆分申请');
  if(reserved(a,start.slice(0,7))+Math.round(amount*100)>Math.round(a.cap*100))fail('已计入全部消耗及计划剩余额度，当月可分配额度不足');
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
   if(!['pending','approved'].includes(p.state)||p.group||by!==p.by)fail('限本人撤回尚未关联广告的计划',403);
   p.state='cancelled';p.cancelledAt=at;note('撤回计划',p.title,p.id+' · '+a.name,a.id)
  }else{
   if(p.state!=='approved'||p.group)fail('只能为已批准且待关联的计划登记广告');
   const campaign=idval(action.campaign,'广告 ID');
   if(data.plans.some(x=>x.account===p.account&&planKeys(x).includes(campaign)&&x.start<=p.end&&p.start<=x.end))fail('此广告在排期内已经关联其他计划');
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
   months.add(today.slice(0,7));
   for(const m of months)if(reserved(a,m)>Math.round(r.after*100))fail('新额度低于 '+m+' 的实际消耗与已批计划剩余额度之和');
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
  data.imports.unshift({id,file,by,at,added,updated,accounts:[...new Set(rows.map(r=>r.account))]});
  note('导入日报',file,`${id} · 新增 ${added} 条 · 更新 ${updated} 条`)
 }else fail('不支持的操作')
}

const v4accountLists=['lib','ads','groups','templates','flows','jobs','auto','executions','visits','leads','relay','bills','hours','mediaCopies','mediaChanges','mediaEvents','outsidePool','intakes','sharedChecks','mixEntries','splits'];
const cent=v=>Math.round(v*100),amount=v=>cent(v)/100;
const v4Day=at=>new Date(new Date(at).getTime()+28800000).toISOString().slice(0,10);
const planKeys=p=>[...new Set([p.campaign,...p.channels||[]].filter(Boolean))];
const covers=(p,r)=>r.account===p.account&&planKeys(p).includes(r.campaign)&&r.date>=p.start&&r.date<=p.end;
const monthOf=s=>s.slice(0,7);
const spendC=rs=>rs.reduce((s,r)=>s+cent(r.spend),0);
function allocation(d,a,month){
 const rows=d.rows.filter(r=>r.account===a.id&&monthOf(r.date)===month);
 const spent=spendC(rows);
 const held=d.plans.filter(p=>p.account===a.id&&!p.archived&&monthOf(p.start)===month&&['approved','linked'].includes(p.state)).reduce((n,p)=>n+Math.max(0,cent(p.amount)-spendC(rows.filter(r=>covers(p,r)))),0);
 return {spent,held,occupied:spent+held,free:cent(a.cap)-spent-held}
}
function cashLimit4(d,a,month){
 const c=d.customers.find(x=>x.name===a.client),monthRows=d.rows.filter(r=>monthOf(r.date)===month),clientIDs=new Set(d.accounts.filter(t=>t.client===a.client).map(t=>t.id));
 return Math.min(cent(a.cap)-spendC(monthRows.filter(r=>r.account===a.id)),c?.limit?cent(c.limit)-spendC(monthRows.filter(r=>clientIDs.has(r.account))):Infinity,d.companyCap?cent(d.companyCap)-spendC(monthRows):Infinity)
}
function v4Init(d){
 d.companyCap??=0;
 for(const k of [...v4accountLists,'customers','staff','departments','plans'])d[k]??=[];
 for(const a of d.accounts){
  a.bucket??='未分组';a.auth??='未授权';a.cash??=0;a.credit??=0;a.rebate??=0;a.fee??=0;
  if(!d.customers.some(x=>x.name===a.client))d.customers.push({name:a.client,contact:'zy',owner:a.owner,industry:'待补充',qualification:'待核验',contract:'',end:'',limit:0})
 }
 return d
}
function scopeFor(d,u){
 if(u.role==='admin')return null;
 const m=d.staff.find(t=>t.name===u.name);
 if(m&&!m.enabled)return {clients:[],ids:[]};
 if(m?.all||!m&&!u.scoped)return null;
 return {clients:m?.clients||[],ids:m?.ids||[]}
}
function visible4(d,u){
 const p=scopeFor(d,u);
 if(!['admin','operator'].includes(u.role))d={...d,mediaCopies:[],outsidePool:[],mediaEvents:d.mediaEvents.filter(r=>r.reported)};
 if(!p)return u.role==='admin'?d:{...d,staff:[],departments:[]};
 const accounts=d.accounts.filter(a=>p.clients.includes(a.client)||p.ids.includes(a.id)),ids=new Set(accounts.map(a=>a.id));
 const subset={...d,companyCap:null,accounts,staff:[],departments:[],customers:d.customers.filter(x=>p.clients.includes(x.name)||accounts.some(a=>a.client===x.name))};
 for(const k of ['rows','requests','plans','notes','audit',...v4accountLists])subset[k]=d[k].filter(x=>ids.has(x.account));
 subset.splits=subset.splits.filter(t=>ids.has(t.target));
 subset.imports=d.imports.filter(x=>x.accounts?.length&&x.accounts.every(id=>ids.has(id)));
 return subset
}
function apply(d,q,u,at,internal){
 const fail=(msg,status=400)=>{throw Object.assign(Error(msg),{status})};
 const deny=()=>fail('没有此操作或账户的权限',403);
 if(!u||!q||typeof q.type!=='string'||!['admin','operator','reviewer','viewer','finance'].includes(u.role)||u.role==='viewer')deny();
 v4Init(d);
 const type=q.type,by=u.name,today=v4Day(at),month=monthOf(today),scope=scopeFor(d,u);
 const mine=d.staff.find(t=>t.name===by);
 if(mine&&!mine.enabled&&u.role!=='admin')deny();
 const can=a=>a&&(!scope||scope.clients.includes(a.client)||scope.ids.includes(a.id));
 const find=id=>d.accounts.find(a=>a.id===id);
 const own=id=>{const a=find(id);if(!can(a))deny();return a};
 const txt=(s,n=80,label='必填项')=>{if(typeof s!=='string'||!s.trim()||s.trim().length>n||/[\u0000-\u001f\u007f]/.test(s))fail(label+'需填写 1 至 '+n+' 个字符');return s.trim()};
 const num=(n,lo=0,hi=1e9,whole=false)=>{if(!Number.isFinite(n)||n<lo||n>hi||amount(n)!==n||whole&&!Number.isInteger(n))fail('请填写 '+lo+' 至 '+hi+(whole?' 之间的整数':' 之间的数值，最多两位小数'));return n};
 const pick=(s,items)=>items.includes(s)?s:fail('请选择有效选项');
 const date=s=>typeof s==='string'&&/^\d{4}-\d\d-\d\d$/.test(s)&&Number.isFinite(Date.parse(s))&&new Date(s).toISOString().slice(0,10)===s?s:fail('请填写有效日期');
 const next=prefix=>prefix+String(++d.seq).padStart(6,'0');
 const log=(title,target,detail,account='')=>d.audit.unshift({id:next('L'),by,at,role:u.role,title,target,detail,account});
 const op=u.role==='operator'||u.role==='admin',review=u.role==='reviewer';
 if(type==='companyLimit'){
  if(u.role!=='admin')deny();
  const limit=num(q.value);
  if(limit&&d.accounts.reduce((n,a)=>n+cent(a.cap),0)>cent(limit))fail('公司额度不得低于全部媒体账户月预算之和');
  d.companyCap=limit;log('设置公司月预算','企业额度',limit?'¥'+limit:'不设上限');return
 }
 const ceiling=(client,except,val)=>{
  if(d.companyCap&&d.accounts.filter(a=>a.id!==except).reduce((s,a)=>s+cent(a.cap),cent(val))>cent(d.companyCap))fail('账户月预算合计超过公司额度，请联系管理员');
  const limit=d.customers.find(x=>x.name===client)?.limit;
  if(limit&&d.accounts.filter(a=>a.client===client&&a.id!==except).reduce((s,a)=>s+cent(a.cap),cent(val))>cent(limit))fail('账户月预算总计超出客户的合同额度，请先调整额度')
 };
 if(['member','department'].includes(type)){
  if(u.role!=='admin')deny();
  const name=txt(q.name,64);
  if(type==='department'){
   if(d.departments.includes(name))fail('该部门已存在');
   d.departments.push(name);log('新增部门',name,'组织架构');return
  }
  if(name===by)deny();
  const role=pick(q.role,['operator','reviewer','finance','viewer']);
  if(!Array.isArray(q.ids)||!Array.isArray(q.clients)||!q.ids.every(id=>find(id))||!q.clients.every(t=>d.customers.some(v=>v.name===t)))fail('请重新选择授权范围');
  const profile={name,role,unit:pick(q.unit,['运营部','财务部','管理部',...d.departments]),all:q.all===true,enabled:q.enabled===true,ids:[...new Set(q.ids)],clients:[...new Set(q.clients)]};
  d.staff=d.staff.filter(t=>t.name!==name);d.staff.push(profile);
  log('成员权限变更',name,`${profile.unit} · ${{operator:'运营',finance:'财务',viewer:'只读',reviewer:'审批'}[role]} · ${profile.enabled?'在职':'已停用'} · ${profile.all?'全部客户':profile.clients.length+' 个客户 / '+profile.ids.length+' 个账户'}`);return
 }
 if(type==='client'){
  if(!op)deny();
  const name=txt(q.name,50,'客户名称'),old=d.customers.find(c=>c.name===name);
  if(scope&&!scope.clients.includes(name))deny();
  if(old&&!q.edit)fail('客户已建档，请使用编辑');
  const entry={name,industry:txt(q.industry,40,'行业'),contact:txt(q.contact,40,'联系人'),owner:txt(q.owner,64,'负责人'),contract:q.contract?txt(q.contract,50):'',qualification:pick(q.qualification,['待核验','已通过','不通过']),end:q.end?date(q.end):'',limit:num(q.limit)};
  if(entry.contract&&!entry.end)fail('请填写合同有效期');
  if(entry.limit&&d.accounts.filter(a=>a.client===name).reduce((s,a)=>s+cent(a.cap),0)>cent(entry.limit))fail('合同额度低于已分配的账户月预算合计');
  if(old)Object.assign(old,entry);else d.customers.unshift(entry);
  log(old?'修改客户':'客户建档',name,entry.qualification+' · 分配给 '+entry.owner+' · 合同 '+(entry.contract||'待签'));return
 }
 if(['plan','planDecision','linkAd','cancelPlan','account','edit','budget','decision','withdraw','follow','import'].includes(type)){
  if(type==='account'){
   if(scope&&!scope.clients.includes(q.client?.trim()))deny();
   ceiling(q.client?.trim(),'',q.cap)
  }else if(type==='import'){
   if(!Array.isArray(q.rows))fail('报表为空');
   for(const r of q.rows){
    const targetAccount=own(r?.account);spGuard4(targetAccount,type,q,fail);if(shActive4(targetAccount,monthOf(String(r.date))))fail('共用垫资账户按媒体流水对账，请通过同步入账，不可直接覆盖日报');
    if(d.bills.some(b=>b.account===r.account&&b.month===r.date?.slice?.(0,7)&&b.state==='已结算'))fail('所选月份已结算，不能覆盖数据');
    if(d.outsidePool.some(x=>x.account===r.account&&x.ad===r.campaign))fail('外部投放消耗已由媒体同步，请勿重复导入');
   if(d.ads.some(x=>x.account===r.account&&x.id===r.campaign&&x.simulated))fail('不能用手工报表覆盖模拟广告数据')
   }
  }else{
   const account=['decision','withdraw'].includes(type)?d.requests.find(x=>x.id===q.id)?.account:['cancelPlan','linkAd','planDecision'].includes(type)?d.plans.find(x=>x.id===q.id)?.account:q.account;
   const a=own(account);
   spGuard4(a,type,q,fail);
   if(a.guard?.side==='客户'&&['plan','planDecision','linkAd'].includes(type))fail('自投专户请勿新建代投计划');
   if(type==='decision'&&q.approve&&a.shared&&cent(d.requests.find(r=>r.id===q.id).after)<cent(a.shared.managed)+cent(a.shared.self))fail('账户预算不能低于共用账户双方额度之和');
   if(type==='decision'&&q.approve)ceiling(a.client,a.id,d.requests.find(x=>x.id===q.id).after);
   if(type==='linkAd'&&d.outsidePool.some(x=>x.account===a.id&&x.ad===q.campaign))fail('请从外部投放申请接管');
   if(type==='linkAd'&&d.ads.some(x=>x.account===a.id&&x.id===q.campaign))fail('这条广告已经归属其他计划')
  }
  coreApply(d,q,u.role==='admin'?{...u,role:'operator'}:u,at);
  v4Init(d);
  if(type==='import')for(const row of q.rows)if(d.ads.some(x=>x.account===row.account&&x.id===row.campaign&&x.simulated))fail('请核实导入广告编号');
  if(u.role==='admin')d.audit[0].role='admin';
  return
 }
 if(rollTypes4.includes(type)){if(!op&&!review&&u.role!=='finance')deny()}
 else if(['spApprove','spPay'].includes(type)){if(!review&&u.role!=='finance'&&!op)deny()}
 else if(['moneyDecision','checkBill','reviewChange','reviewIntake','sharedApprove'].includes(type)){if(!review)deny()}
 else if(['fund','bill','closeBill','pricing','priceIntake','sharedReceipt','sharedCheck','sharedVoid','mixFund','mixRefund','mixCancel','mixPolicy'].includes(type)){if(!op&&u.role!=='finance')deny()}
 else if(!op)deny();
 const a=own(q.account),account=a.id,client=d.customers.find(c=>c.name===a.client);
 const one=(k,id=q.id)=>d[k].find(x=>x.account===account&&x.id===id)||fail('记录不存在或不属于当前账户');
 const add=(k,prefix,fields)=>{const rec={id:next(prefix),account,by,at,...fields};d[k].unshift(rec);return rec};
 const audit=(title,detail)=>log(title,a.name,detail,account);
 const task=(title,detail,ok=true,retry=null)=>add('jobs','T',{title,detail,ok,retry,attempts:1});
 const ready=()=>a.auth==='已授权'&&a.until>=today;
 const auth=()=>{if(!ready())fail('请先完成媒体授权或续期')};
 const eligible=()=>{auth();if(client?.qualification!=='已通过'||!client.contract||client.end<today)fail('请先在客户中心核验资质并登记有效合同')};
 const c={d,q,u,a,by,at,month,today,client,account,type,op,review,fail,deny,txt,num,date,pick,next,one,add,audit,task,ready,auth,eligible};
 if(rollTypes4.includes(type))return rollApply4(c,own);
 if(type.startsWith('sp'))return spAction4(c,own,scope);
 if(internal!==rollService4)spGuard4(a,type,q,fail);
 if(type==='guardPair'){const b=own(q.peer);spGuard4(b,type,q,fail);return gfBind4(c,b)}
 if(['guardPolicy','guardConfirm','guardResume','guardSpend'].includes(type))return gfAction4(c);
 if(a.guard?.side==='公司'&&['outsideCreate','outsideAdvance','outsideEdit','outsideReview'].includes(type))fail('模拟权限拦截 · 客户没有代投专户的操作权限');
 if(a.guard?.side==='客户'&&['requestIntake','reviewIntake','ads','project'].includes(type))fail('自投专户禁止接管或创建代投广告，请使用独立代投账户');
 if(a.guard&&type==='mixPolicy')fail('已启用资金保护，不能改为跨方扣款');
 if(['mixFund','mixRefund','mixCancel','mixPolicy'].includes(type)||type==='moneyDecision'&&one('flows').mixed)return mxAction4(c);
 if(a.mix&&type==='fund'&&q.kind==='公司垫资充值')return mxAction4({...c,type:'mixFund'});
 if(['sharedPolicy','sharedStop','sharedAssign','sharedApprove','sharedDispute','sharedReceipt','sharedCheck','sharedVoid'].includes(type))return shAction4(c);
 if(['outsideCreate','outsideAdvance','watchIntake','requestIntake','withdrawIntake','reviewIntake','priceIntake'].includes(type))return handleIntake4(c);
 if(['mediaTimer','scanMedia','outsideEdit','outsideReview','acceptChange','requestChange','reviewChange','restoreChange','recallChange'].includes(type))return handleMedia4(c);
 if(type==='retryJob'){
  const job=one('jobs');
  if(job.retry==='配置同步'){
   if(job.ok)fail('任务已经成功，无需重试');
   return scanAccount4(c,job)
  }
 }
 if(type==='sync4'&&q.kind==='配置同步')return scanAccount4(c);
 if(['fund','moneyDecision','bill','checkBill','closeBill','pricing'].includes(type))finance4(c);
 else if(['startVisit','register','bindVisit','submitLead','qualify','sendLead','relayConfig','retryLead'].includes(type))lead4(c);
 else if(['rule','toggleRule','runRule','sync4','retryJob','schedule','previewRule'].includes(type))optimize4(c);
 else deliver4(c)
}

function deliver4(c){
 const {d,q,a,account,type,by,at,today,one,add,audit,task,txt,num,pick,ready,auth,eligible,fail,next}=c;
 if(type==='grant'){
  if(q.step==='invite'){a.invite=next('INV');a.inviter=by;a.inviteAt=at;a.pending=true}
  else if(q.step==='revoke'){a.auth='授权失效';a.pending=false}
  else{
   if(!a.pending||a.invite!==q.invite||Date.parse(at)-Date.parse(a.inviteAt)>24*36e5)fail('授权邀请已使用或过期，请重新发起');
   if(q.step==='decline'){a.pending=false;if(!ready())a.auth='已拒绝'}
   else{
    if(q.step!=='accept'||q.code!==a.code)fail('请检查媒体账户');
    a.pending=false;a.auth='已授权';a.until=new Date(Date.parse(today)+30*864e5).toISOString().slice(0,10);
    task('授权回调',a.media+' · '+a.code+' 已绑定 '+a.client)
   }
  }
  audit('媒体授权',a.media+' · '+(a.pending?'发送模拟邀请':q.step==='decline'?'客户拒绝':a.auth));return
 }
 if(type==='bucket'){a.bucket=txt(q.bucket,24,'账户分组');audit('变更分组',a.bucket);return}
 if(type==='lib'){
  const kind=pick(q.kind,['图片','视频','落地页','转化目标','人群包','商品','媒体身份']);
  const name=txt(q.name,70,'名称'),tag=txt(q.tag||'未分类',24);
  if(d.lib.some(x=>x.account===account&&x.kind===kind&&(x.name===name||q.key&&q.key===x.key)))fail('同账户已存在相同文件或名称，请直接复用');
  const isMaterial=['图片','视频'].includes(kind);
  const extra=txt(q.extra,240,'内容说明');
  if(kind==='落地页'&&!/^https:\/\/[^\s]{3,}/i.test(extra))fail('请填写完整的 HTTPS 落地页地址');
  let image='';
  if(isMaterial&&q.image)image=typeof q.image==='string'&&/^data:image\/jpeg;base64,[A-Za-z0-9+/=]{1,95000}$/.test(q.image)?q.image:fail('请使用有效的图片或视频封面');
  const r=add('lib','M',{kind,name,extra,tag,image,key:q.key?txt(q.key,80):'',state:isMaterial?'待同步':'可用'});
  audit('新增'+kind,name+' · '+r.id);return
 }
 if(type==='material'){
  const x=one('lib');
  if(q.tag){x.tag=txt(q.tag,24);audit('更新标签',x.name+' · '+x.tag);return}
  auth();
  if(!['图片','视频'].includes(x.kind))fail('仅素材需要媒体审核');
  const state=pick(q.state,['审核中','可用','已拒绝']);
  if(state!=='审核中'&&x.state!=='审核中')fail('请先提交审核');
  if(state==='审核中'&&!['待同步','已拒绝'].includes(x.state))fail('不能重复提交审核');
  x.reason=state==='已拒绝'?txt(q.reason,150,'驳回原因'):'';x.state=state;
  task('素材同步',x.name+' · '+state);audit('素材审核',x.name+' · '+state);return
 }
 if(type==='project'){
  eligible();
  const p=one('plans',q.plan);
  if(!['approved','linked'].includes(p.state)||p.end<today)fail('请选择已审批且未结束的计划');
  if(p.campaign&&!p.channels?.length||d.groups.some(g=>g.plan===p.id))fail('此计划已关联广告或项目，请复用已有项目');
  const audience=q.audience?one('lib',q.audience):null;
  if(audience&&audience.kind!=='人群包')fail('请选择人群包');
  const link=(id,kind)=>{if(!id)return '';const r=one('lib',id);if(r.kind!==kind||r.state!=='可用')fail('请核对'+kind);return r.name};
  const g=add('groups','G',{name:txt(q.name,60,'项目名称'),plan:p.id,objective:pick(q.objective,['线索收集','商品成交','网站访问']),area:txt(q.area,52,'地域'),device:pick(q.device,['不限','安卓','苹果']),age:txt(q.age,20),audience:audience?.name||'不限',exclude:link(q.exclude,'人群包'),page:link(q.page,'落地页'),event:link(q.event,'转化目标'),product:link(q.product,'商品'),identity:link(q.identity,'媒体身份'),state:'启用'});
  if(!g.page||!g.event||!g.identity||g.objective==='商品成交'&&!g.product||q.exclude&&q.exclude===q.audience)fail('请选择落地页、转化目标和媒体身份。商品成交需选择商品，定向和排除不能相同。');
  p.group=g.id;
  task('创建项目',a.media+' · '+g.name);audit('创建项目',g.name+' · '+p.title);return
 }
 if(type==='switchGroup'){
  eligible();const g=one('groups');if(g.archived)fail('已拆户归档');remoteGuard4(c,g);g.state=g.state==='启用'?'暂停':'启用';
  if(g.state==='暂停')for(const x of d.ads)if(x.group===g.id&&x.state==='投放中')x.state='已暂停';
  audit('项目'+g.state,g.name);task('项目启停',g.name+' · '+g.state);return
 }
 if(type==='template'){
  const r=add('templates','K',{name:txt(q.name,50,'模板名称'),title:txt(q.title,80,'创意文案'),daily:num(q.daily,1),bid:num(q.bid,.01),cta:txt(q.cta,16,'按钮文案')});
  audit('保存投放模板',r.name);return
 }
 if(type==='ads'){
  eligible();
  const g=one('groups',q.group),p=one('plans',g.plan);
  remoteGuard4(c,g);if((g.mediaEnd||p.end)<today||!['approved','linked'].includes(p.state))fail('计划不可投放');
  const daily=num(q.daily,1),bid=num(q.bid,.01),name=txt(q.name,55,'广告名称'),title=txt(q.title,80,'创意文案'),cta=txt(q.cta,16,'按钮文案');
  if(!Array.isArray(q.materials)||!q.materials.length||q.materials.length>100)fail('请选择 1 至 100 个素材');
  const copies=num(q.copies,1,10,true),count=copies*q.materials.length;
  if(count>300)fail('单批最多 300 条广告');
  if(daily*count>p.amount)fail('单批日预算之和超过计划总预算');
  for(const id of q.materials){
   const m=one('lib',id);if(!['图片','视频'].includes(m.kind)||m.state!=='可用')fail('素材尚未通过审核');
   for(let i=0;i<copies;i++){
    const ident=next('AD');
    const r=add('ads','X',{id:ident,name:name+(count===1?'':' · '+ident),title,cta,daily,bid,group:g.id,material:id,state:'审核中',review:'审核中',rev:1,simulated:true,flight:'',reason:''});
    (p.channels??=[]).push(r.id);p.campaign??=r.id;p.state='linked';p.linkedAt=at;p.linkedBy=by
   }
  }
  task('批量创建广告',g.name+' · '+count+' 条，已提交媒体审核');audit('创建广告',name+' · '+count+' 条');return
 }
 if(type==='adAction'){
  auth();
  const ids=[...new Set(q.ids||[])];
  if(!ids.length||ids.length>300)fail('请选择 1 至 300 条广告');
  const action=pick(q.op,['媒体通过','媒体拒绝','同步审核','开启','暂停','修改出价','修改日预算','修改重审','复制']);
  const names=[];
  for(const id of ids){
   const r=one('ads',id),g=one('groups',r.group),p=one('plans',g.plan);
   if(r.archived)fail('原广告已拆户归档，不能重新投放');
   remoteGuard4(c,g);names.push(r.name);
   if(action==='媒体通过'||action==='媒体拒绝'){
    if(r.review!=='审核中')fail(r.name+' 已有媒体结论，请同步');
    r.review=action==='媒体通过'?'已通过':'已拒绝';r.reason=r.review==='已拒绝'?txt(q.reason,150,'拒绝原因'):'';
    if(!q.delay)r.state=r.review;
   }else if(action==='同步审核'){
    if(r.state==='审核中')r.state=r.review;
   }else if(action==='修改重审'){
    if(r.state==='投放中')fail('修改创意前请暂停广告');
    r.title=txt(q.title,80,'创意文案');
    if(q.material){const m=one('lib',q.material);if(!['图片','视频'].includes(m.kind)||m.state!=='可用')fail('请使用可用素材');if(r.material!==m.id)preserveCreative4(d,r);r.material=m.id}
    r.rev++;r.reason='';r.state=r.review='审核中'
   }else if(action==='开启'){
    eligible();
    if(!['已通过','已暂停'].includes(r.state)||r.review!=='已通过')fail(r.name+' 尚未通过审核或已经开启');
    if(g.state!=='启用'||(g.mediaStart||p.start)>today||(g.mediaEnd||p.end)<today)fail('项目已暂停或不在投放排期内');
    if(shLimit4(d,a,today)<=0)fail('代投额度已用完或触及共用余额底线');
    if(a.cash<=0)fail('媒体余额不足，请在财务中心提交媒体充值');
    if(spendC(d.rows.filter(x=>covers(p,x)))>=cent(p.amount)||cashLimit4(d,a,monthOf(today))<=0)fail('计划或账户预算已用完');
    if(d.bills.some(b=>b.account===account&&b.month===monthOf(today)&&b.state==='已结算'))fail('当月已结算，请在下一账期投放');
    if(spendC(d.rows.filter(t=>t.account===account&&t.date===today&&t.campaign===r.id))>=cent(r.carry?.day===today?Math.min(r.carry.limit,r.daily):r.daily))fail('今日日预算已用完');
    r.state='投放中'
   }else if(action==='暂停'){if(r.state!=='投放中')fail('请只选投放中的广告');r.state='已暂停'}
   else if(action==='修改出价')r.bid=num(q.value,.01);
   else if(action==='修改日预算')r.daily=num(q.value,1,p.amount);
   else{
    const newId=next('AD');
    add('ads','X',{...r,origin:'',by,at,id:newId,name:r.name.slice(0,48)+' · 副本 '+newId,state:'审核中',review:'审核中',reason:'',rev:1,simulated:true});
    (p.channels??=[]).push(newId)
   }
  }
  const detail=names.slice(0,2).join('、')+' · 共 '+names.length+' 条'+(q.value?' · ¥'+q.value:'');
  task(action,detail);audit(action,detail);return
 }
 fail('未识别的操作')
}

function billStats(d,a,month){
 const rows=d.rows.filter(r=>r.account===a.id&&monthOf(r.date)===month);
 const spend=spendC(rows)/100,external=intakeBill4(d,a,month);
 const mixed=mxActive4(a,month)?mxReport4(d,a,month):null;
 const gross=amount(spend-external.excluded-external.unpriced),feeBase=amount(gross-external.withoutFee);
 const adjust=rollAdjustment4(d,a,month);
 const principal=amount(gross-(mixed?.customerOffset||0)+(adjust?.value||0));
 const rebate=amount(feeBase*a.rebate/100),fee=amount(feeBase*a.fee/100+(adjust?.fee||0));
 const commission=amount(fee+rebate),shared=shAccountBill4(d,a,month);
 const paid=d.flows.filter(x=>x.account===a.id&&x.state==='通过'&&monthOf(v4Day(x.done))===month);
 const net=amount(paid.reduce((s,r)=>s+(r.kind==='客户充值'?r.value:r.kind==='退款'?-r.value:0),0));
 const revenue=amount(d.leads.filter(l=>l.account===a.id&&l.stage==='成交'&&monthOf(v4Day(l.updated))===month).reduce((s,l)=>s+l.value,0));
 return {spend,fee,rebate,commission,...(adjust?{adjust:adjust.value,adjustFee:adjust.fee,adjustFrom:adjust.month,adjustRef:adjust.ref}:{}),total:amount(principal+fee),...(mixed?{clientSource:mixed.customerOffset,clientTopup:mixed.client.charge,companyReturn:mixed.company.refund,clientReturn:mixed.client.refund,companyLeft:mixed.company.closing,clientLeft:mixed.client.closing,agencyForSelf:mixed.company.self,clientForDSP:mixed.client.dsp,principal,feeBase,mixKey:mixed.ledger,...(mixed.company.moved?{moved:mixed.company.moved}:{})}:{}),...shared,...(a.shared&&shared.received!=null?{due:amount(principal+fee-shared.received)}:{}),net,revenue,rate:a.rebate,service:a.fee,count:rows.length,...(external.external||external.managed?{...external,principal,feeBase}:{})}
}
function finance4(c){
 const {d,q,a,account,type,by,at,month,one,add,audit,task,num,txt,pick,auth,fail,deny}=c;
 if(type==='pricing'){
  a.rebate=num(q.rebate,0,100);a.fee=num(q.fee,0,100);
  audit('结算费率','媒体返点 '+a.rebate+'% · 客户服务费 '+a.fee+'%');return
 }
 if(['fund','moneyDecision'].includes(type)&&d.bills.some(b=>b.account===account&&b.month===month&&b.state==='已结算')&&(type==='fund'||q.ok===true))fail('本月已结算，不可追加该月资金流水');
 if(type==='fund'){
  const kind=pick(q.kind,a.shared?['公司垫资充值','客户充值','退款']:['客户充值','媒体充值','退款']);
  const value=num(q.value,.01),memo=txt(q.memo,120,'用途或摘要');
  if(!['客户充值','公司垫资充值'].includes(kind)&&value>a.credit)fail('客户可用预付款不足');
  const r=add('flows','F',{kind,value,memo,state:'待审批'});
  audit('申请'+kind,r.id+' · ¥'+value);return
 }
 if(type==='moneyDecision'){
  const r=one('flows');
  if(r.by===by)deny();if(r.state!=='待审批')fail('此单已处理');
  const comment=txt(q.comment,150,'审批意见');
  if(q.ok===true){
   if(!['客户充值','公司垫资充值'].includes(r.kind)&&a.credit<r.value)fail('客户预付款不足，请先补款或驳回');
   if(r.kind==='公司垫资充值'){
    if(!a.shared)fail('请先开通共用账户');
    auth();a.cash=amount(a.cash+r.value);task('公司垫资充值','广告公司垫资 ¥'+r.value+'，未扣客户预付款')
   }
   if(r.kind==='媒体充值'){auth();a.cash=amount(a.cash+r.value);task('媒体充值','模拟入账 ¥'+r.value)}
   if(r.kind!=='公司垫资充值')a.credit=amount(a.credit+(r.kind==='客户充值'?r.value:-r.value))
  }
  Object.assign(r,{state:q.ok===true?'通过':'已驳回',done:at,checker:by,comment,remaining:a.credit,balance:a.cash});
  audit(r.kind+' · '+r.state,r.id+' · ¥'+r.value+' · '+comment);return
 }
 if(type==='bill'){
  const m=txt(q.month,7);
  if(!/^\d{4}-(0[1-9]|1[0-2])$/.test(m)||m>month)fail('请选择当月或历史月份');
  const prev=d.bills.find(x=>x.account===account&&x.month===m);
  if(prev&&prev.state!=='退回')fail('该月已有账单');
  checkIntakeBill4(d,a,m,fail);
  const info=billStats(d,a,m);
  if(!a.rollBusy&&!info.adjust&&!info.count&&!info.net&&!(a.mix&&(info.moved||info.clientTopup||info.companyTopup||info.companyReturn||info.clientReturn)))fail('该月暂无可核对数据');
  if(prev)Object.assign(prev,{...info,by,at,state:'待核对',comment:'',checker:''});
  else add('bills','BILL',{...info,month:m,state:'待核对'});
  audit('生成对账单',m+' · 结算额 ¥'+info.total);return
 }
 const b=one('bills');
 if(type==='closeBill'||q.ok===true){
  checkIntakeBill4(d,a,b.month,fail);
  const cur=billStats(d,a,b.month);
  if(Object.keys(cur).some(k=>cur[k]!==b[k]))fail('账期数据已变化，请退回重算')
 }
 if(type==='checkBill'){
  if((b.state!=='待核对'&&!(b.state==='已核对'&&q.ok===false))||by===b.by)fail('需要另一名审批人复核待核对账单');
  b.comment=txt(q.comment,160,'核对意见');b.checker=by;b.state=q.ok===true?'已核对':'退回'
 }else{
  if(b.state!=='已核对')fail('请先复核账单');
  b.state='已结算';b.closedAt=at;b.ref=txt(q.memo,120,'结算凭据')
 }

 audit('月度结算 · '+b.state,b.month+' · ¥'+b.total)
}
function policy4(a){return a.policy||{stage:'报名',ratio:100,window:7}}
function deliverLead(c,l,stage,manual=false){
 const {a,d,add,ready,at,account}=c;
 const v=d.visits.find(x=>x.account===l.account&&x.no===l.visit&&x.bound);
 const first=d.relay.find(x=>x.lead===l.id&&x.stage===stage);
 if(first)return first;
 const policy=policy4(a),reason=!v?'缺少到访编号':Date.parse(at)-Date.parse(v.at)>policy.window*864e5?'超过归因窗口':stage!==policy.stage?'未达到回传条件':l.bucket>=policy.ratio?'比例过滤':'';
 const status=reason?'不发送':!ready()||manual?'失败':'已送达';
 const e=add('relay','R',{lead:l.id,stage,status,why:reason||(!ready()?'媒体授权失效':manual?'模拟接口超时':'已匹配原始点击'),click:v?.click||'',ad:v?.ad||'',tries:reason?0:1});
 if(status==='已送达')creditLead(c,e);
 return e
}
function creditLead(c,e){
 const {d,account,today}=c;
 const ad=d.ads.find(x=>x.id===e.ad&&x.account===account);
 if(!ad)return;
 const r=metricRow(c,ad);r.conversions++;eventHour4(c,ad,0,1);
}
function eventHour4(c,x,n,m){
 const g=c.one('groups',x.group);
 c.add('hours','H',{ad:x.id,material:x.material,group:g.id,area:g.area,device:g.device,audience:g.audience,spend:0,clicks:n,impressions:n,conversions:m,hour:new Date(Date.parse(c.at)+288e5).toISOString().slice(0,13).replace('T',' ')+':00'})
}
function lead4(c){
 const {d,q,a,account,one,type,at,today,next,add,audit,num,txt,pick,auth,ready,fail}=c;
 if(type==='relayConfig'){
  const stage=pick(q.stage,['报名','有效','成交']),ratio=num(q.ratio,0,100,true),window=num(q.window,1,30,true);
  a.policy={stage,ratio,window};audit('修改回传策略',stage+' · '+ratio+'% · '+window+' 天');return
 }
 if(type==='startVisit'){
  const ad=one('ads'),g=one('groups',ad.group),plan=one('plans',g.plan),actual=liveMedia4(d,g,ad);if(actual.ad.state!=='投放中'||actual.plan.state!=='启用'||today<(actual.plan.mediaStart||actual.plan.start||plan.start)||today>(actual.plan.mediaEnd||actual.plan.end||plan.end))fail('请先开启广告');
  auth();
  const row=metricRow(c,ad);row.clicks++;row.impressions++;eventHour4(c,ad,1,0);
  const v=add('visits','V',{ad:ad.id,click:next(a.media==='腾讯广告'?'TX':'JL'),channel:ad.group,stage:'已打开',no:'',bound:false});
  return
 }
 if(['register','bindVisit','submitLead'].includes(type)){
  const v=one('visits');
  if(type==='register'){
   if(v.stage!=='已打开')fail('页面已登记');
   v.no=next('PV');v.stage='已登记';audit('登记到访',v.click+' → '+v.no);return
  }
  if(type==='bindVisit'){
   if(v.stage!=='已登记')fail('请先登记');
   v.bound=true;v.stage='已绑定';return
  }
  if(!v.bound||v.stage!=='已绑定')fail('相同报名已拦截');
  const name=pick(q.name,['小禾','小川','阿衡','小满']);
  const order=q.order?txt(q.order,48,'客户业务单号'):v.id;
  if(!/^[\w-]+$/.test(order))fail('请使用字母、数字、短横线或下划线填写示例单号');
  const existing=d.leads.find(l=>l.order===order&&d.accounts.find(t=>t.id===l.account)?.client===a.client);
  if(existing){
   v.stage='重复拦截';v.duplicate=true;v.order=order;
   audit('跨媒体线索去重',v.id+' · 相同客户业务单号，已拦截重复提交');return
  }
  const l=add('leads','LID',{order,visit:q.lost?'':v.no,name,stage:'报名',value:0,bucket:(d.seq*37+9)%100,updated:at,owner:a.owner});
  v.stage='已提交';v.lead=l.id;
  const r=deliverLead(c,l,'报名',q.fault);audit('客户提交线索',l.id+' · '+r.status);return
 }
 if(type==='qualify'){
  const l=one('leads');
  if(!['报名','有效'].includes(l.stage))fail('该线索已结案');
  const stage=pick(q.stage,l.stage==='报名'?['有效','无效','成交']:['无效','成交']);
  const value=stage==='成交'?num(q.value,.01):0;
  Object.assign(l,{stage,value,updated:at,memo:txt(q.memo,130,'跟进意见')});
  if(stage!=='无效')deliverLead(c,l,stage,q.fault);
  audit('线索跟进',l.id+' · '+stage+' · ¥'+value);return
 }
 if(type==='retryLead'){
  const e=one('relay');
  if(e.status!=='失败')fail('已送达或不符合条件，禁止重复回传');
  auth();const v=d.visits.find(t=>t.click===e.click&&t.account===account);if(!v||Date.parse(at)-Date.parse(v.at)>policy4(a).window*864e5)fail('已超出归因窗口，不可补发');e.status='已送达';e.why='重试成功';e.tries++;creditLead(c,e);audit('重试回传',e.id);return
 }
 fail('请核对转化操作')
}

function metricRow(c,x){
 const {d,account,today,fail}=c;
 if(d.bills.some(b=>b.account===account&&b.month===monthOf(today)&&b.state==='已结算'))fail('当月已结算，不可追加记录');
 let r=d.rows.find(r=>r.account===account&&r.date===today&&r.campaign===x.id);
 if(!r){
  r={account,campaign:x.id,name:x.name,date:today,impressions:0,clicks:0,conversions:0,spend:0,batch:'模拟媒体'};
  d.rows.push(r)
 }
 return r
}
const ruleNames4={zero:'无转化止损',high:'高成本降预算',boost:'优质放量',bid:'高成本降价',fatigue:'素材衰退提醒',balance:'余额预警',errors:'回传失败预警',start:'按时恢复'};
function evaluate4(d,a,rule,at){
 const today=v4Day(at),ads=d.ads.filter(x=>x.account===a.id),out=[],n=rule.threshold,last=d.executions.filter(r=>r.rule===rule.id&&r.status==='已执行');
 const push=(x,detail,value=null)=>{
  const key=x?.id||'',logs=last.filter(r=>r.ad===key);
  const blocked=logs.some(r=>Date.parse(at)-Date.parse(r.at)<rule.cool*60000)?'冷却中':logs.filter(r=>v4Day(r.at)===today).length>=rule.max?'次数上限':'';
  out.push({ad:key,title:x?.name||a.name,detail,value,blocked})
 };
 if(rule.kind==='balance'){if(a.cash<n)push(null,'余额 ¥'+a.cash);return out}
 if(rule.kind==='errors'){
  const items=d.relay.filter(r=>r.account===a.id&&r.tries&&Date.parse(at)-Date.parse(r.at)<=1800000);
  const bad=items.filter(r=>r.status==='失败').length;
  if(items.length&&bad/items.length*100>=n)push(null,'近 30 分钟失败 '+bad+' / '+items.length);
  return out
 }
 for(const x of ads){
  if(rule.kind==='start'){
   if(x.state==='已暂停'&&Number(new Date(Date.parse(at)+288e5).toISOString().slice(11,13))>=n)push(x,'已到恢复时间');
   continue
  }
  if(x.state!=='投放中')continue;
  const all=d.rows.filter(r=>r.account===a.id&&r.campaign===x.id&&r.date<=today).sort((a,b)=>b.date.localeCompare(a.date));
  if(rule.kind==='fatigue'){
   const ctr=r=>r?.impressions?r.clicks/r.impressions:0;
   if(all.length>=3&&Date.parse(all[0].date)-Date.parse(all[2].date)===2*864e5&&ctr(all[2])>ctr(all[1])&&ctr(all[1])>ctr(all[0])&&100*(1-ctr(all[0])/ctr(all[2]))>=n)push(x,'连续三天点击率下降');
   continue
  }
  const r=all.find(r=>r.date===today);if(!r)continue;
  if(rule.kind==='zero'&&!r.conversions&&r.spend>=n)push(x,'消耗 ¥'+r.spend+'，无转化');
  if(!r.conversions||r.conversions<rule.min)continue;
  const cpa=amount(r.spend/r.conversions),txt='成本 ¥'+cpa+' · ';
  if(rule.kind==='boost'&&cpa<n){const v=Math.min(rule.ceiling,amount(x.daily*(1+rule.rate/100)));if(v>x.daily)push(x,txt+'日预算 '+x.daily+' → '+v,v)}
  if(rule.kind==='high'&&cpa>n){const v=Math.max(1,amount(x.daily*(1-rule.rate/100)));if(v<x.daily)push(x,txt+'日预算 '+x.daily+' → '+v,v)}
  if(rule.kind==='bid'&&cpa>n){const v=Math.max(.01,amount(x.bid*(1-rule.rate/100)));if(v<x.bid)push(x,txt+'出价 '+x.bid+' → '+v,v)}
 }
 return out
}
function executeRule4(c,r){
 const {d,a,at,one,ready,add,client,today}=c;
 const effects=evaluate4(d,a,r,at);
 for(const item of effects){
  const x=item.ad&&one('ads',item.ad);
  let reason=item.blocked;
  if(!reason&&x&&r.kind!=='fatigue'){
   const g=one('groups',x.group),p=one('plans',g.plan);
   if(external4(d,g)||changeFor4(d,g))reason='媒体配置待核对';
   else if(!ready())reason='授权失效';
   else if(['boost','start'].includes(r.kind)&&shLimit4(d,a,today)<=0)reason='共用账户代投受限';
   else if(r.kind==='boost'&&item.value>p.amount)reason='超计划额度';
   else if(['boost','start'].includes(r.kind)&&(client.qualification!=='已通过'||!client.contract||client.end<today||a.cash<=0||g.state!=='启用'||x.review!=='已通过'||(g.mediaEnd||p.end)<today||(g.mediaStart||p.start)>today||spendC(d.rows.filter(t=>covers(p,t)))>=cent(p.amount)||cashLimit4(d,a,monthOf(today))<=0))reason='预算、排期或资质受限';
   if(!reason){
    if(r.kind==='zero')x.state='已暂停';
    if(r.kind==='start')x.state='投放中';
    if(['high','boost'].includes(r.kind))x.daily=item.value;
    if(r.kind==='bid')x.bid=item.value;
   }
  }
  add('executions','E',{rule:r.id,ad:item.ad,name:r.name,target:item.title,detail:item.detail,status:reason||'已执行',alert:['balance','fatigue','errors'].includes(r.kind)})
 }
 r.ran=at;r.hits=effects.length;
 return effects.length
}
function optimize4(c){
 const {type,q,one,add,d,a,account,today,month,by,at,fail,task,audit,ready,num,txt,pick,client}=c;
 if(type==='rule'){
  const kind=pick(q.kind,Object.keys(ruleNames4));
  const params={kind,name:txt(q.name,48),threshold:num(q.threshold,kind==='start'?0:.01,kind==='start'?23:['errors','fatigue'].includes(kind)?100:1e9,kind==='start'),min:num(q.min,1,10000,true),cool:num(q.cool,1,43200,true),max:num(q.max,1,24,true),rate:num(q.rate,1,90),ceiling:num(q.ceiling,1),enabled:q.enabled===true};
  if(q.id)Object.assign(one('auto'),params);else add('auto','U',params);
  audit('保存自动规则',params.name);return
 }
 if(type==='toggleRule'){const r=one('auto');r.enabled=!r.enabled;audit('规则'+(r.enabled?'启用':'停用'),r.name);return}
 if(type==='runRule'){
  const r=one('auto');if(!r.enabled)fail('请先启用规则');
  const n=executeRule4(c,r);task('手动执行规则',r.name+' · 命中 '+n+' 条');audit('执行规则',r.name+' · 命中 '+n+' 条');return
 }
 if(type==='schedule'){a.frequency=pick(q.frequency,[0,1,5,15,30,60]);a.lastSync=at;a.pollReview=q.pollReview===true;a.runAuto=q.runAuto===true;audit('同步设置',a.frequency?'每 '+a.frequency+' 分钟':'仅手动');return}
 const old=type==='retryJob'?one('jobs'):null;
 if(old&&(old.ok||!old.retry))fail('此任务无需重试');
 const kind=old?.retry||pick(q.kind,['报表同步','审核同步','余额核对','定时同步']);
 if(kind==='定时同步'&&(!a.frequency||Date.parse(at)-Date.parse(a.lastSync)<a.frequency*60000))fail('尚未到同步时间');
 const closed=['报表同步','定时同步'].includes(kind)&&d.bills.some(b=>b.account===account&&b.month===month&&b.state==='已结算');
 const ok=ready()&&!q.fault&&!closed;
 let detail=closed?'账单已结算，暂不能追加模拟消耗':!ready()?'授权失效，请续期后重试':'模拟媒体响应超时';
 a.lastSync=at;
 if(ok){
  let reviews=0,total=0,hit=0,changed=0;
  const incoming=['报表同步','定时同步','余额核对'].includes(kind)?discover4(c):null;
  const single=kind==='报表同步'&&type==='sync4'&&q.targetAd?one('ads',q.targetAd):null;
  if(single&&!single.origin&&!a.shared)fail('请选择已接管广告');
  for(const x of d.ads.filter(x=>x.account===account)){
   if(single&&single!==x)continue;
   const group=one('groups',x.group),effective=liveMedia4(d,group,x),live=effective.ad,active=effective.plan;
   if(live===x&&(kind==='审核同步'||kind==='定时同步'&&a.pollReview)&&x.state==='审核中'&&x.review!=='审核中'){x.state=x.review;reviews++}
   if(!['报表同步','定时同步'].includes(kind)||live.state!=='投放中')continue;
   const g=one('groups',x.group),p=one('plans',g.plan);
   if(today<(active.mediaStart||active.start||p.start)||today>(active.mediaEnd||active.end||p.end)||active.state!=='启用'){continue}
   if(client.qualification!=='已通过'||!client.contract||client.end<today){if(live===x)x.state='已暂停';continue}
   const r=metricRow(c,x),free=Math.min(cent(p.amount)-spendC(d.rows.filter(t=>covers(p,t))),cashLimit4(d,a,month),cent(x.carry?.day===today?Math.min(x.carry.limit,live.daily):live.daily)-cent(r.spend),cent(a.cash),shLimit4(d,a,today));
   if(free<=0){if(single)fail(a.shared?'代投预算已用完、余额触底或项目额度不足':'当前没有可用预算或余额');if(live===x)x.state='已暂停';continue}
   const n=(a.tick||0)+changed+Number(x.id.replace(/\D/g,'').slice(-4)||1);
   const delta=single?cent(num(q.increment,.01)):Math.min(free,3200+n*359%8000);
   if(delta>free)fail('本次金额超过余额、日限或计划可用额度，当前最多 ¥'+free/100);
   const clicks=Math.floor(delta/(115+n%20)),impressions=clicks*(32+n%14)+48,conversions=n%4===0?0:Math.floor(clicks/32);
   r.spend=(cent(r.spend)+delta)/100;r.clicks+=clicks;r.impressions+=impressions;r.conversions+=conversions;
   if(a.mix)mxUse4(c,'代投',x.id,delta/100);
   a.cash=(cent(a.cash)-delta)/100;total+=delta;changed++;
   if(free===delta&&live===x)x.state='已暂停';
   add('hours','H',{ad:x.id,material:live.material,group:g.id,area:active.area,device:active.device,audience:g.audience,spend:delta/100,clicks,impressions,conversions,hour:new Date(Date.parse(at)+288e5).toISOString().slice(0,13).replace('T',' ')+':00'})
  }
  if(['报表同步','定时同步'].includes(kind)){
   if(single&&!changed)fail('请检查媒体启停、排期、资质及可用预算');
   if(a.shared)shGuard4(c);
   a.tick=(a.tick||0)+1;
   if(!single&&!a.sepLock&&a.runAuto!==false)for(const rule of d.auto.filter(x=>x.account===account&&x.enabled))hit+=executeRule4(c,rule)
  }
  detail=kind==='审核同步'?'更新 '+reviews+' 条审核结果':kind==='余额核对'?'媒体余额 ¥'+a.cash:`${changed} 条广告 · 消耗 +¥${total/100} · 审核更新 ${reviews} · 规则命中 ${hit}`;
  if(incoming&&(incoming.count||incoming.updated))detail+=' · '+incoming.text
 }
 if(q.targetAd&&!ok)fail(detail);
 if(old){Object.assign(old,{detail,ok,at,by,attempts:old.attempts+1})}else task(kind,detail,ok,kind);
 audit(old?'任务重试':kind,detail)
}


// 每组广告在没有外部修改时共用已确认配置。模拟媒体写入独立快照，只有成功拉取才产生差异单。
const mediaFields4={outsideName:'媒体广告名称',outsideSpend:'新增消耗（元）',name:'媒体计划名称',area:'投放地域',device:'设备',start:'投放开始',end:'投放结束',state:'投放状态',daily:'日预算',bid:'出价',material:'广告素材',title:'创意文案',review:'审核结果'};
const openChange4=t=>['待处理','待审批','已驳回','待恢复','恢复失败'].includes(t.status);
const external4=(d,g)=>d.mediaCopies.find(t=>t.account===g.account&&t.group===g.id);
const changeFor4=(d,g)=>d.mediaChanges.find(t=>t.account===g.account&&t.group===g.id&&openChange4(t));
function baseline4(d,g){
 const p=d.plans.find(r=>r.id===g.plan&&r.account===g.account);
 return {name:g.name,area:g.area,device:g.device,state:g.state,start:g.mediaStart||p.start,end:g.mediaEnd||p.end,
  ads:d.ads.filter(x=>x.account===g.account&&x.group===g.id).map(({id,daily,bid,material,title,state,review})=>({id,daily,bid,material,title,state,review}))}
}
function differences4(left,right){
 const rows=[];
 const add=(l,r,k,ad='')=>{
  if(l[k]===r[k])return;
  const risk=k==='material'||k==='title'||k==='area'||k==='device'||k==='start'||k==='end'||(['daily','bid'].includes(k)&&r[k]>l[k])||(k==='state'&&['投放中','启用'].includes(r[k]));
  rows.push({ad,field:k,before:l[k],after:r[k],risk})
 };
 for(const k of ['name','area','device','start','end','state'])add(left,right,k);
 for(const x of left.ads){
  const source=right.ads.find(t=>t.id===x.id);
  if(source)for(const k of ['daily','bid','material','title','state','review'])add(x,source,k,x.id)
 }
 return rows
}
function valueText4(d,k,v){
 if(['bid','daily'].includes(k))return '¥'+v;
 if(k==='material')return (d.lib.find(t=>t.id===v)?.name||'素材')+' · '+v;
 return String(v??'—')
}
function changesText4(d,rows){
 return rows.map(r=>(r.ad?r.ad+' ':'')+mediaFields4[r.field]+' '+valueText4(d,r.field,r.before)+' → '+valueText4(d,r.field,r.after)).join('，')
}
function remoteGuard4(c,g){
 if(external4(c.d,g)||changeFor4(c.d,g))c.fail('媒体端有未核对的修改。请到「媒体变更」同步配置并处理差异后再操作。')
}
function mediaEdit4(c){
 const {q,d,one,account,at,num,txt,pick,date,fail,add}=c;
 const g=one('groups'),remote=external4(d,g);
 if(q.revision!==(g.mediaVersion||0))fail('媒体版本已更新，请重新进入后台',409);
 const base=remote?.config||baseline4(d,g),next=structuredClone(base);
 const x=next.ads.find(v=>v.id===q.ad);
 if(!x)fail('所选广告不在此计划内');
 let action='编辑配置';
 if(q.type==='outsideReview'){
  if(x.review!=='审核中')fail('此广告未在审核中');
  x.review=pick(q.result,['已通过','已拒绝']);x.state=x.review;action='媒体审核'+x.review
 }else{
  next.name=txt(q.name,60,'媒体计划名称');
  next.area=txt(q.area,52,'投放地域');
  next.device=pick(q.device,['不限','安卓','苹果']);
  next.state=pick(q.state,['暂停','启用']);
  next.start=date(q.start);next.end=date(q.end);
  if(next.start>next.end)fail('开始日期不能晚于结束日期');
  const m=one('lib',q.material);
  if(!['图片','视频'].includes(m.kind)||m.state!=='可用')fail('请选择同一媒体账户内已通过的素材');
  const title=txt(q.title,80,'创意文案');
  const creative=x.material!==m.id||title!==x.title;
  x.material=m.id;x.title=title;x.daily=num(q.daily,1);x.bid=num(q.bid,.01);
  if(creative)x.state=x.review='审核中';
  if(next.state==='暂停')for(const ad of next.ads)if(ad.state==='投放中')ad.state='已暂停'
 }
 const changes=differences4(base,next);
 if(!changes.length)fail('尚未修改任何配置');
 const revision=(g.mediaVersion||0)+1,actor=q.type==='outsideReview'?'媒体审核系统':q.unknown?'媒体未提供操作人':'广告主 · '+txt(q.actor,30,'模拟广告主名称');
 const entry=add('mediaEvents','EXT',{group:g.id,ad:x.id,changes,actor,action,revision,reported:false});
 g.mediaVersion=revision;
 const copy={config:next,revision,actor,changed:at,event:entry.id};
 if(remote)Object.assign(remote,copy);else add('mediaCopies','MC',{group:g.id,...copy})
}
function historyChange4(c,t,name,note){
 const {by,at,u,audit}=c;
 t.last=at;t.timeline.push({name,by,at,role:u.role,note});
 audit(name,t.id+' · '+t.group+' · '+note)
}
function scanGroup4(c,g){
 const {d,add,at}=c,remote=external4(d,g),old=changeFor4(d,g);
 if(!remote)return 0;
 const fields=differences4(baseline4(d,g),remote.config);
 const events=d.mediaEvents.filter(e=>e.account===g.account&&e.group===g.id&&!e.reported);
 for(const e of events){
  e.reported=true;e.found=at;
  c.audit('同步外部操作',e.id+' · '+e.actor+' · 版本 '+e.revision+' · '+changesText4(d,e.changes))
 }
 if(old&&fields.length&&old.revision===remote.revision&&JSON.stringify(fields)===JSON.stringify(old.fields))return 0;
 if(old){
  old.status=fields.length?'已失效':'已回退';
  historyChange4(c,old,old.status,fields.length?'检测到更新版本，旧审批已作废':'媒体配置已与品创一致，无需写回')
 }
 if(!fields.length){
  d.mediaCopies=d.mediaCopies.filter(e=>e!==remote);
  return 0
 }
 const source=[...events.map(e=>e.id),...(old?.source||[])];
 const actor=d.mediaEvents.find(e=>source.includes(e.id)&&e.action==='编辑配置')?.actor||remote.actor;
 const t=add('mediaChanges','DC',{group:g.id,plan:g.plan,display:g.name,fields,revision:remote.revision,risk:fields.some(f=>f.risk),
  actor,changed:remote.changed,source,status:'待处理',timeline:[]});
 historyChange4(c,t,'发现媒体变更','媒体版本 '+remote.revision+' · '+actor+' · '+changesText4(d,fields));
 return 1
}
function scanAccount4(c,old){
 const {d,a,at,q,by,account,task,audit,ready,fail}=c;
 if(q.scheduled&&(!a.checkEvery||Date.parse(at)-Date.parse(a.lastCheck)<a.checkEvery*6e4))fail('尚未到配置检查时间');
 const ok=ready()&&!q.fault;
 let detail=!ready()?'授权失效，请重新授权':'媒体接口超时，保留上次结果';
 if(ok){
  const groups=d.groups.filter(g=>g.account===account);
  let count=0;
  for(const g of groups)count+=scanGroup4(c,g);
  const open=d.mediaChanges.filter(e=>e.account===account&&openChange4(e)).length;
  detail=`核对 ${groups.length} 个计划、${d.ads.filter(x=>x.account===account).length} 条广告，新增 ${count} 张差异单，未关闭 ${open} 张 · ${discover4(c).text}`;
  a.lastChecked=at
 }
 a.lastCheck=at;a.checkOK=ok;a.checkNote=detail;
 if(old)Object.assign(old,{by,ok,detail,at,attempts:old.attempts+1});
 else task('配置同步',detail,ok,'配置同步');
 audit(old?'重试配置同步':q.scheduled?'定时配置同步':'配置同步',detail)
}


function allowedCopy4(c,t,g,remote){
  const {one,fail,eligible}=c,cfg=remote.config,p=one('plans',g.plan);
  if(t.fields.some(f=>f.risk))eligible();
  if(cfg.start<p.start||cfg.end>p.end)fail('媒体排期超过内部已批排期。请驳回后修订媒体配置或申请恢复。');
  if(cfg.ads.some(x=>x.daily>p.amount))fail('广告日预算超过已批计划总额。请先修订媒体预算或申请恢复。');
  for(const x of cfg.ads){
   const m=one('lib',x.material);
   if(!['图片','视频'].includes(m.kind)||m.state!=='可用')fail('存在不可用素材，请先复核媒体配置')
  }
 }
function confirmConfig4(c,t,g,remote,restore){
 const {one,d,at,task,fail,add}=c;
 const cfg=remote.config;
 if(!restore){
  Object.assign(g,{name:cfg.name,area:cfg.area,device:cfg.device,state:cfg.state,mediaStart:cfg.start,mediaEnd:cfg.end})
 }
 const before=restore?structuredClone(cfg):null;
 let reviewing=0;
 for(const x of cfg.ads){
  const local=one('ads',x.id),creative=x.material!==local.material||x.title!==local.title;
  if(creative){
   if(!restore&&local.material!==x.material)preserveCreative4(d,local);
   local.rev++;local.reason='';
   if(restore){local.state=local.review='审核中';reviewing++}
  }
  if(!restore){
   Object.assign(local,x);
   if(x.review==='已拒绝'&&!local.reason)local.reason='媒体模拟驳回';
   if(x.review==='审核中')reviewing++
  }
 }
 if(restore){
  g.mediaVersion=(g.mediaVersion||0)+1;
  const target=baseline4(d,g);
  Object.assign(remote,{config:structuredClone(target),revision:g.mediaVersion,changed:at});
  const readback=external4(d,g);
  if(!readback||readback.revision!==g.mediaVersion||differences4(target,readback.config).length)fail('回读结果不一致，请刷新后重新同步');
  add('mediaEvents','EXT',{group:g.id,changes:differences4(before,readback.config),actor:'品创 · '+c.by,action:'恢复品创配置',revision:g.mediaVersion,reported:true,found:at});
  task('恢复媒体配置',t.id+' · 已回读确认'+(reviewing?' · 素材待审核':''))
 }
 d.mediaCopies=d.mediaCopies.filter(r=>r!==remote);
 t.status=restore?'已恢复':'已采纳';
 t.reviewing=reviewing;
 historyChange4(c,t,restore?'恢复品创配置':'采纳媒体配置',(restore?'已回读媒体，恢复品创已确认值':'已将媒体配置同步至项目和广告')+(reviewing?'，'+reviewing+' 条广告需完成媒体审核':'')+'。历史消耗不变')
}
function handleMedia4(c){
 const {q,type,a,at,auth,one,d,fail,by,pick,txt,audit,task,deny}=c;
 if(type==='mediaTimer'){
  a.checkEvery=pick(q.minutes,[0,1,5,15,30,60]);a.lastCheck=at;
  audit('配置同步频率',a.checkEvery?'每 '+a.checkEvery+' 分钟':'仅手动');return
 }
 if(['outsideEdit','outsideReview'].includes(type)&&one('groups').archived)fail('原代投项目已归档，请使用新户');
 if(['outsideEdit','outsideReview'].includes(type))return mediaEdit4(c);
 if(type==='scanMedia')return scanAccount4(c);
 const t=one('mediaChanges'),g=one('groups',t.group),remote=external4(d,g);
 if(!openChange4(t))fail('差异单已关闭，不可重复操作');
 if(type==='reviewChange'){
  if(t.status!=='待审批')fail('当前没有待审批申请');
  if(t.applicant===by)deny();
  if(typeof q.approve!=='boolean')fail('请选择审批结论')
 }
 auth();
 if(!remote||t.revision!==remote.revision||JSON.stringify(t.fields)!==JSON.stringify(differences4(baseline4(d,g),remote.config))){
  if(remote)scanGroup4(c,g);
  else{t.status='已失效';historyChange4(c,t,'版本失效','未找到原媒体版本，请重新检查')}
  task('处理前版本复核',t.id+' · 已阻止覆盖，新版本需重新核对');return
 }
 if(type==='restoreChange'){
  if(!['待恢复','恢复失败'].includes(t.status)||t.intent!=='恢复'||!t.authorizedBy)fail('请先完成恢复审批');
  if(q.fault){
   t.status='恢复失败';task('恢复媒体配置',t.id+' · 模拟写入失败，请从差异单重试',false);
   historyChange4(c,t,'恢复失败','模拟媒体写入失败，两侧配置保持原样');return
  }
  return confirmConfig4(c,t,g,remote,true)
 }
 const note=txt(q.note,200,'处理意见');
 if(type==='reviewChange'){
  if(q.approve&&t.intent==='采纳')allowedCopy4(c,t,g,remote);
  t.reviewer=by;t.decisionTime=at;t.conclusion=note;
  if(!q.approve){t.status='已驳回';historyChange4(c,t,'驳回'+t.intent+'申请',note);return}
  t.authorizedBy=by;
  historyChange4(c,t,'通过'+t.intent+'申请',note);
  if(t.intent==='恢复'){t.status='待恢复';return}
  return confirmConfig4(c,t,g,remote,false)
 }
 if(type==='recallChange'){
  if(t.status!=='待审批'||t.applicant!==by)fail('仅申请人能撤回待审申请');
  t.status='待处理';historyChange4(c,t,'撤回'+t.intent+'申请',note);t.intent='';return
 }
 if(!['待处理','已驳回'].includes(t.status))fail('请刷新后核对处理状态');
 if(type==='acceptChange'){
  if(t.risk)fail('高风险变更必须提交独立审批');
  allowedCopy4(c,t,g,remote);
  historyChange4(c,t,'人工确认采纳',note);return confirmConfig4(c,t,g,remote,false)
 }
 t.intent=pick(q.intent,['采纳','恢复']);t.reason=note;t.applicant=by;t.requested=at;
 t.authorizedBy='';t.reviewer='';t.conclusion='';t.status='待审批';
 historyChange4(c,t,'提交'+t.intent+'申请',note)
}
function liveMedia4(d,g,x){
 const cfg=external4(d,g)?.config;
 return {plan:cfg||g,ad:cfg?.ads.find(v=>v.id===x.id)||x}
}


// 素材切换前只封存未分摊的日报增量，主报表和财务仍使用原日合计。
function creativeParts4(row,material){
 const prior=row.creativeParts||[];
 const balance={spend:cent(row.spend),impressions:row.impressions,clicks:row.clicks,conversions:row.conversions};
 for(const p of prior)for(const key of Object.keys(balance))balance[key]-=key==='spend'?cent(p[key]):p[key];
 if(!Object.values(balance).some(n=>n>0))return prior;
 balance.spend/=100;return [...prior,{material,...balance}]
}
function preserveCreative4(d,x){
 for(const row of d.rows)if(row.account===x.account&&row.campaign===x.id)row.creativeParts=creativeParts4(row,x.material)
}



// 广告主自建记录只存在模拟媒体账本中，发现后再按账户和媒体广告编号登记。
const extPolicies4=['仅收媒体费','按代投计费','已另结'];
function intakeAudit4(c,t,action,note){
 const {by,at,u}=c;
 t.history.push({by,at,role:u.role,action,note});
 c.audit(action,t.id+' · '+t.mediaPlan+' / '+t.ad+' · '+note)
}
function intakeLive4(c){
 const {d,q,at,today,a,account,one,num,txt,fail,add,next,month,pick}=c;
 if(d.bills.some(b=>b.account===account&&b.month===month&&b.state==='已结算'))fail('当月已锁账，原型不再追加本月模拟投放');
 let item,spend=num(q.spend,0),status,actor='广告主 · '+txt(q.actor,30,'媒体经办人');
 const unposted=d.outsidePool.filter(r=>r.account===account&&!r.managed).reduce((s,r)=>s+r.days.reduce((m,v)=>m+cent(v.value)-cent(intakeRow4(d,a,r.ad,v.date)?.preExternal||0),0),0);
 if(a.guard?.side==='客户'&&unposted>=cent(a.cash)&&(q.type==='outsideCreate'||q.status==='投放中'))fail('模拟自投专户余额已用尽，无法从公司账户扣款');
 if(cent(spend)+unposted>cent(a.cash))fail('媒体可用余额不足，请先充值');
 if(q.type==='outsideCreate'){
  const g=q.group?one('groups',q.group):null,p=g&&one('plans',g.plan),m=one('lib',q.material);
  if(!['图片','视频'].includes(m.kind)||m.state!=='可用')fail('请选择本账户审核通过的素材');
  if(g&&(g.state!=='启用'||(g.mediaStart||p.start)>today||(g.mediaEnd||p.end)<today||external4(d,g)))fail('请选择排期内已启用且配置已核对的媒体计划');
  const daily=num(q.daily,1),bid=num(q.bid,.01);
  if(spend>daily)fail('模拟首笔消耗不能超过日预算');
  const name=g?.name||txt(q.name,60,'媒体计划名称'),area=g?.area||txt(q.area,52,'地域'),adName=txt(q.adName,55,'广告名称'),title=txt(q.title,80,'创意文案');
  const end=g?(g.mediaEnd||p.end):new Date(Date.UTC(+today.slice(0,4),+today.slice(5,7),0)).toISOString().slice(0,10);
  const k=a.media==='巨量引擎'?'JL':'TX',mediaPlan=g?.id||next(k+'P');
  let ad;
  do{ad=next(k+'A')}while(d.rows.some(r=>r.account===account&&r.campaign===ad)||d.plans.some(p=>p.account===account&&planKeys(p).includes(ad))||d.ads.some(r=>r.id===ad));
  item=add('outsidePool','EXTAD',{mediaPlan,existing:!!g,ad,adName,name,area,material:m.id,title,daily,bid,start:today,end,actor,revision:0,days:[],events:[]});
  status='投放中'
 }else{
  item=one('outsidePool',q.id);
  if(item.managed)fail('广告已接管，请使用媒体变更或广告管理');
  if(item.end<today)fail('该计划已过排期');
  status=pick(q.status,['投放中','已暂停']);
  if(item.status==='已暂停'&&status==='已暂停'&&spend)fail('请先启用广告');
  if(!spend&&item.status===status)fail('请修改状态或录入本次新增消耗');
  const g=d.groups.find(g=>g.account===account&&g.id===item.mediaPlan);
  const active=g&&(external4(d,g)?.config||g);
  if(active&&(active.state!=='启用'||(active.start||active.mediaStart||item.start)>today||(active.end||active.mediaEnd||item.end)<today)&& (spend||status==='投放中'))fail('所属媒体计划已暂停或不在排期内')
 }
 let day=item.days.find(e=>e.date===today);
 if((day?cent(day.value):0)+cent(spend)>cent(item.daily))fail('累计消耗不能超过当日预算');

 if(!day){day={date:today,value:0};item.days.push(day)}
 day.value=amount(day.value+spend);item.status=status;item.revision++;
 item.events.push({at,actor,spend,status,revision:item.revision,...(a.mix?{order:++d.seq}:{})});
 gfMediaEnd4(c);
}
function intakeRow4(d,a,ad,date){
 return d.rows.find(r=>r.account===a.id&&r.campaign===ad&&r.date===date)
}
function intakeUnseen4(d,a,month){
 return d.outsidePool.some(x=>x.account===a.id&&!x.managed&&x.days.some(v=>monthOf(v.date)===month&&cent(v.value)!==cent(intakeRow4(d,a,x.ad,v.date)?.preExternal||0)))
}
function discover4(c){
 const {d,a,account,at,add,fail}=c;
 let count=0,delta=0,updated=0;
 mxPostExternal4(c);
 for(const x of d.outsidePool.filter(x=>x.account===account&&!x.managed)){
  let t=d.intakes.find(v=>v.account===account&&v.ad===x.ad);
  if(t&&t.revision===x.revision)continue;
  if(!t){
   const {mediaPlan,ad,adName,existing,name,material,title,start,end,daily,bid,area,actor}=x;
   t=add('intakes','IN',{mediaPlan,ad,adName,existing,name,material,title,start,end,daily,bid,area,actor,source:x.id,created:x.at,before:0,stage:'待认领',history:[],revision:0});
   count++;intakeAudit4(c,t,'发现外部投放',existing?'在已有媒体计划发现新增广告':'新增媒体计划与首条广告')
  }else updated++;
  if(t.stage==='待审批'){
   t.stage='待认领';
   intakeAudit4(c,t,'原接管申请失效','媒体状态或消耗已变化，请重新核对并提交')
  }
  for(const v of x.days){
   let r=intakeRow4(d,a,x.ad,v.date);
   if(r&&r.outside!==t.id)fail('该媒体广告已存在其他来源日报，请先核对');
   const addC=cent(v.value)-cent(r?.preExternal||0);
   if(addC<0)fail('媒体累计值回落，需要核对原日报');
   if(!addC)continue;
   if(d.bills.some(b=>b.account===account&&b.month===monthOf(v.date)&&b.state==='已结算'))fail('该月账单已锁定');
   if(!r){
    r={account,campaign:x.ad,name:x.adName,date:v.date,batch:'媒体自建',outside:t.id,spend:0,preExternal:0,clicks:0,impressions:0,conversions:0};
    d.rows.push(r)
   }
   r.spend=(cent(r.spend)+addC)/100;r.preExternal=v.value;
   r.clicks=Math.floor(v.value/2);r.impressions=r.clicks*48;r.conversions=Math.floor(r.clicks/30);
   a.cash=(cent(a.cash)-addC)/100;delta+=addC;
   t.before=(cent(t.before)+addC)/100;
   if(t.responsibility){intakeAudit4(c,t,'需重核自投金额','新增消耗 ¥'+addC/100+'，已收款保留');t.responsibility=null}
   if(t.basis){intakeAudit4(c,t,'费用待重核','外部消耗发生变化，原凭据 '+t.proof);t.basis='';t.proof='';t.financeBy=''}
  }
  for(const event of x.events.filter(e=>e.revision>t.revision)){
   add('mediaEvents','EXT',{group:x.mediaPlan,ad:x.ad,actor:event.actor,revision:event.revision,action:event.revision===1?'新建外部广告':'更新外部投放',reported:true,found:at,at:event.at,changes:[{ad:x.ad,field:'outsideName',before:'',after:x.adName},{ad:x.ad,field:'outsideSpend',before:0,after:event.spend},{ad:x.ad,field:'state',before:t.status||'—',after:event.status}]});
  }
  t.revision=x.revision;t.status=x.status;t.lastSync=at;if(a.shared)t.stop=x.status==='已暂停'?'媒体已暂停':'';
  if(a.guard){
   t.guardHalt=x.revision===x.limitRevision&&x.status==='已暂停';
   if(t.guardHalt)t.stop='专户余额停投'
  }
  intakeAudit4(c,t,'同步外部投放',t.status+' · 接管前累计 ¥'+t.before+' · 媒体版本 '+t.revision)
 }
 const alarm=shGuard4(c);
 return {count,updated,delta:delta/100,text:'新发现 '+count+' 条外部投放，更新 '+updated+' 条，补记消耗 ¥'+delta/100+(alarm?' · '+alarm:'')}
}
function intakeCost4(d,t){
 const rows=d.rows.filter(r=>r.account===t.account&&r.campaign===t.ad&&monthOf(r.date)===monthOf(t.start));
 const total=spendC(rows)/100,before=t.before,after=amount(total-before),pending=before&&!t.basis?before:0;
 const base=amount(after+(t.basis==='按代投计费'?before:0)),separate=t.basis==='已另结'?before:0;
 const customerPaid=d.mixEntries.filter(e=>e.account===t.account&&e.ad===t.ad&&e.kind==='消耗'&&(e.source==='代投'||!pending)).reduce((s,e)=>s+e.cuts.filter(k=>k.owner==='客户').reduce((n,x)=>n+cent(x.value),0),0)/100;
 return {before,after,total,pending,base,separate,customerPaid,principal:amount(total-separate-pending-customerPaid)}
}
function intakeBill4(d,a,m){
 const list=d.intakes.filter(t=>t.account===a.id&&monthOf(t.start)===m);
 const lines=[],out={external:0,managed:0,excluded:0,unpriced:0,withoutFee:0};
 for(const t of list){
  const o=intakeCost4(d,t);
  if(o.total)lines.push({ad:t.ad,adName:t.adName,before:t.before,basis:t.basis,proof:t.proof,after:o.after,principal:o.principal,base:o.base});
  out.external=amount(out.external+o.before);out.managed=amount(out.managed+o.after);
  out.excluded=amount(out.excluded+o.separate);out.unpriced=amount(out.unpriced+o.pending);
  if(t.basis==='仅收媒体费')out.withoutFee=amount(out.withoutFee+t.before)
 }
 if(lines.length)out.extSnapshot=JSON.stringify(lines);
 return out
}
function checkIntakeBill4(d,a,m,fail){
 shBeforeBill4(d,a,m,fail);
 if(intakeUnseen4(d,a,m))fail('媒体有未拉取的消耗，请先在外部投放中扫描媒体');
 if(d.intakes.some(t=>t.account===a.id&&monthOf(t.start)===m&&(t.stage==='待审批'||t.before&&!t.basis)))fail('有待审批或未核定费用的外部投放，请先在外部投放中处理')
}
function intakeRoom4(d,a,t){
 const plan=t.existing?d.plans.find(p=>p.account===a.id&&p.group===t.mediaPlan):null;
 const current=plan?spendC(d.rows.filter(r=>covers(plan,r))):0;
 const free=allocation(d,a,monthOf(t.start)).free;
 return {plan,remaining:plan?(cent(plan.amount)-current-cent(t.before))/100:free/100,max:plan?plan.amount:(free+cent(t.before))/100}
}
function checkTake4(c,t,cap){
 const {d,a,eligible,fail,today,one}=c;eligible();
 const {plan,remaining,max}=intakeRoom4(d,a,t);
 if(t.end<today||t.start>today)fail('媒体排期已过或尚未开始，请改为仅同步并核对费用');
 if(t.existing){
  const g=one('groups',t.mediaPlan);remoteGuard4(c,g);
  if(!plan||!['approved','linked'].includes(plan.state)||g.state!=='启用'||(g.mediaStart||plan.start)>t.start||(g.mediaEnd||plan.end)<today)fail('请核对所属项目的排期和启停状态');
  if(remaining<0||plan.amount<t.daily)fail('原计划额度不足以容纳该广告的消耗或日预算');
  if(allocation(d,a,monthOf(t.start)).free+cent(t.before)<0)fail('接管后仍超过账户月预算，请先调额')
 }else{
  if(cap<t.daily||cap<t.before)fail('批准总额不能低于日预算和已消耗金额');
  if(cent(cap)>cent(max))fail('账户可分配预算不足，请先在预算中心申请调额后重新提交')
 }
 if(one('lib',t.material).state!=='可用')fail('素材不可用');
 if(d.ads.some(x=>x.id===t.ad&&x.account===t.account))fail('已接管该广告，不能重复导入')
}
function attachIntake4(c,t,x){
 const {d,add,one,by,at,task,a}=c;
 let p;
 if(!t.existing){
  p=add('plans','P',{by:t.applicant,at:t.applied,decidedBy:by,decidedAt:at,comment:t.opinion,linkedAt:at,linkedBy:by,start:t.start,end:t.end,title:t.name,amount:t.cap,goal:'外部计划接管 · '+t.reason,state:'linked',campaign:t.ad,channels:[t.ad],group:t.mediaPlan,origin:t.id});
  add('groups','G',{id:t.mediaPlan,plan:p.id,name:t.name,state:'启用',objective:'线索收集',area:t.area,device:'不限',age:'18 岁以上',audience:'不限',page:a.client+'预约页',event:'预约成功',identity:a.client+'官方号',exclude:'',origin:t.id})
 }else{
  const g=one('groups',t.mediaPlan);
  p=one('plans',g.plan);(p.channels??=[]).push(t.ad);p.campaign??=t.ad;p.state='linked'
 }
 add('ads','AD',{id:t.ad,group:t.mediaPlan,name:t.adName,material:t.material,title:t.title,cta:'立即预约',bid:t.bid,daily:t.daily,state:t.status,review:'已通过',rev:1,simulated:true,reason:'',origin:t.id});
 t.plan=p.id;t.stage='已接管';t.taken=at;t.owner=t.applicant;x.managed=true;
 task('接管媒体广告',t.mediaPlan+' / '+t.ad+' · 沿用原媒体编号');
 intakeAudit4(c,t,'接管生效','沿用原广告 '+t.ad+'，接管前消耗 ¥'+t.before+'，计划 '+p.id+' · '+t.opinion)
}
function handleIntake4(c){
 const {q,type,d,at,one,a,account,auth,fail,by,pick,txt,num,deny}=c;
 if(type==='outsideCreate'||type==='outsideAdvance')return intakeLive4(c);
 const t=one('intakes'),x=one('outsidePool',t.source),m=monthOf(t.start);
 const bill=d.bills.find(b=>b.account===account&&b.month===m&&b.state!=='退回');
 if(bill)fail(bill.state==='已结算'?'账期已锁定':'已有对账单，请先退回重算');
 if(type==='priceIntake'){
  if(shActive4(a,m))fail('共用账户须先核定自投费用并独立复核');
  if(!['已接管','仅同步'].includes(t.stage)||!t.before)fail('请先确定接管方式，并核对接管前消耗');
  if(x.revision!==t.revision)fail('仍有媒体变动，请同步后再核对费用');
  const basis=pick(q.basis,extPolicies4),proof=txt(q.proof,150,'合同依据或结算凭证');
  t.basis=basis;t.proof=proof;t.financeBy=by;t.priced=at;
  intakeAudit4(c,t,'确认外部费用',basis+' · ¥'+t.before+' · '+proof);return
 }
 if(t.stage==='已接管')fail('该广告已接管，不能重复操作');
 const note=txt(q.note,180,'处理意见');
 if(type==='withdrawIntake'){
  if(t.applicant!==by||t.stage!=='待审批')deny();
  t.stage='待认领';intakeAudit4(c,t,'撤回接管',note);return
 }
 if(type==='reviewIntake'){
  if(t.stage!=='待审批'||t.applicant===by)deny();
  if(typeof q.ok!=='boolean')fail('请确认审批结论');
  if(!q.ok){t.stage='已驳回';t.opinion=note;intakeAudit4(c,t,'驳回接管',note);return}
 }
 if(type!=='watchIntake')auth();
 if(x.revision!==t.revision){
  auth();discover4(c);c.task('接管前复核','配置或消耗变化，待重新核对');return
 }
 if(type==='reviewIntake'){
  checkTake4(c,t,t.cap);t.reviewer=by;t.opinion=note;
  attachIntake4(c,t,x);return
 }
 if(t.stage==='待审批')fail('请等待审批或先撤回');
 if(type==='watchIntake'){
  t.stage='仅同步';intakeAudit4(c,t,'保持广告主自投',note);return
 }
 if(t.responsibility?.state==='待复核')fail('请先完成费用复核');
 const cap=t.existing?intakeRoom4(d,a,t).max:num(q.cap,1);
 checkTake4(c,t,cap);
 Object.assign(t,{stage:'待审批',applicant:by,applied:at,cap,reason:note,opinion:''});
 intakeAudit4(c,t,'申请接管',note+' · '+(t.existing?'沿用原计划':'含已消耗的计划总额 ¥'+cap))
}



// 共用账户只维护一个媒体现金余额。按广告接管界线拆分消耗，回款单独核销。
const shActive4=(a,m)=>!!a.shared&&m>=a.shared.since;
const shPaid4=(d,t)=>d.flows.filter(r=>r.account===t.account&&r.link===t.id&&r.state==='通过'&&r.kind==='自投回款').reduce((n,r)=>n+cent(r.value),0)/100;
const shTickets4=(d,a,m)=>d.intakes.filter(t=>t.account===a.id&&monthOf(t.start)===m);
const shDone4=(d,a,m)=>d.bills.find(b=>b.account===a.id&&b.month===m&&b.state!=='退回');
const shConfirmed4=t=>t.responsibility?.state==='已确认'&&t.responsibility.value===t.before&&!!t.basis;
function shMonth4(d,a,m,today=''){
 const p=a.shared,rows=d.rows.filter(r=>r.account===a.id&&monthOf(r.date)===m);
 const external=rows.reduce((n,r)=>n+cent(r.preExternal||0),0),all=spendC(rows);
 const managed=all-external,daySpend=rows.filter(r=>r.date===today).reduce((n,r)=>n+cent(r.spend)-cent(r.preExternal||0),0);
 const fs=d.flows.filter(r=>r.account===a.id&&r.state==='通过'&&r.kind==='公司垫资充值');
 const credit=fs.filter(r=>monthOf(v4Day(r.done))===m).reduce((n,r)=>n+cent(r.value),0);
 const past=fs.filter(r=>monthOf(v4Day(r.done))<m).reduce((n,r)=>n+cent(r.value),0);
 const opening=past-spendC(d.rows.filter(r=>r.account===a.id&&monthOf(r.date)>=p.since&&monthOf(r.date)<m));
 const mx=mxActive4(a,m)?mxReport4(d,a,m):null;
 const initial=mx?cent(mx.company.open)+cent(mx.client.open):opening;
 const cash=initial+credit-all+(mx?cent(mx.client.charge)+cent(mx.company.moved)-cent(mx.refund):0),items=shTickets4(d,a,m);
 let paid=0,confirmed=0,owed=0,disputed=0;
 for(const t of items){
  const got=cent(shPaid4(d,t));paid+=got;
  if(shConfirmed4(t)){confirmed+=cent(t.before);owed+=cent(mxClaim4(d,t))-got}
  if(t.responsibility?.state==='争议中')disputed+=cent(mxClaim4(d,t))-got
 }
 if(shDone4(d,a,m)?.state==='已结算')owed=0;
 const over=Math.max(0,external-cent(p.self)),pending=external-confirmed;
 const rec=d.sharedChecks.find(r=>r.account===a.id&&r.month===m);
 const key=[initial,credit,managed,external,cash,confirmed,paid,...(mx?[mx.ledger]:[]),...d.flows.filter(r=>r.account===a.id&&r.kind==='自投回款'&&r.state==='通过'&&items.some(t=>t.id===r.link)).map(r=>r.id)].join('/');
 return {moved:mx?.company.moved||0,opening:initial/100,charged:credit/100,clientCharged:mx?.client.charge||0,returned:mx?.refund||0,managed:managed/100,external:external/100,daySpend:daySpend/100,all:all/100,cash:cash/100,paid:paid/100,owed:owed/100,confirmed:confirmed/100,pending:pending/100,disputed:disputed/100,over:over/100,rec,key,matched:!!rec&&rec.key===key&&rec.ok}
}
function shLimit4(d,a,today){
 if(!shActive4(a,monthOf(today)))return Infinity;
 const z=shMonth4(d,a,monthOf(today),today),p=a.shared;
 const daily=p.carry?.day===today?Math.min(p.daily,p.carry.remaining):p.daily;
 return Math.max(0,Math.min(a.guard?cent(gfFunds4(d,a).company.free):Infinity,cent(p.managed)-cent(z.managed),cent(daily)-cent(z.daySpend),cent(a.cash)-cent(p.floor)))
}
function shRisk4(a,z){
 const p=a.shared;
 if(z.over>0)return '自投超额';
 if(z.cash<=p.floor)return '余额触底';
 if(z.all>=a.cap)return '账户达限';
 if(z.external>=p.self&&z.external>0)return '自投达限';
 if(z.external&&z.external*100>=p.self*p.warn)return '自投预警';
 if(a.guard?.side!=='客户'&&(z.managed>=p.managed||z.daySpend>=p.daily))return '代投达限';
 return ''
}
function shPause4(c,t,auto=false){
 const {d,a,at,add,task,fail,q}=c,x=c.one('outsidePool',t.source);
 if(a.guard&&!gfSelf4(t))fail('须先在资金保护中核实自投归属，不能暂停代投或未确认广告');
 if(!a.shared.canPause)fail('该账户未授权暂停外部广告，请联系广告主处理');
 if(t.stage==='已接管'||x.managed||x.status!=='投放中')fail('该广告已暂停或已接管');
 if(x.revision!==t.revision)fail('外部广告已变化，请先扫描再处理');
 if(q.pauseFault){
  t.stop='暂停失败';task('暂停外部广告',t.ad+' · 模拟媒体拒绝写入，请重试',false);
  intakeAudit4(c,t,'暂停外部广告失败','尚未停止消耗，请重试或联系客户');return
 }
 x.status='已暂停';x.revision++;
 const actor=auto?'品创 · 预算规则':'品创 · '+c.by;
 x.events.push({revision:x.revision,at,actor,status:x.status,spend:0});
 const live=d.outsidePool.find(v=>v.id===x.id&&v.account===t.account);
 if(live.status!=='已暂停')fail('媒体读回未确认暂停');
 t.status=live.status;t.revision=live.revision;t.lastSync=at;t.stop=auto?'规则已暂停':'人工已暂停';
 add('mediaEvents','EXT',{group:x.mediaPlan,ad:x.ad,actor,revision:x.revision,action:'共用账户止损',reported:true,found:at,changes:[{ad:x.ad,field:'state',before:'投放中',after:'已暂停'}]});
 task('暂停外部广告',t.ad+' · 已回读暂停状态');
 intakeAudit4(c,t,t.stop,'媒体已确认暂停，历史消耗保留')
}
function shGuard4(c){
 const {d,a,month,today,at,audit,task}=c;
 if(!shActive4(a,month))return '';
 if(a.guard)return gfEvaluate4(c);
 const z=shMonth4(d,a,month,today),risk=shRisk4(a,z),p=a.shared;
 const active=shTickets4(d,a,month).filter(t=>t.stage!=='已接管'&&t.status==='投放中');
 const halt=z.external>=p.self||z.all>=a.cap||z.cash<=p.floor;
 let message=risk||((!p.self&&active.length)?'禁止自投':'');
 if(halt&&active.length){
  if(p.auto&&p.canPause){
   for(const t of active)shPause4(c,t,true);
   message+=' · '+(c.q.pauseFault?'暂停写入失败':'已暂停 '+active.length+' 条外部广告')
  }else{
   for(const t of active)t.stop=p.canPause?'待人工暂停':'待客户暂停';
   message+=' · '+(p.canPause?'仅告警，请人工处理':'无暂停权限，请客户停投')
  }
 }
 const signature=[month,risk,halt,active.filter(t=>t.status==='投放中').map(t=>t.ad).join(','),z.external,p.self,p.auto,p.canPause].join('|');
 if(message&&signature!==p.lastRisk){
  const note=message+' · 外部累计 ¥'+z.external+' / ¥'+p.self+' · 超额 ¥'+z.over;
  audit('共用账户预警',note);task('共用账户预警',note)
 }
 p.lastRisk=signature;p.checked=at;
 return message
}
function shAccountBill4(d,a,m){
 if(!shActive4(a,m))return {};
 const z=shMonth4(d,a,m);
 return {companyTopup:z.charged,opening:z.opening,endCash:z.cash,byDSP:z.managed,byClient:z.external,received:z.paid,checkedRef:z.rec?.ref||''}
}
function shBeforeBill4(d,a,m,fail){
 if(!shActive4(a,m))return;
 const z=shMonth4(d,a,m);
 if(mxActive4(a,m)){
  if(d.flows.some(r=>r.account===a.id&&mxPending4(r)&&monthOf(v4Day(r.at))<=m))fail('仍有待办充值或媒体退款，请先核实到账状态');
  const report=mxReport4(d,a,m);
  if(!report.balanced||cent(report.cash)!==cent(z.cash))fail('批次余额与媒体余额不一致，请先核对');
 }
 if(shTickets4(d,a,m).some(t=>t.before&&!shConfirmed4(t)))fail('自投费用归属待复核或有争议，请到共用账户处理');
 if(d.flows.some(r=>r.account===a.id&&r.kind==='公司垫资充值'&&r.state==='待审批'&&monthOf(v4Day(r.at))===m))fail('尚有公司垫资充值未审批');
 if(!z.matched)fail('请先在共用账户完成媒体对账，消耗或回款变化后须重新核对')
}
function shAction4(c){
 const {q,d,a,month,account,today,at,by,one,auth,eligible,add,fail,txt,num,pick,audit,deny,task,type,u}=c;
 if(type==='sharedPolicy'){
  const managed=num(q.managed,0),self=num(q.self,0),daily=num(q.daily,0),floor=num(q.floor,0),warn=num(q.warn,1,100,true),reason=txt(q.reason,140,'约定或调整依据');
  if(cent(managed)+cent(self)>cent(a.cap))fail('代投与自投额度合计超过账户月预算');
  if(daily>managed)fail('代投日限额不能超过代投月额度');
  if(q.auto&&!q.canPause)fail('没有外部暂停权限，只能选择告警');
  if(!a.shared){
   if(a.cash||d.rows.some(r=>r.account===account&&monthOf(r.date)===month&&r.spend)||d.flows.some(r=>r.account===account&&r.kind==='媒体充值'&&(r.state==='待审批'||r.state==='通过'&&monthOf(v4Day(r.done))===month))||d.intakes.some(t=>t.account===account&&monthOf(t.start)===month))fail('该账户存在存量资金或本月业务，请选择尚未混资的空账户开通公司垫资模式');
   a.shared={since:month}
  }
  const p=a.shared;
  if(a.guard&&(p.auto!==q.auto||p.canPause!==q.canPause))fail('请到资金保护中调整单条暂停权限');
  audit('共用账户预算约定','代投 ¥'+(p.managed??0)+' → ¥'+managed+' · 自投 ¥'+(p.self??0)+' → ¥'+self+' · 日限 ¥'+daily+' · 余额底线 ¥'+floor+' · '+(q.auto?'超限暂停':'仅告警')+' · '+reason);
  Object.assign(p,{managed,self,daily,floor,warn,canPause:q.canPause===true,auto:q.auto===true,reason,edited:at,by});
  return
 }
 if(!a.shared)fail('请先开通共用账户管控');
 if(type==='sharedCheck'){
  const m=txt(q.month,7,'账期');
  if(!/^\d{4}-(0[1-9]|1[0-2])$/.test(m)||m<a.shared.since||m>month)fail('请选择生效后的账期');
  if(shDone4(d,a,m))fail('已有账单，请先退回再对账');
  if(intakeUnseen4(d,a,m))fail('存在未同步的媒体消耗，请运营先扫描媒体');
  if(m===month)auth();
  const z=shMonth4(d,a,m,today),balance=num(q.balance,0,1e10),spent=num(q.spent,0,1e10),ref=txt(q.ref,120,'媒体对账单编号');
  if(mxActive4(a,m)&&!mxReport4(d,a,m).balanced)fail('双方资金批次与投放明细存在差异，请先核实');
  const gap=amount(balance-z.cash),delta=amount(spent-z.all),ok=!gap&&!delta&&(m!==month||cent(a.cash)===cent(z.cash));
  add('sharedChecks','CK',{month:m,ref,spent,balance,delta,gap,key:z.key,ok});
  audit(ok?'媒体对账一致':'媒体对账差异',m+' · '+ref+' · 消耗差额 ¥'+delta+' · 余额差额 ¥'+gap);
  return
 }
 const t=one('intakes'),m=monthOf(t.start);
 if(!shActive4(a,m))fail('该笔费用不在共用管控账期内');
 if(type==='sharedStop'){
  auth();return shPause4(c,t)
 }
 if(shDone4(d,a,m))fail('账期已出账，请先退回，已结算月份不可修改');
 if(intakeUnseen4(d,a,m))fail('有未同步的消耗，请先扫描媒体');
 if(!t.before)fail('该广告没有接管前的自投费用');
 const prev=t.responsibility;
 if(type==='sharedVoid'){
  if(!['finance','admin'].includes(u.role))deny();
  const r=one('flows',q.flow);
  if(r.link!==t.id||r.kind!=='自投回款'||r.state!=='通过')fail('请选择未撤销的回款记录');
  const note=txt(q.note,130,'撤销原因');
  if(r.way==='预付款抵扣')a.credit=amount(a.credit+r.value);
  Object.assign(r,{state:'已撤回',voidAt:at,voidBy:by,comment:note});
  intakeAudit4(c,t,'撤销核销',r.reference+' · ¥'+r.value+' · '+note);return
 }
 if(type==='sharedReceipt'){
  if(!['finance','admin'].includes(u.role))deny();
  if(!shConfirmed4(t))fail('先由独立审批人确认费用归属');
  const value=num(q.value,.01),ref=txt(q.ref,90,'回款凭证'),way=pick(q.way,['银行收款','预付款抵扣']);
  if(cent(value)+cent(shPaid4(d,t))>cent(mxClaim4(d,t)))fail('收款不能超过本广告剩余应收本金');
  if(d.flows.some(r=>r.account===account&&r.kind==='自投回款'&&r.reference===ref))fail('该收款凭证已登记，请勿重复核销');
  if(way==='预付款抵扣'&&cent(a.credit)<cent(value))fail('客户预付款不足');
  if(way==='预付款抵扣')a.credit=amount(a.credit-value);
  add('flows','F',{kind:'自投回款',link:t.id,value,reference:ref,way,memo:t.ad+' · '+way+' · '+ref,state:'通过',done:at,remaining:a.credit,balance:a.cash,checker:by,comment:'冲减本单自投应收，不增加媒体余额'});
  intakeAudit4(c,t,'登记自投回款',way+' ¥'+value+' · '+ref);return
 }
 if(shConfirmed4(t))fail('该笔归属已确认');
 const note=txt(q.note,160,'处理依据');
 if(type==='sharedApprove'){
  if(prev?.state!=='待复核'||prev.by===by)deny();
  if(prev.value!==t.before)fail('媒体消耗已变化，请重新提交');
  if(typeof q.ok!=='boolean')fail('请选择复核结论');
  Object.assign(prev,{state:q.ok?'已确认':'已驳回',checker:by,reviewed:at,comment:note});
  if(q.ok){
   if(a.guard&&!t.guardProof&&prev.mode==='仅收媒体费'&&t.stage!=='已接管')t.guardProof={at,by,note:prev.proof};
   t.basis=prev.mode;t.proof=prev.proof;t.financeBy=by;t.priced=at;
   if(t.stage!=='已接管')t.stage='仅同步'
  }
  intakeAudit4(c,t,q.ok?'确认自投费用':'驳回费用归属',prev.mode+' · ¥'+t.before+' · '+note);return
 }
 if(t.stage==='待审批')fail('请先完成或撤回接管审批');
 if(type==='sharedDispute'){
  t.responsibility={state:'争议中',value:t.before,by,at,proof:note};
  intakeAudit4(c,t,'暂挂争议',note);return
 }
 if(prev?.state==='待复核')fail('已提交，请等待复核');
 const mode=pick(q.mode,['仅收媒体费','按代投计费']);
 t.responsibility={state:'待复核',mode,by,at,proof:note,value:t.before};
 intakeAudit4(c,t,'提交自投归属',mode+' · ¥'+t.before+' · '+note)
}



// 账户现金由模拟媒体维护。下面的批次归属只用于双方合同分账，金额按分计算。
const mxOwners4=['公司','客户'];
const mxRules4=['本方优先','先充先用'];
const mxActive4=(a,m)=>!!a?.mix&&m>=a.mix.since;
const mxPending4=r=>r.mixed&&['待审批','待媒体退款'].includes(r.state);
function mxLots4(d,a,m='9999-12'){
 const lots=new Map();
 for(const e of d.mixEntries.slice().reverse()){
  if(e.account!==a.id||e.month>m)continue;
  if(['充值','期初承接','拆户转入'].includes(e.kind)){
   lots.set(e.lot,{id:e.lot,ref:e.ref,at:e.at,owner:e.owner,amount:e.value,used:0,refunded:0,moved:0,incoming:e.kind==='拆户转入',hold:0,rest:e.value,opening:e.kind==='期初承接'});
  }else for(const cut of e.cuts){
   const lot=lots.get(cut.lot);
   const k=e.kind==='拆户转出'?'moved':e.kind==='退回余额'?'refunded':'used';
   lot[k]=amount(lot[k]+cut.value);lot.rest=amount(lot.rest-cut.value)
  }
 }
 for(const r of d.flows.filter(r=>r.account===a.id&&mxPending4(r)&&r.lot&&monthOf(v4Day(r.at))<=m)){
  const lot=lots.get(r.lot);if(lot)lot.hold=amount(lot.hold+r.value)
 }
 return [...lots.values()].map(x=>({...x,available:Math.max(0,amount(x.rest-x.hold))}))
}
function mxUse4(c,source,ad,value,eventAt=c.at){
 const {a,d,add,fail}=c;
 if(!a.mix||!value)return;
 const month=monthOf(v4Day(eventAt)),owner=source==='代投'?'公司':'客户',rule=a.sepLock==='代投已停'&&source==='代投'?'禁止跨用':a.mix.rule;
 let left=cent(value);
 const lots=mxLots4(d,a),cuts=[];
 if(rule==='本方优先'||a.guard)lots.sort((x,y)=>Number(y.owner===owner)-Number(x.owner===owner));
 // 资金保护下先记本方实付，已发生的媒体扣款优先于退款预留。公司代投只能用自己的可用批次。
 const tiers=(a.guard||rule==='禁止跨用')?[lots.filter(b=>b.owner===owner),...(source==='自投'&&a.guard?.side==='共用'?[lots.filter(b=>b.owner!==owner)]:[])]:[lots];
 for(const tier of tiers)for(const held of a.guard&&source==='代投'?[false]:[false,true]){
  for(const lot of tier){
   const free=held?Math.min(cent(lot.hold),cent(lot.rest)):cent(lot.available);
   const n=Math.min(left,free);if(n<=0)continue;
   const existing=cuts.find(x=>x.lot===lot.id);
   if(existing)existing.value=amount(existing.value+n/100);
   else cuts.push({lot:lot.id,owner:lot.owner,value:n/100});
   left-=n;
   if(!left)break
  }
  if(!left)break
 }
 if(left)fail('资金批次与媒体扣款不符，请先核对充值和余额');
 const row=add('mixEntries','MX',{month,kind:'消耗',source,ad,owner,rule,agreement:a.mix.agreement,value,cuts,eventAt});
 for(const r of d.flows.filter(x=>x.account===a.id&&mxPending4(x)&&x.lot)){
  const lot=mxLots4(d,a).find(b=>b.id===r.lot);
  if(lot&&lot.hold>lot.rest){
   r.state='退款失效';r.done=c.at;r.comment='媒体已发生消耗，原批次余额不足，请重新申请';
   c.audit('退款额度失效',r.id+' · '+r.comment)
  }
 }
 const cross=cuts.filter(x=>x.owner!==owner).reduce((n,x)=>n+cent(x.value),0);
 c.audit('消耗分账',row.id+' · '+ad+' · '+source+' ¥'+value+' · '+rule+' · '+cuts.map(b=>b.owner+' '+b.lot+' ¥'+b.value).join(' / '));
 if(cross&&a.guard){
  row.exception=cross/100;
  const detail=ad+' · 客户自投超出自有余额 ¥'+row.exception+' · 按实际扣款补记，须核对追收';
  c.audit('禁止跨用 · 异常占款',detail);c.task('自投异常占款',detail,false)
 }else if(cross)c.task('跨方用款提醒',ad+' · '+source+'使用'+(owner==='公司'?'客户':'公司')+'资金 ¥'+cross/100)
}
function mxPostExternal4(c){
 const {d,a,account}=c;
 if(!a.mix)return;
 const events=[];
 for(const x of d.outsidePool.filter(x=>x.account===account&&!x.managed)){
  const rev=d.intakes.find(t=>t.account===account&&t.ad===x.ad)?.revision||0;
  for(const e of x.events.filter(r=>r.revision>rev&&r.spend>0))events.push({...e,ad:x.ad})
 }
 events.sort((a,b)=>a.order-b.order);
 for(const e of events)mxUse4(c,'自投',e.ad,e.spend,e.at)
}
function mxSelfCover4(d,t){
 if(!t)return 0;
 return d.mixEntries.filter(e=>e.account===t.account&&e.ad===t.ad&&e.source==='自投'&&e.kind==='消耗').reduce((s,e)=>s+e.cuts.reduce((n,x)=>n+(x.owner==='客户'?cent(x.value):0),0),0)/100
}
const mxClaim4=(d,t)=>amount(t.before-mxSelfCover4(d,t));
function mxReport4(d,a,m){
 const rows=d.rows.filter(r=>r.account===a.id&&monthOf(r.date)===m);
 const self=rows.reduce((s,r)=>s+cent(r.preExternal||0),0),managed=spendC(rows)-self;
 const lots=mxLots4(d,a,m),tx=d.mixEntries.filter(e=>e.account===a.id&&e.month===m);
 const side=owner=>{
  let charge=0,refund=0,end=0,paidDSP=0,paidSelf=0,moved=0;
  for(const b of lots)if(b.owner===owner)end+=cent(b.rest);
  for(const e of tx){
   if(e.owner===owner&&['拆户转入','拆户转出'].includes(e.kind))moved+=(e.kind==='拆户转入'?1:-1)*cent(e.value);
   if(e.owner===owner&&e.kind==='充值')charge+=cent(e.value);
   if(e.owner===owner&&e.kind==='退回余额')refund+=cent(e.value);
   for(const part of e.cuts||[])if(e.kind==='消耗'&&part.owner===owner){
    if(e.source==='代投')paidDSP+=cent(part.value);else paidSelf+=cent(part.value)
   }
  }
  return {moved:moved/100,charge:charge/100,refund:refund/100,closing:end/100,dsp:paidDSP/100,self:paidSelf/100}
 };
 const company=side('公司'),client=side('客户');
 // 单方模式转入时，切换前的全部支出由原公司资金承担，不改写原账单或原充值凭据。
 const first=a.mix.since===m,priorDSP=first?cent(a.mix.previous.dsp):0,priorSelf=first?cent(a.mix.previous.self):0;
 company.dsp=amount(company.dsp+priorDSP/100);company.self=amount(company.self+priorSelf/100);
 if(a.mix.since===m)company.charge=d.flows.filter(r=>r.account===a.id&&r.kind==='公司垫资充值'&&r.state==='通过'&&monthOf(v4Day(r.done))===m).reduce((s,r)=>s+cent(r.value),0)/100;
 company.open=first?a.mix.previous.open:0;client.open=0;
 if(!first){
  const previous=new Date(Date.UTC(+m.slice(0,4),+m.slice(5,7)-1,0)).toISOString().slice(0,7);
  for(const lot of mxLots4(d,a,previous)){
   const side=lot.owner==='公司'?company:client;
   side.open=amount(side.open+lot.rest)
  }
 }
 for(const x of [company,client])x.spend=amount(x.dsp+x.self);
 const balanced=managed===cent(company.dsp)+cent(client.dsp)&&self===cent(company.self)+cent(client.self)&&
  [company,client].every(x=>cent(x.open)+cent(x.charge)+cent(x.moved)-cent(x.spend)-cent(x.refund)===cent(x.closing));
 const unfixed=shTickets4(d,a,m).filter(t=>t.before&&!shConfirmed4(t)).reduce((n,t)=>n+cent(mxSelfCover4(d,t)),0)/100;
 return {company,client,balanced,managed:managed/100,self:self/100,spend:(managed+self)/100,customerOffset:amount(client.spend-unfixed),refund:amount(company.refund+client.refund),cash:amount(company.closing+client.closing),carried:amount((priorDSP+priorSelf)/100),ledger:tx.map(e=>e.id).join(',')}
}
function mxNeedSync4(d,a){
 return d.outsidePool.some(x=>x.account===a.id&&!x.managed&&x.days.some(v=>cent(v.value)!==cent(intakeRow4(d,a,x.ad,v.date)?.preExternal||0)))
}
function mxAction4(c){
 const {d,a,q,by,at,account,month,type,auth,one,add,audit,task,txt,num,pick,fail,deny}=c;
 if(!a.shared)fail('请先启用共用账户');
 if(type==='mixPolicy'){
  auth();if(shDone4(d,a,month))fail('本月已出账，不能修改分账约定');
  if(mxNeedSync4(d,a))fail('请先扫描外部投放，补记历史消耗再切换');
  const rule=pick(q.rule,mxRules4),agreement=txt(q.agreement,130,'双方确认的分账依据');
  if(!a.mix){
   if(d.flows.some(r=>r.account===account&&r.state==='待审批'&&r.kind==='公司垫资充值'))fail('请先处理原有的充值申请');
   const fs=d.flows.filter(r=>r.account===account&&r.state==='通过'&&r.kind==='公司垫资充值');
   let n=cent(a.cash);
   const carried=[];
   for(const r of fs){
    if(n<=0)break;
    const used=Math.min(n,cent(r.value));n-=used;
    carried.unshift({lot:r.id,owner:'公司',ref:r.memo,value:used/100})
   }
   if(n)fail('存量余额缺少对应的充值单，需先核实资金来源');
   for(const lot of carried)add('mixEntries','MX',{kind:'期初承接',month,...lot});
   const start=shMonth4(d,a,month);
   a.mix={since:month,enabledAt:at,previous:{dsp:start.managed,self:start.external,open:start.opening}}
  }
  Object.assign(a.mix,{rule,agreement,by,at});
  audit('双方分账约定',rule+' · '+agreement+' · 仅适用于之后发生的消耗');return
 }
 if(!a.mix)fail('尚未启用双方充值');
 const guard=()=>{
  auth();if(shDone4(d,a,month))fail('当前账期已出账，请退回重算或使用下一账期');
  if(mxNeedSync4(d,a))fail('存在未同步的外部扣款，请先扫描媒体，再调整资金')
 };
 if(type==='mixFund'){
  guard();
  const kind=pick(q.kind,['公司垫资充值','客户直接充值','媒体余额退款']),value=num(q.value,.01);
  const memo=txt(q.memo,140,'充值凭证或退款用途'),refund=kind==='媒体余额退款';
  let owner=kind==='客户直接充值'?'客户':'公司',lot='';
  if(refund){
   const b=mxLots4(d,a).find(x=>x.id===q.lot);
   if(!b||cent(value)>cent(b.available))fail('退款超出该充值批次的可退余额');
   owner=b.owner;lot=b.id
  }else if(d.flows.some(r=>r.account===account&&(r.mixed||r.kind==='公司垫资充值')&&!r.lot&&r.memo===memo&&['待审批','通过'].includes(r.state)))fail('该充值凭证已登记，不能重复入账');
  if(a.guard&&a.guard.side!=='共用'&&a.guard.side!==owner)fail('专户仅允许原定出资方充退资金');
 const r=add('flows','F',{kind,mixed:true,owner,lot,value,memo,state:'待审批'});
  audit('申请'+kind,r.id+' · '+owner+' ¥'+value+' · '+memo);
  if(refund&&a.guard)scanAccount4(c);return
 }
 const r=one('flows');
 if(!r.mixed)fail('请核对双方资金单');
 const end=(state,comment)=>{
  Object.assign(r,{state,done:at,comment,balance:a.cash,remaining:a.credit});
  audit(r.kind+' · '+state,r.id+' · '+r.owner+' ¥'+r.value+' · '+comment)
 };
 if(type==='mixCancel'){
  if(!mxPending4(r)||r.by!==by||r.state!=='待审批')deny();end('已撤回',txt(q.note,130,'撤回原因'));return
 }
 if(type==='moneyDecision'){
  if(r.state!=='待审批'||r.by===by)deny();
  if(typeof q.ok!=='boolean')fail('请确认审批结论');
  const comment=txt(q.comment,150,'审批意见');
  if(q.ok)guard();
  r.checker=by;r.reviewed=at;r.reviewNote=comment;
  if(!q.ok){end('已驳回',comment);return}
  if(r.lot){end('待媒体退款',comment);return}
  a.cash=amount(a.cash+r.value);
  add('mixEntries','MX',{kind:'充值',month,lot:r.id,ref:r.memo,owner:r.owner,value:r.value});
  task(r.kind,r.owner+'直接充入媒体 ¥'+r.value+' · '+r.id);
  end('通过',comment);return
 }
 if(r.state!=='待媒体退款'||!r.lot)fail('该退款没有待确认的媒体结果');
 if(typeof q.failed!=='boolean')fail('请核实媒体退款结果');
 const ref=txt(q.ref,100,'退款回执或失败原因');
 if(q.failed===true){end('退款失败',ref);return}
 guard();
 if(d.flows.some(x=>x.account===account&&x.refundRef===ref))fail('这张媒体退款回执已登记');
 const b=mxLots4(d,a).find(x=>x.id===r.lot);
 if(!b||b.owner!==r.owner||cent(b.rest)<cent(r.value)||cent(a.cash)<cent(r.value))fail('原充值单余额不足，请重新核对');
 a.cash=amount(a.cash-r.value);r.refundRef=ref;r.returnedBy=by;
 add('mixEntries','MX',{month,kind:'退回余额',owner:r.owner,value:r.value,lot:b.id,ref,cuts:[{lot:b.id,owner:r.owner,value:r.value}],flow:r.id});
 task('媒体退款已确认',r.id+' · 按原充值批次退回'+r.owner+' ¥'+r.value);
 end('通过',ref);shGuard4(c)
}



// 自投资金保护仅基于已同步的分账余额。分户示例独立维护两个媒体现金余额。
function gfFunds4(d,a){
 const client={cash:0,hold:0,free:0},company={cash:0,hold:0,free:0};
 for(const lot of mxLots4(d,a)){
  const s=lot.owner==='公司'?company:client;
  s.cash=amount(s.cash+lot.rest);s.hold=amount(s.hold+lot.hold);s.free=amount(s.free+lot.available)
 }
 return {client,company}
}
const gfSelf4=t=>!!t.guardProof&&t.stage!=='已接管';
const gfDirty4=(d,a)=>d.outsidePool.some(x=>x.account===a.id&&!x.managed&&x.revision!==d.intakes.find(t=>t.account===a.id&&t.ad===x.ad)?.revision);
const gfReserved4=(d,a)=>d.outsidePool.filter(x=>x.account===a.id&&!x.managed).reduce((sum,x)=>sum+x.days.reduce((n,v)=>n+cent(v.value)-cent(intakeRow4(d,a,x.ad,v.date)?.preExternal||0),0),0);
function gfExcess4(d,a,t){
 const limit=d.mixEntries.filter(e=>e.account===a.id&&e.ad===t.ad&&e.exception).reduce((sum,e)=>sum+cent(e.exception),0);
 const unpaid=shDone4(d,a,monthOf(t.start))?.state==='已结算'?0:Math.max(0,cent(mxClaim4(d,t))-cent(shPaid4(d,t)));
 return {total:limit/100,due:Math.min(limit,unpaid)/100}
}
function gfStatus4(d,a,today){
 const {client,company}=gfFunds4(d,a),g=a.guard,p=a.shared;
 const month=monthOf(today),z=shMonth4(d,a,month,today);
 const ts=shTickets4(d,a,month).filter(t=>t.stage!=='已接管');
 const live=ts.filter(t=>t.status==='投放中'),known=live.filter(gfSelf4);
 const debt=d.intakes.filter(t=>t.account===a.id).reduce((s,t)=>s+cent(gfExcess4(d,a,t).due),0)/100;
 const reason=g.side==='公司'?'':debt?'异常占款待处理':client.free<=0?'客户可用余额已用完':client.free<=g.cut?'已到提前停投线':
  z.external>=p.self?'客户自投已达月限':z.cash<=p.floor?'已到媒体余额保护线':z.all>=a.cap?'账户月预算已用完':'';
 return {client,company,z,ts,live,known,debt,reason,low:client.free<=g.warn,unknown:live.length-known.length}
}
function gfEvaluate4(c){
 const {d,a,today,at,audit,task}=c,p=a.shared,g=a.guard;
 if(g.side==='公司')return '';
 const {client,known,debt,reason,low,unknown}=gfStatus4(d,a,today);
 let stopped=0,failed=0;
 if(reason){
  for(const t of known){
   if(!p.auto||!p.canPause){t.stop=p.canPause?'待人工暂停':'待客户暂停';continue}
   shPause4(c,t,true);
   if(t.status==='已暂停'){stopped++;t.guardHalt=true}else failed++
  }
 }
 const status=[reason||(low?'客户资金预警':''),stopped?'逐条回读已停 '+stopped+' 条':'',
  failed?failed+' 条暂停失败，仍在投放':'',
  reason&&known.length&&!p.auto?(p.canPause?'仅告警，请人工暂停':'无单条暂停权限，通知客户停投'):'',
  unknown?unknown+' 条待确认归属，不自动写入':''].filter(Boolean).join(' · ');
 const key=[reason,low,client.free,client.hold,debt,known.map(t=>t.ad).join(','),unknown,failed,p.auto,p.canPause].join('/');
 if(status&&(g.key!==key||stopped)){
  const note=status+' · 客户可用 ¥'+client.free+' · 停投线 ¥'+g.cut;
  audit('自投资金保护',note);task('自投资金保护',note,!failed)
 }
 g.key=key;p.checked=at;
 return status
}
function gfMediaEnd4(c){
 const {a,d,account,at}=c;
 if(a.guard?.side!=='客户'||cent(a.cash)>gfReserved4(d,a))return;
 for(const x of d.outsidePool.filter(r=>r.account===account&&!r.managed&&r.status==='投放中')){
  x.status='已暂停';x.revision++;x.limitRevision=x.revision;
  x.events.push({at,actor:'模拟媒体 · 专户余额用尽',spend:0,status:x.status,revision:x.revision,order:++d.seq})
 }
}
function gfSettings4(c){
 const {d,a,q,at,auth,month,by,txt,num,pick,audit,fail}=c;
 auth();
 if(!a.mix)fail('请先核对充值来源并开通双方充值');
 if(shDone4(d,a,month))fail('本月已出账，不能修改保护规则');
 if(gfDirty4(d,a))fail('请先扫描媒体，核对未同步的投放');
 const cut=num(q.cut,0),warn=num(q.warn,0),frequency=pick(q.frequency,[0,1,5,15,30,60]);
 if(cut>warn)fail('提前停投线不能高于预警线');
 const scope=pick(q.scope,['授权单条暂停','仅可查询','只告警不自动暂停']);
 const note=txt(q.note,140,'禁止跨方用款的约定与停投依据');
 const prev=a.guard||{side:'共用',since:at};
 if(prev.side==='公司')fail('公司专户不承接客户自投');
 if(!a.guard)prev.lastRule=a.mix.rule;
 a.guard={...prev,cut,warn,scope,note,by,at,key:''};
 Object.assign(a.shared,{canPause:scope!=='仅可查询',auto:scope==='授权单条暂停'});
 Object.assign(a.mix,{rule:'禁止跨用',agreement:note,by,at});
 a.checkEvery=frequency;a.lastCheck=at;
 for(const t of shTickets4(d,a,month)){
  if(!t.guardProof&&t.stage!=='已接管'&&shConfirmed4(t)&&t.basis==='仅收媒体费')t.guardProof={at,by:t.financeBy,note:t.proof}
 }
 audit('配置资金保护',scope+' · 预警 ¥'+warn+' · 停投 ¥'+cut+' · '+(frequency?frequency+' 分钟':'手动检查')+' · '+note);
 scanAccount4(c)
}
function gfAction4(c){
 const {d,a,q,one,auth,at,today,month,by,txt,num,pick,fail,audit,type}=c;
 if(type==='guardPolicy')return gfSettings4(c);
 if(!a.guard||a.guard.side==='公司')fail('请选择自投资金保护账户');
 if(type==='guardSpend'){
  const x=one('outsidePool');
  if(x.managed||x.status!=='投放中')fail('这条广告已经暂停或接管，请刷新后核对');
  const request=num(q.value,.01),mode=pick(q.mode,['正常扫描','仅在媒体扣款','模拟暂停失败','模拟扫描超时']);
  const cash=cent(a.cash)-gfReserved4(d,a),spend=Math.min(cash,cent(request))/100;
  if(spend<=0)fail('媒体余额耗尽，请先核实最近一次扣款');
  intakeLive4({...c,q:{type:'outsideAdvance',id:x.id,spend,status:'投放中',actor:'客户投放员'}});
  if(mode!=='仅在媒体扣款')scanAccount4({...c,q:{fault:mode==='模拟扫描超时',pauseFault:mode==='模拟暂停失败'}});
  return
 }
 auth();
 const t=one('intakes'),x=one('outsidePool',t.source);
 if(t.stage==='已接管'||x.managed)fail('接管后的投放由品创管理，不能按客户自投处理');
 if(gfDirty4(d,a)||a.checkOK===false)fail('请先成功扫描该账户，核对所有媒体变化');
 if(monthOf(t.start)!==month||shDone4(d,a,month))fail('请在可操作的当前账期处理');
 const note=txt(q.note,140,'广告归属凭据或恢复依据');
 if(type==='guardConfirm'){
  if(gfSelf4(t))fail('该自投广告已确认');
  t.guardProof={at,by,note};
  intakeAudit4(c,t,'确认自投停投范围',note+' · 费用另行复核');
  gfEvaluate4(c);return
 }
 if(!gfSelf4(t)||!t.guardHalt||t.status!=='已暂停'||x.status!=='已暂停')fail('仅可恢复保护规则或专户余额耗尽暂停的自投广告');
 const s=gfStatus4(d,a,today);
 if(s.reason)fail(s.reason+'，请核实充值、账款和预算后再恢复');
 if(!a.shared.canPause)fail('没有单条启停权限，请由客户在媒体后台操作');
 if(cent(x.days.find(v=>v.date===today)?.value||0)>=cent(x.daily))fail('该广告已到日预算，请次日核实排期');
 c.eligible();
 intakeLive4({...c,q:{type:'outsideAdvance',id:x.id,spend:0,status:'投放中',actor:by}});
 x.events.at(-1).actor='品创 · '+by;
 scanAccount4(c);
 if(t.status!=='投放中'||x.status!==t.status)fail('未回读到投放中状态，请复查');
 intakeAudit4(c,t,'恢复客户自投',note+' · 已回读投放中');
 audit('保护解除',t.ad+' · 客户可用 ¥'+s.client.free+' · '+note)
}


function gfBind4(c,b){
 const {a,d,q,at,by,fail,month,today,audit}=c;
 if(a.id===b.id||a.media!==b.media||a.code===b.code||a.client!==b.client)fail('请选择同客户、同媒体下编号不同的两个账户');
 if(q.separate!==true||q.acl!==true)fail('请核实独立扣费和客户操作权限');
 for(const account of [a,b]){
  if(!account.mix||account.guard)fail('请选已开通双方充值且尚未设置资金保护的账户');
  if(account.auth!=='已授权'||account.until<today)fail('请先核实两套媒体授权');
  if(shDone4(d,account,month)||gfDirty4(d,account)||d.flows.some(x=>x.account===account.id&&mxPending4(x)))fail('请先核实账期、未同步扣款和待办资金单');
  const current=gfFunds4(d,account);
  if(cent(current.client.cash)+cent(current.company.cash)!==cent(account.cash))fail('媒体现金与资金批次不符，不能绑定')
 }
 if(gfFunds4(d,a).company.cash||gfFunds4(d,b).client.cash)fail('自投专户不能有公司余额，代投专户不能有客户直充余额');
 if(!a.shared.self||!b.shared.managed)fail('请先分配自投账户的自投额度和代投账户的代投额度');
 if(d.ads.some(x=>x.account===a.id)||d.outsidePool.some(x=>x.account===b.id&&!x.managed))fail('有投放对象与专户用途冲突，请换用独立账户');
 if([a,b].some(x=>d.intakes.some(t=>t.account===x.id&&t.before&&shDone4(d,x,monthOf(t.start))?.state!=='已结算'&&mxClaim4(d,t)>shPaid4(d,t))))fail('原账户有未核销的自投垫资，须先对账');
 gfSettings4(c);
 Object.assign(a.guard,{side:'客户',peer:b.id,separate:true,acl:true});
 b.guard={...a.guard,side:'公司',peer:a.id,key:'',scope:'客户无操作权'};
 Object.assign(b.mix,{rule:'禁止跨用',agreement:a.guard.note,by,at});
 audit('绑定独立投放账户','自投 '+a.code+' / 代投 '+b.code+' · 独立扣费和操作权限已由经办人确认，不移动已有余额')
}



// 同一客户、同一媒体拆分代投。保留旧对象和原始报表，用显式关系关联新编号。
const spRunning4=t=>!['已撤销','已验收'].includes(t.stage);
const spReady4=(a,today)=>a.auth==='已授权'&&a.until>=today;
const spLines4=t=>t.entries.flatMap(e=>e.ads);
function spBook4(d,a,m){
 const plans=[],wallet=gfFunds4(d,a),z=shMonth4(d,a,m);
 for(const g of d.groups.filter(g=>g.account===a.id)){
  const p=d.plans.find(p=>p.account===a.id&&p.id===g.plan);
  if(!p||monthOf(p.start)!==m||p.archived)continue;
  const items=d.ads.filter(x=>x.account===a.id&&x.group===g.id),spent=spendC(d.rows.filter(r=>covers(p,r)));
  if(items.length)plans.push({p,g,items,remaining:Math.max(0,cent(p.amount)-spent)/100})
 }
 const running=plans.flatMap(y=>y.items.filter(x=>x.state==='投放中'));
 const outside=shTickets4(d,a,m).filter(t=>t.stage!=='已接管');
 return {plans,running,z,company:wallet.company.cash,customer:wallet.client.cash,outside,
  remaining:plans.reduce((n,y)=>n+cent(y.remaining),0)/100,cap:amount(a.shared.managed-z.managed)}
}
function spClean4(c,final=false){
 const {d,a,month,fail,today}=c;
 if(!a.mix||a.guard&&a.guard.side!=='共用')fail('请选择未拆分且已核实双方资金来源的共用账户');
 if(!spReady4(a,today))fail('请先完成原账户授权');
 if(gfDirty4(d,a)||a.checkOK===false)fail('请先成功扫描原账户，再核实最新投放与扣款');
 if(d.mediaCopies.some(x=>x.account===a.id)||d.mediaChanges.some(x=>x.account===a.id&&openChange4(x)))fail('请先处理原账户未关闭的媒体变更');
 if(shDone4(d,a,month))fail('原账户本月已出账，请先核对账期');
 if(d.flows.some(x=>x.account===a.id&&(x.state==='待审批'||mxPending4(x))))fail('原户有待审批资金单或未完成的退款');
 const book=spBook4(d,a,month);
 if(!mxReport4(d,a,month).balanced||cent(book.z.cash)!==cent(a.cash)||cent(book.company)+cent(book.customer)!==cent(a.cash))fail('原户批次和媒体余额不一致，需先对账');
 if(d.intakes.some(t=>t.account===a.id&&t.stage==='待审批'))fail('请先处理接管审批');
 if(book.z.pending||book.z.owed)fail('自投归属或垫款未结，请先复核、核销');
 if(final&&book.running.length)fail('原户仍有在投代投广告，请确认已暂停');
 return book
}
function spBudget4(c,b,book){
 const {a,d,month,fail}=c;
 const release=Math.max(0,cent(book.cap)-cent(b.cap));
 const extra=d.plans.filter(p=>p.account===a.id&&!p.archived&&monthOf(p.start)===month&&['approved','linked'].includes(p.state)&&!book.plans.some(x=>p.id===x.p.id));
 if(extra.length)fail('原户有未纳入拆分的已批计划，请先核对投放范围');
 if(!book.plans.length||book.cap<=0||book.remaining<=0||book.remaining>book.cap||book.plans.some(x=>!x.remaining))fail('计划剩余额度不足或超出代投额度，请核实原计划');
 if(cent(a.cap)-release<Math.max(cent(book.z.all),cent(book.z.managed)+cent(a.shared.self)))fail('原户本月消耗和客户额度不足以保留，请调整账户预算');
 return release/100
}
function spOutline4(c,book){
 const {d,a,today,fail}=c;
 const assets=new Map(),entries=[];
 for(const {p,g,items} of book.plans){
  if((g.mediaEnd||p.end)<today||items.some(x=>x.review!=='已通过'||!['投放中','已暂停','已通过'].includes(x.state)))fail('有已过期、待审或被拒广告，请先核对原户');
  const links={};
  for(const [key,kind] of [['page','落地页'],['event','转化目标'],['identity','媒体身份'],['audience','人群包'],['exclude','人群包'],['product','商品']]){
   if(!g[key]||key==='audience'&&g[key]==='不限')continue;
   const src=d.lib.find(x=>x.account===a.id&&x.kind===kind&&x.name===g[key]&&x.state==='可用');
   const id=src?.id||g.id+'-'+key;
   assets.set(id,{old:id,name:g[key],kind,manual:!src});links[key]=id
  }
  const rows=[];
  for(const x of items){
   const asset=d.lib.find(v=>v.account===a.id&&v.id===x.material&&v.state==='可用');
   if(!asset)fail('请先核对 '+x.name+' 的原始素材');
   assets.set(asset.id,{old:asset.id,name:asset.name,kind:asset.kind});
   rows.push({old:x.id,name:x.name,material:x.material,live:x.state==='投放中',daily:x.daily})
  }
  entries.push({plan:p.id,group:g.id,title:p.title,name:g.name,links,ads:rows})
 }
 if(d.ads.some(v=>v.account===a.id&&v.state==='投放中'&&!entries.some(g=>g.ads.some(x=>x.old===v.id))))fail('有本月范围外的在投广告，请先核实排期');
 return {assets:[...assets.values()],entries}
}
function spFingerprint4(book){
 return JSON.stringify(book.plans.map(({p,g,items})=>[p.id,p.amount,p.end,g.id,g.name,g.area,g.device,g.state,g.mediaEnd,g.page,g.event,g.identity,g.product,g.audience,g.exclude,items.map(x=>[x.id,x.title,x.material,x.bid,x.daily,x.rev,x.review])]))
}
function spWrite4(c,t,b,kind,value,ref){
 const {d,at,by,month,fail,next}=c;
 if(d.flows.some(x=>x.state==='通过'&&(x.splitRef===ref||[t.account,t.target].includes(x.account)&&[x.refundRef,x.memo].includes(ref))))fail('资金凭证已使用，请勿重复记账');
 const debit=['拆户转出','媒体余额退款'].includes(kind),transfer=kind.startsWith('拆户');
 let left=cent(value);
 const cuts=[];
 if(debit){
  for(const l of mxLots4(d,b).filter(l=>l.owner==='公司'&&l.available>0)){
   const n=Math.min(left,cent(l.available));if(n<=0)break;
   cuts.push({lot:l.id,owner:'公司',value:n/100});left-=n
  }
  if(left||cent(b.cash)<cent(value))fail('资金不足或原充值批次已经变化')
 }
 const id=next('F'),account=b.id;
 b.cash=amount(b.cash+(debit?-value:value));
 const flow={id,account,by,at,done:at,kind,owner:'公司',value,state:'通过',split:t.id,splitRef:ref,
  memo:ref,checker:t.checker,comment:'拆户单 '+t.id+' · '+t.route,remaining:b.credit,balance:b.cash};
 if(debit&&!transfer)flow.refundRef=ref;
 d.flows.unshift(flow);
 d.mixEntries.unshift({id:next('MX'),month,at,by,owner:'公司',account,kind:transfer?kind:debit?'退回余额':'充值',
  value,flow:id,lot:debit?cuts[0].lot:id,ref,split:t.id,...(debit?{cuts}:{})});
 t.payments.push({id,kind,account,value,ref,by,at})
}
function spGuard4(a,type,q,fail){
 if(a.rollBusy&&!['grant','retryLead','register','bindVisit','submitLead','qualify','startVisit'].includes(type))fail('此账户正在跨月拆户，投放和对账请在媒体中心的跨月拆户中操作');
 const lock=a.sepLock;
 if(!lock)return;
 if(['grant','bucket','edit','qualify','retryLead','sendLead','register','bindVisit','submitLead'].includes(type))return;
 if(lock==='准备新户')fail('新户处于拆户准备期，请在账户拆分中处理');
 if(lock==='代投已停'&&type==='outsideEdit')fail('原代投已停，拆分核对期间请勿修改代投对象');
 if(['scanMedia','mediaTimer','sync4','retryJob','schedule','startVisit','outsideAdvance','outsideCreate','outsideEdit','outsideReview','acceptChange','requestChange','reviewChange','restoreChange','recallChange','sharedStop','sharedAssign','sharedApprove','sharedDispute','sharedReceipt','sharedVoid','guardSpend','guardConfirm','watchIntake'].includes(type))return;
 if(type==='adAction'&&q.op==='暂停')return;
 fail('拆户期间已锁定资金、计划与预算操作，请在账户拆分中继续或撤销')
}
function spTrail4(c,t,stage,action,detail){
 t.stage=stage;t.updated=c.at;t.trail.push({at:c.at,by:c.by,action,detail});c.audit('拆户 · '+action,t.id+' · '+detail)
}
function spBegin4(c,own,scope){
 const {q,d,a,account,at,by,month,op,add,txt,eligible,fail,deny,u}=c;
 if(!op)deny();
 eligible();const book=spClean4(c);
 if(a.sepLock||d.splits.some(r=>r.account===account&&spRunning4(r)))fail('此账户有未完成的拆户单');
 if(!book.company)fail('当前没有待迁出的公司资金，请核实资金归属');
 if(q.consent!==true)fail('请确认旧户由客户保留，已取得迁移授权');
 const basis=txt(q.basis,140,'客户确认单号'),outline=spOutline4(c,book);
 const code=txt(q.code,40,'新媒体账户编号');
 let b=d.accounts.find(x=>x.media===a.media&&x.code===code);
 if(b){
  own(b.id);
  if(b.id===account||b.client!==a.client||b.cash||b.credit||b.shared||b.sepLock||['lib','ads','groups','rows','plans','flows','outsidePool','bills','auto','visits','requests'].some(k=>d[k].some(x=>x.account===b.id)))fail('目标须为同客户、同媒体、无存量业务的独立空账户');
  spBudget4(c,b,book)
 }else{
  if(scope&&!scope.clients.includes(a.client))deny();
  spBudget4(c,{cap:0},book);
  coreApply(d,{type:'account',media:a.media,client:a.client,owner:a.owner,code,name:txt(q.name,60,'新账户名称'),cap:1,target:a.target},{name:by,role:'operator'},at);
  b=d.accounts.at(-1);b.cap=0;v4Init(d)
 }
 b.sepLock='准备新户';a.sepLock='准备旧户';
 const t=add('splits','SP',{month,target:b.id,basis,trail:[],payments:[],originalCash:a.cash,originalCompany:book.company,originalClient:book.customer,sourceKey:spFingerprint4(book),...outline});
 apply(d,{type:'grant',step:'invite',account:b.id},u,at);
 spTrail4(c,t,'待授权','建立拆户单',a.code+' → '+b.code+' · '+basis+' · 仅迁代投')
}


function spCutover4(c,t,b,book){
 const {d,a,by,at,today,month,fail}=c,release=spBudget4(c,b,book);
 if(cent(b.cash)!==cent(t.amount)||(t.bridge?cent(book.company)!==cent(t.bridge.pending):book.company)||!mxReport4(d,b,t.month).balanced)fail('两户资金尚未核平');
 if(t.assets.some(asset=>!d.lib.some(x=>x.id===asset.id&&x.account===b.id&&x.state==='可用')))fail('新户有未就绪的资产');
 if(spLines4(t).some(x=>x.review!=='已通过'))fail('请先完成新广告审核');
 const daily=a.shared.daily,z=shMonth4(d,a,month,today),note='拆户单 '+t.id+' · 独立扣费，禁止跨户用款';
 const guard={since:at,at,by,note,cut:a.guard?.cut??0,warn:a.guard?.warn??300,separate:true,acl:true};
 const stamp={day:today,spent:z.daySpend};
 a.cap=amount(a.cap-release);b.cap=amount(b.cap+release);
 b.bucket='独立代投';a.bucket='客户自投';
 b.policy={...policy4(a)};b.rebate=a.rebate;b.fee=a.fee;
 b.guard={...guard,side:'公司',peer:a.id,scope:'客户无操作权'};
 a.guard={...guard,side:'客户',peer:b.id,scope:a.shared.auto?'授权单条暂停':a.shared.canPause?'只告警不自动暂停':'仅可查询'};
 b.shared={since:month,managed:book.cap,self:0,daily:Math.min(daily,book.cap),warn:80,auto:false,canPause:false,floor:0,reason:note,by,edited:at,carry:{...stamp,remaining:Math.max(0,amount(daily-z.daySpend))}};
 a.shared.managed=0;a.shared.daily=0;
 for(const r of [a,b]){delete r.sepLock;Object.assign(r.mix,{rule:'禁止跨用',agreement:note,at,by})}
 for(const token of book.outside)if(shConfirmed4(token)&&token.basis==='仅收媒体费'&&!token.guardProof)token.guardProof={by:token.financeBy,note:token.proof,at};
 for(const e of t.entries){
  const {p,g,remaining}=book.plans.find(x=>x.p.id===e.plan);
  const meta={at,by,split:t.id,account:b.id};
  p.archived=t.id;g.archived=t.id;
  if(!book.outside.some(x=>x.mediaPlan===g.id))g.state='暂停';
  const keys=e.ads.map(r=>r.id);
  d.plans.unshift({...meta,id:e.newPlan,title:p.title,goal:p.goal,amount:remaining,start:p.start>today?p.start:today,end:p.end,state:'linked',group:e.newGroup,decidedBy:t.checker,decidedAt:t.approved,linkedBy:by,linkedAt:at,channels:keys,campaign:keys[0],fromPlan:p.id});
  const newGroup={...meta,id:e.newGroup,plan:e.newPlan,state:e.on?'启用':'暂停',fromGroup:g.id};
  for(const key of ['name','objective','area','device','age','audience','exclude','page','event','identity','product','mediaStart','mediaEnd'])if(g[key]!=null)newGroup[key]=g[key];
  d.groups.unshift(newGroup);
  for(const r of e.ads){
   const x=c.one('ads',r.old);
   x.archived=t.id;
   const already=d.rows.filter(k=>k.account===a.id&&k.campaign===x.id&&k.date===today).reduce((n,k)=>n+cent(k.spend),0)/100;
   const daily=Math.min(x.daily,remaining);
   const runnable=r.live&&e.on&&newGroup.state==='启用'&&daily>0&&already<x.daily&&
    (newGroup.mediaStart||p.start)<=today&&(newGroup.mediaEnd||p.end)>=today&&shLimit4(d,b,today)>0&&cashLimit4(d,b,month)>0;
   d.ads.unshift({...meta,id:r.id,name:x.name,title:r.copy||x.title,cta:x.cta,bid:x.bid,daily,group:e.newGroup,material:r.newMaterial,
    state:runnable?'投放中':'已暂停',review:'已通过',reason:'',rev:1,simulated:true,flight:'',fromAd:x.id,carry:{day:today,limit:Math.max(0,amount(x.daily-already))}});
   r.result=runnable?'投放中':'已暂停'
  }
 }
 for(const rule of d.auto.filter(x=>x.account===a.id))rule.enabled=false;
 t.liveAt=at;t.amountLeft=book.customer;t.budget=book.remaining;t.capMoved=release;t.beforeSpend=book.z.all;
 if(t.bridge)return;
 t.problem='';spTrail4(c,t,'待验收','切换并回读','新代投户 '+b.code+' · 仅承接剩余计划额度 ¥'+book.remaining+' · 已开启 '+spLines4(t).filter(x=>x.result==='投放中').length+' 条')
}
function spAction4(c,own,scope){
 const {q,type,d,a,account,at,by,month,today,op,review,txt,num,pick,next,eligible,fail,deny,u}=c;
 const finance=['finance','admin'].includes(u.role);
 if(type==='spApprove'?!review:type==='spPay'?!finance:!op)deny();
 if(type==='spStart')return spBegin4(c,own,scope);
 const t=c.one('splits'),b=own(t.target),lines=spLines4(t);
 if(t.bridge)fail('已进入跨月拆户，请从对应拆户单继续');
 const write=(stage,action,detail)=>spTrail4(c,t,stage,action,detail);
 const expect=(...states)=>{if(!states.includes(t.stage))fail('拆户进度已变化，请检查当前步骤')};
 const check=()=>{
  eligible();if(!spReady4(b,today))fail('请先核实新户授权');
  if(month!==t.month)fail('已跨账期，请核实本月预算与原户结算');
  const book=spClean4(c,!!t.frozen);
  if(spFingerprint4(book)!==t.sourceKey)fail('原账户配置已变化，请恢复原配置或撤销后重新盘点');
  spBudget4(c,b,book);return book
 };
 if(type==='spAbort'){
  if(!spRunning4(t)||t.payments.length||t.liveAt)fail('已有实付资金或已切换，禁止自动回退资金和广告');
  const reason=txt(q.reason,120,'撤销原因');
  if(q.resume&&t.frozen){
   eligible();const book=spClean4(c,true);
   if(t.sourceKey!==spFingerprint4(book))fail('原配置已变化，请保持暂停，单独核实');
   const ids=lines.filter(r=>r.live).map(r=>r.old);
   if(ids.length)deliver4({...c,type:'adAction',q:{ids,op:'开启'}})
  }
  for(const x of d.lib.filter(v=>v.account===b.id&&v.split===t.id))x.splitCancelled=true;
  b.pending=false;delete b.sepLock;delete a.sepLock;t.withdrawn=at;
  write('已撤销','撤销拆户',reason+(q.resume&&t.frozen?' · 已恢复原在投广告':' · 保留当前广告状态'));return
 }
 if(type==='spAuth'){
  expect('待授权');
  if(q.retry){apply(d,{type:'grant',step:'invite',account:b.id},u,at);write(t.stage,'重新邀请',b.code);return}
  if(q.reject){apply(d,{type:'grant',step:'decline',account:b.id,invite:q.invite},u,at);write(t.stage,'授权拒绝','原户正常投放');return}
  if(!q.separate||!q.rights)fail('请核实独立扣费、媒体主体和操作权限');
  apply(d,{type:'grant',step:'accept',account:b.id,code:q.code,invite:q.invite},u,at);
  t.access=at;write('待备料','新户授权',b.code+' · 已核实独立扣费及操作权限');return
 }
 if(type==='spAssets'){
  expect('待备料');check();
  const method=pick(q.method,a.media==='巨量引擎'?['授权绑定','原文件重传']:['原文件重传']);
  if(!q.rights||!q.trace)fail('请确认素材使用权及落地页、身份和转化目标的重新关联');
  if(q.fail){write(t.stage,'素材校验未通过','模拟媒体拒绝复用，请核实原文件和授权后重试');t.problem='素材授权校验失败，请改用有权使用的原文件或补充授权。';return}
  for(const asset of t.assets){
   const x=d.lib.find(v=>v.account===account&&v.id===asset.old);
   const media=['图片','视频'].includes(asset.kind);
   const item={id:next('M'),account:b.id,by,at,kind:asset.kind,name:asset.name,tag:x?.tag||'新户重建',state:'可用',extra:x?.extra||'已在模拟媒体重新关联',image:x?.image||'',key:x?.key||'',split:t.id};
   d.lib.unshift(item);asset.id=item.id;asset.method=media?method:asset.kind==='媒体身份'?'重新授权':'重新关联'
  }
  t.problem='';write('待重建','素材与资产就绪',method+' · '+t.assets.length+' 项 · 已重新核对转化链路');return
 }
 if(type==='spBuild'){
  expect('待重建','审核驳回');const book=check();
  for(const e of t.entries){
   const g=book.plans.find(x=>x.p.id===e.plan);
   e.newPlan??=next('P');e.newGroup??=next('G');e.amount=g.remaining;e.on=g.g.state==='启用';
   for(const r of e.ads){
    r.id??=next('AD');r.newMaterial=t.assets.find(x=>x.old===r.material).id;
    if(r.review==='已拒绝')r.copy=txt(q.title,80,'修订广告文案');
    r.review='审核中'
   }
  }
  t.problem='';write('审核中','重建并送审',lines.length+' 条新广告保持关闭 · 不继承原审核和学习状态');return
 }
 if(type==='spReview'){
  expect('审核中');check();
  const reject=q.refuse?txt(q.reason,130,'审核意见'):'';
  for(const [i,r] of lines.entries())r.review=i===0&&reject?'已拒绝':'已通过';
  t.problem=reject;write(reject?'审核驳回':'待停旧','收到模拟审核结果',reject||'全部通过，目标广告仍关闭');return
 }
 if(type==='spFreeze'){
  expect('待停旧');const book=check();
  if(!q.confirm)fail('请先核对新户回传配置及停投范围');
  if(q.fail){t.problem='模拟暂停写入失败，原投放未切换。';write(t.stage,'旧户暂停失败',t.problem);return}
  for(const row of lines){
   const x=c.one('ads',row.old);row.live=x.state==='投放中';
   if(row.live)x.state='已暂停';
   if(liveMedia4(d,c.one('groups',x.group),x).ad.state==='投放中')fail('原广告仍在投放，禁止继续')
  }
  a.sepLock='代投已停';t.frozen=at;t.problem='';t.amount=book.company;t.tail=0;
  write('待复核','已回读旧户暂停',lines.filter(r=>r.live).length+' 条代投已停，客户自投不变 · 待转 ¥'+book.company);return
 }
 if(type==='spTail'){
  expect('待复核','待划转','待退款');const book=check();
  const value=num(q.value,.01),x=c.one('ads',q.ad);
  if(!lines.some(v=>v.old===x.id&&v.live)||value>=book.company||value>=book.plans.find(e=>e.g.id===x.group).remaining)fail('请核实原在投广告与剩余资金，不能超过剩余额度');
  const ref=txt(q.ref,90,'媒体补扣流水号');if(t.tailRefs?.includes(ref))fail('该补扣流水已登记');
  const row=metricRow(c,x);
  mxUse4(c,'代投',x.id,value);row.spend=amount(row.spend+value);a.cash=amount(a.cash-value);
  (t.tailRefs??=[]).push(ref);t.tail=amount(t.tail+value);t.amount=amount(t.amount-value);t.checker='';t.problem='已补记旧户消耗，需再次复核可转金额。';
  write('待复核','补记停投前消耗',ref+' · '+x.id+' ¥'+value);return
 }
 if(type==='spApprove'){
  expect('待复核');if(by===t.by)deny();
  const book=check(),memo=txt(q.memo,130,'复核意见');
  if(q.reject){t.problem=memo;write(t.stage,'退回核实',memo);return}
  if(!q.confirm||q.balance!==a.cash||q.value!==book.company||!book.company)fail('请复核实扣、媒体余额和公司可迁金额');
  const route=pick(q.route,a.media==='巨量引擎'&&!t.noTransfer?['账户划转','退回重充']:['退回重充']);
  t.checker=by;t.approved=at;t.route=route;t.amount=book.company;t.problem='';
  write(route==='账户划转'?'待划转':'待退款','资金复核通过',memo+' · '+route+' ¥'+t.amount);return
 }
 if(type==='spPay'){
  expect('待划转','待退款','待重充');const book=check();
  const transfer=t.stage==='待划转',fund=t.stage==='待重充';
  if(!t.checker||!t.amount||book.company!==(fund?0:t.amount)||b.cash)fail('原批次或新户余额变化，请重新核实');
  if(q.fail){
   t.problem=txt(q.ref,100,'失败原因');
   if(transfer&&q.fallback){t.checker='';write('待复核','划转不可用',t.problem+' · 改走退回重充需重新审批');t.noTransfer=true}
   else write(t.stage,'未收到成功回执',t.problem);
   return
  }
  if(!q.confirm||q.value!==t.amount||q.code!==(fund||transfer?b.code:a.code))fail('请核对收付账户、金额及到账证明');
  if(transfer&&t.noTransfer)fail('此账户不在可转范围，请改走退回重充');
  const ref=txt(q.ref,90,'媒体回执号');
  if(!b.shared){
   b.shared={since:month,managed:0,daily:0,self:0,warn:80,canPause:false,auto:false,floor:0,reason:t.basis};
   b.mix={since:month,enabledAt:at,previous:{open:0,self:0,dsp:0},rule:'禁止跨用',agreement:t.basis,at,by}
  }
  if(!fund)spWrite4(c,t,a,transfer?'拆户转出':'媒体余额退款',t.amount,ref);
  if(fund||transfer)spWrite4(c,t,b,transfer?'拆户转入':'公司垫资充值',t.amount,transfer?ref+'-入':ref);
  t.problem='';write(fund||transfer?'待切换':'待重充',transfer?'划转两端到账':fund?'新户充值到账':'原路退款到账',ref+' · ¥'+t.amount);return
 }
 if(type==='spLive'){
  expect('待切换');const book=check();
  if(q.fail){t.problem='模拟媒体开启失败，两边代投均保持关闭，请核实后重试。';write(t.stage,'新户未开启',t.problem);return}
  if(q.confirm!==true)fail('请核对独立扣费、旧广告暂停状态与新广告审核结果');
  return spCutover4(c,t,b,book)
 }
 if(type==='spFinish'){
  expect('待验收');
  if(d.ads.some(x=>x.account===a.id&&x.state==='投放中')||lines.some(v=>!d.ads.some(x=>x.id===v.id&&x.account===b.id)))fail('存在重复投放风险或缺少广告映射');
  if([a,b].some(x=>gfDirty4(d,x)||!spReady4(x,today)||!mxReport4(d,x,month).balanced||cent(shMonth4(d,x,month).cash)!==cent(x.cash)))fail('请先同步并核对两户授权、消耗和余额');
  if(!q.confirm)fail('请核对两户收支和编号映射');
  write('已验收','完成验收',txt(q.memo,130,'验收说明'));return
 }
 fail('请核对拆户操作')
}



// 业务发生月、媒体确认日和客户结算账期分别记录。示例时间只作用于对应拆户单。
const rollService4=Symbol('跨月拆户');
const rollTypes4=['roRequest','roReview','roCredit','roSwitch','roSpend','roNext','roTail','roVisit','roRefund','roCheck','roVerify','roSettle','roCancel','roAdd'];
const roFirst4=m=>m+'-01';
const roEnd4=m=>new Date(Date.UTC(+m.slice(0,4),+m.slice(5,7),0)).toISOString().slice(0,10);
const roFollowing4=m=>new Date(Date.UTC(+m.slice(0,4),+m.slice(5,7),1)).toISOString().slice(0,7);
const roTime4=(day,hour)=>new Date(day+'T'+hour+':00+08:00').toISOString();
const roAll4=(arr,k)=>arr.reduce((sum,x)=>sum+cent(x[k]||0),0)/100;
function rollAdjustment4(d,a,month){
 return d.splits?.find(t=>t.account===a.id&&t.bridge?.next===month&&t.bridge.delta?.locked)?.bridge.delta
}
function roVisit4(d,t){
 return d.visits.find(v=>v.account===t.account&&v.bound&&v.stage==='已绑定'&&monthOf(v4Day(v.at))===t.month&&spLines4(t).some(x=>x.old===v.ad))
}
function roParts4(d,t,m){
 return [t.account,t.target].map(account=>{
  const a=d.accounts.find(v=>v.id===account);
  const z=a.shared?shMonth4(d,a,m):{opening:0,managed:0,all:0,external:0,charged:0,returned:0,cash:0,clientCharged:0},bill=shDone4(d,a,m),snapshot=bill||billStats(d,a,m);
  return {a,z,bill,snapshot}
 })
}
function roTotal4(d,t,m){
 const rows=roParts4(d,t,m),bs=rows.map(r=>r.snapshot);
 const state=rows.every(r=>r.bill?.state==='已结算')?'已结算':rows.some(r=>r.bill?.state==='待核对')?'待核对':rows.some(r=>r.bill?.state==='已核对')?'已核对':'待对账';
 const sum=k=>roAll4(bs,k),current=roAll4(rows.map(x=>x.z),'managed');
 return {m,rows,state,media:roAll4(rows.map(x=>x.z),'all'),managed:current,self:roAll4(rows.map(x=>x.z),'external'),
  principal:sum('principal'),fee:sum('fee'),due:sum('due'),adjust:sum('adjust'),extra:sum('adjustFee'),base:sum('feeBase')}
}
function roPhase4(d,t){
 const h=t.bridge;
 if(!h)return 'roRequest';
 if(!h.approved)return 'roReview';
 if(!h.credited)return 'roCredit';
 if(!t.liveAt)return 'roSwitch';
 if(!h.started)return 'roSpend';
 if(!h.forward)return 'roNext';
 for(const m of [t.month,h.next]){
  const state=roTotal4(d,t,m).state;
  if(state==='待核对')return 'roVerify';
  if(state==='已核对')return 'roSettle';
  if(state==='已结算')continue;
  if(m===t.month&&h.early)return 'roCheck';
  if(!h.delta)return 'roTail';
  if(!h.eventDone)return 'roVisit';
  if(h.pending>0)return 'roRefund';
  return 'roCheck'
 }
 return 'done'
}
const roLabels4={roRequest:'待申请',roReview:'垫资待审',roCredit:'待垫资',roSwitch:'待切流',roSpend:'待核月底消耗',roNext:'待跨月',roTail:'待核尾量',roVisit:'待核回传',roRefund:'待收退款',roCheck:'待月结',roVerify:'待核账单',roSettle:'待收款',done:'已验收'};
const roRole4=type=>['roVerify','roReview'].includes(type)?'reviewer':['roCredit','roRefund','roCheck','roSettle'].includes(type)?'finance':'operator';
function roShare4(entries,total,i){
 const sum=entries.reduce((n,e)=>n+cent(e.remaining),0);
 const before=entries.slice(0,i).reduce((n,e)=>n+cent(e.remaining),0);
 return (Math.round(cent(total)*(before+cent(entries[i].remaining))/sum)-Math.round(cent(total)*before/sum))/100
}

function rollApply4(c,own){
 const {q,d,a,type,account,by,u,fail,deny,op,txt,num,next}=c;
 const t=c.one('splits'),b=own(t.target),h=t.bridge,phase=roPhase4(d,t);
 const role=roRole4(type),m=t.month,n=roFollowing4(m);
 const extraSpend=type==='roAdd'&&h?.forward&&roTotal4(d,t,n).state==='待对账';
 const early=type==='roCheck'&&['roTail','roRefund'].includes(phase)&&roTotal4(d,t,m).state==='待对账'&&q.early===true;
 if(role==='reviewer'?!c.review:role==='finance'?!['finance','admin'].includes(u.role):!op)deny();
 if(type==='roCancel'){
  if(!h||h.credited||t.payments.length)fail('已有垫资到账或尚未申请，不能撤回');
  const reason=txt(q.reason,110,'撤回原因');
  delete t.bridge;delete a.rollBusy;delete b.rollBusy;t.checker='';t.route='';t.problem='';
  spTrail4(c,t,'待停旧','已撤回垫资申请',reason);return
 }
 if(phase!==type&&!early&&!extraSpend)fail('进度已变化，请刷新后核对当前操作');
 if(!h&&t.stage!=='待停旧')fail('请先完成新户的授权、备料和广告审核');
 const second=type==='roNext'||h?.forward;
 if(t.rollSample!==true&&c.month!==(second?n:m)&&!(type==='roSpend'&&c.month===n))fail(second?'请在次月核对真实账期，示例工作区可模拟跨月':'请先核实月底切换窗口');
 const sim=t.rollSample===true;
 const times={roRequest:'14:00',roReview:'14:30',roCredit:'16:00',roSwitch:'20:00',roSpend:'23:55',roNext:'08:00',roAdd:'09:00',roTail:'11:00',roVisit:'12:00',roRefund:'14:00',roCheck:'16:00',roVerify:'17:00',roSettle:'18:00'};
 const settle=['roCheck','roVerify','roSettle'].includes(type);
 const priorClosed=second&&shDone4(d,a,m)?.state==='已结算';
 const target=!second?roEnd4(m):settle&&priorClosed?roEnd4(n):type==='roRefund'?n+'-05':settle?n+'-03':roFirst4(n);
 const proposed=roTime4(target,times[type]);
 const at=sim?new Date(Math.max(Date.parse(proposed),Date.parse(t.updated)+60000)).toISOString():c.at;
 const day=v4Day(at),stamp={...c,at,month:monthOf(day),today:day};
 const exec=(r,action,time=at)=>apply(d,{...action,account:r.id},u,time,rollService4);
 const log=(action,detail,problem='')=>{
  t.problem=problem;t.stage=roLabels4[roPhase4(d,t)];t.updated=at;
  t.trail.push({at,by,action,detail});c.audit('跨月拆户 · '+action,t.id+' · '+detail);
  if(t.stage==='已验收'){delete a.rollBusy;delete b.rollBusy}
 };
 const yes=()=>{if(q.confirm!==true)fail('请核实凭据和操作范围后再提交')};
 const receipt=()=>{
  const ref=txt(q.ref,80,'流水号');
  if(d.flows.some(x=>x.state==='通过'&&[x.splitRef,x.refundRef,x.memo].includes(ref))||d.splits.some(x=>x.bridge?.delta?.ref===ref||x.bridge?.receipts?.some(y=>y.ref===ref)))fail('该流水号已使用，请勿重复记账');
  return ref
 };
 const check=()=>{
  c.eligible();
  if(!spReady4(b,day))fail('请续期代投新户的媒体授权');
  const book=spClean4(stamp);
  if(!book.running.length||spFingerprint4(book)!==t.sourceKey||!spLines4(t).every(x=>x.review==='已通过'))fail('请核实两户配置、原在投清单及新广告审核');
  spBudget4(stamp,b,book);
  if(book.company<=0||book.plans.some(x=>x.g.state!=='启用'||(x.g.mediaEnd||x.p.end)<day))fail('原户可退公司资金或在投排期异常');
  return book
 };
 if(type==='roRequest'){
  const book=check(),value=num(q.value,.01),reserve=num(q.reserve,0),limit=num(q.limit,.01);
  const auth=txt(q.basis,100,'客户签认依据');
  if(b.cash||b.shared||t.payments.length||value>book.company||reserve>=book.remaining||limit>book.cap||limit>value)fail('请核实垫资上限、尾量预留与次月独立预算');
  if(q.isolation!==true||q.confirm!==true)fail('请确认新户独立扣费、原户资金管控以及两个月的投放授权');
  for(const [i,x] of book.plans.entries())if(roShare4(book.plans,limit,i)<=0||x.remaining<=roShare4(book.plans,reserve,i))fail('各计划预算不足，请重新分配');
  t.bridge={value,limit,reserve,auth,next:n,requestedBy:by,pending:book.company,received:0,receipts:[],rate:a.fee,oldSelf:book.customer,requestAt:at};
  t.amount=value;t.route='公司先垫 · 次月退款';a.rollBusy=t.id;b.rollBusy=t.id;
  log('提交垫资申请',auth+' · 先垫 ¥'+value+' · 次月预算 ¥'+limit+' · 预留尾量 ¥'+reserve);return
 }
 if(type==='roReview'){
  if(by===h.requestedBy||by===t.by)deny();
  const memo=txt(q.memo,120,'审批意见');
  if(q.reject){
   delete t.bridge;delete a.rollBusy;delete b.rollBusy;t.stage='待停旧';t.problem=memo;t.route='';
   spTrail4(c,t,'待停旧','垫资退回',memo);return
  }
  yes();check();t.checker=by;t.approved=at;h.approved=at;
  log('垫资与次月预算已批',memo+' · ¥'+h.value);return
 }
 if(type==='roCredit'){
  const book=check();
  if(q.fail){log('新户未到账','原户代投继续，暂不切换','充值未成功，核实回执后重试。');return}
  yes();if(q.value!==h.value||q.code!==b.code||b.cash||book.company!==h.pending)fail('到账金额、账户或原户账面变化，请重新核实');
  const ref=receipt();
  b.shared={since:m,managed:0,daily:0,self:0,warn:80,canPause:false,auto:false,floor:0,reason:h.auth};
  b.mix={since:m,enabledAt:at,previous:{open:0,self:0,dsp:0},rule:'禁止跨用',agreement:h.auth,at,by};
  spWrite4(stamp,t,b,'公司垫资充值',h.value,ref);
  h.credited=at;h.creditRef=ref;log('新户独立到账',ref+' · ¥'+h.value+'，原户资金未动');return
 }
 if(type==='roSwitch'){
  const book=check();yes();
  if(q.fail||q.stopFail){
   const why=q.fail?'新户开启未确认，原户继续投放':'原户暂停未确认，已回读新户关闭，原户继续投放';
   log('切换未完成',why,why+'。已到账的垫资保留，不重复充值。');return
  }
  if(book.company!==h.pending||b.cash!==h.value||a.fee!==h.rate)fail('资金或合同已变化，请核实');
  const items=book.plans.map((x,i)=>({...x,remaining:amount(x.remaining-roShare4(book.plans,h.reserve,i)),nextAmount:roShare4(book.plans,h.limit,i)}));
  if(items.some(x=>x.remaining<=0))fail('预留后无可用计划预算');
  const proposedAds=spLines4(t).filter(r=>c.one('ads',r.old).state==='投放中');
  if(!proposedAds.length||shLimit4(d,a,day)<=0)fail('旧户无在投或可用额度，请先核实');
  for(const [i,x] of items.entries())t.entries[i].renew=x.nextAmount;
  for(const r of spLines4(t))r.live=c.one('ads',r.old).state==='投放中';
  t.frozen=at;
  spCutover4(stamp,t,b,{...book,plans:items,remaining:amount(book.remaining-h.reserve)});
  if(!proposedAds.every(r=>r.result==='投放中'))fail('新户未全部就绪，保留原投放，请核对排期和日限');
  for(const r of proposedAds)c.one('ads',r.old).state='已暂停';
  h.original=book.company;h.before=book.z.managed;h.daily=b.shared.daily;
  log('切流完成',proposedAds.length+' 条新广告确认启用，原代投按编号暂停。自投保留，原户公司可退额暂估 ¥'+h.pending);return
 }
 if(type==='roAdd'){
  const ref=receipt(),value=num(q.value,.01);
  if(h.additional?.some(p=>p.ref===ref))fail('该消耗已同步，请勿重复登记');
  if(!spLines4(t).some(r=>r.id===q.ad&&r.live))fail('请选择新户代投广告');
  exec(b,{type:'sync4',kind:'报表同步',targetAd:q.ad,increment:value});
  (h.additional??=[]).push({at,ref,value,by,ad:q.ad});h.newSpend=amount(h.newSpend+value);
  log('同步次月消耗',q.ad+' · '+ref+' · ¥'+value+'，原户待退不变',t.problem);return
 }
 if(type==='roSpend'||type==='roNext'){
  const opening=type==='roNext',value=num(q.value,0),selected=spLines4(t).find(r=>r.id===q.ad&&r.live);
  if(!selected)fail('请核实承接的代投广告');
  if(!opening&&value>=b.cash)fail('需留存次月续投资金，不能花完垫款');
  if(opening){
   yes();
   if(value>b.cash||value>h.limit)fail('请核对次月预算和新户实际余额');
   for(const e of t.entries){
    const g=d.groups.find(x=>x.account===b.id&&x.id===e.newGroup),p=d.plans.find(x=>x.id===e.newPlan&&x.account===b.id);
    if(!p||!g||g.plan!==p.id)fail('新户计划已变化');
    e.nextPlan=next('P');g.plan=e.nextPlan;g.mediaStart=roFirst4(n);g.mediaEnd=roEnd4(n);
    d.plans.unshift({...p,id:e.nextPlan,title:p.title.slice(0,48)+' · '+n,fromPlan:p.id,amount:e.renew,start:g.mediaStart,end:g.mediaEnd,by,at,linkedAt:at});
    for(const r of e.ads){
     const ad=d.ads.find(x=>x.account===b.id&&x.id===r.id);
     ad.daily=Math.min(e.renew,r.daily);
     if(r.live&&ad.review==='已通过'&&g.state==='启用'&&b.cash>0)ad.state='投放中'
    }
   }
   b.shared.managed=h.limit;b.shared.daily=Math.min(h.daily,h.limit);
  }
  const clock=opening||monthOf(day)===m?at:roTime4(roEnd4(m),'23:59');
  if(value)exec(b,{type:'sync4',kind:'报表同步',targetAd:selected.id,increment:value},clock);
  if(opening){h.forward=at;h.newSpend=value}
  else{h.started=at;h.monthSpend=value}
  log(opening?'次月计划生效':'核实新户月底消耗',(opening?n:m)+' · '+selected.id+' · ¥'+value+' · 余款 ¥'+b.cash);return
 }
 if(type==='roTail'){
  yes();
  const ad=c.one('ads',q.ad),value=num(q.value,0),ref=receipt();
  if(!spLines4(t).some(r=>r.live&&r.old===ad.id)||value>h.pending)fail('请核实原户代投广告和扣款金额');
  const bill=shDone4(d,a,m),locked=bill?.state==='已结算';
  if(bill&&!locked)fail('请先完成上月账单审批或退回');
  const date=v4Day(t.liveAt),eventAt=new Date(Math.max(Date.parse(roTime4(date,'00:00')),Date.parse(t.liveAt)-60000)).toISOString();
  if(value){
   mxUse4(stamp,'代投',ad.id,value,eventAt);
   const entry=d.mixEntries[0];entry.ref=ref;entry.split=t.id;entry.late=true;
   // 原始日报归实际投放日。已结客户单保持原值，差额进入下一账期。
   let row=d.rows.find(r=>r.account===account&&r.date===date&&r.campaign===ad.id);
   if(!row){row={account,campaign:ad.id,name:ad.name,date,impressions:0,clicks:0,conversions:0,spend:0,batch:'媒体补报'};d.rows.push(row)}
   row.spend=amount(row.spend+value);row.late=amount((row.late||0)+value);
   c.add('hours','H',{at:eventAt,ad:ad.id,material:ad.material,group:ad.group,area:c.one('groups',ad.group).area,device:c.one('groups',ad.group).device,spend:value,clicks:0,impressions:0,conversions:0,hour:date+' '+String(new Date(Date.parse(eventAt)+288e5).getUTCHours()).padStart(2,'0')+':00'});
   a.cash=amount(a.cash-value)
  }
  h.pending=amount(h.pending-value);
  const fee=locked?amount(amount((bill.feeBase+value)*bill.service/100)-bill.fee):amount(amount((h.before+value)*h.rate/100)-amount(h.before*h.rate/100));
  t.tail=value;h.delta={date,at,month:m,value,ref,fee,ad:ad.id,locked,over:Math.max(0,amount(value-h.reserve))};
  log('核定原户尾量',ref+' · '+date+' · ¥'+value+(locked?' · 已锁账，次月补差':' · 原月重算')+' · 退款调整为 ¥'+h.pending);return
 }
 if(type==='roVisit'){
  const v=h.visit?c.one('visits',h.visit):roVisit4(d,t);
  if(!v){yes();h.eventDone=at;log('核实回传','未发现可补报的原户到访');return}
  if(h.visit){
   const prev=c.one('relay',h.relay);
   if(prev.status==='失败')exec(a,{type:'retryLead',id:h.relay});
  }else{
   const order=txt(q.order,48,'业务单号');
   if(d.leads.some(l=>l.order===order&&d.accounts.find(x=>x.id===l.account)?.client===a.client))fail('该客户业务单已提交，请勿重复回传');
   exec(a,{type:'submitLead',id:v.id,order,name:'小禾',fault:!!q.fault});
   h.visit=v.id;h.relay=d.relay.find(r=>r.lead===v.lead&&r.account===a.id)?.id
  }
  const r=c.one('relay',h.relay);
  if(r.status!=='失败')h.eventDone=at;
  log('跨月转化 · '+r.status,v.ad+' · '+v.click+' · '+r.why,r.status==='失败'?'原点击仍归旧户。核实授权及归因窗口后，仅重试同一笔回传。':'');return
 }
 if(type==='roRefund'){
  if(q.fail){log('退款未到账','仍有 ¥'+h.pending+' 待退','回执未成功，原户退款保持在途，新户继续投放。');return}
  yes();const value=num(q.value,.01),ref=receipt();
  if(q.code!==a.code||value>h.pending||cent(gfFunds4(d,a).company.cash)!==cent(h.pending))fail('原户或退款金额不符，禁止退到客户余额');
  spWrite4(stamp,t,a,'媒体余额退款',value,ref);
  h.pending=amount(h.pending-value);h.received=amount(h.received+value);
  log('确认原户退款',ref+' · 退回公司 ¥'+value+' · 剩余待退 ¥'+h.pending);return
 }
 const period=roTotal4(d,t,m).state==='已结算'?n:m,part=roTotal4(d,t,period);
 if(q.month!==period)fail('请核实对账月份');
 if(type==='roCheck'){
  yes();const ref=txt(q.ref,80,'媒体对账凭据');
  if(early&&!h.delta&&!q.lock)fail('请确认上月结算后只允许次月补差');
  if(early)h.early=true;
  let mismatch=false;
  for(const [i,x] of part.rows.entries()){
   exec(x.a,{type:'sharedCheck',month:period,ref:ref+'-'+x.a.code,spent:q['spent'+i],balance:q['balance'+i]});
   if(!d.sharedChecks[0].ok)mismatch=true
  }
  if(mismatch){log('双户对账差异',period+' · '+ref,'余额或消耗与媒体账单不一致，已暂停出账。请检查两户差额后重试。');return}
  for(const x of part.rows){
   exec(x.a,{type:'bill',month:period});
   const bill=shDone4(d,x.a,period);bill.roll=t.id;bill.mediaRef=ref;
  }
  log('两户对账一致',period+' · 客户应付 ¥'+part.due+' · '+ref);return
 }
 if(type==='roVerify'){
  const comment=txt(q.memo,120,'核对意见');
  if(!q.reject)yes();
  for(const x of part.rows)exec(x.a,{type:'checkBill',id:x.bill.id,ok:!q.reject,comment});
  log(q.reject?'退回账单':'核准两户账单',period+' · '+comment,q.reject?'本期两张账单已退回，待财务重新核实。':'');return
 }
 if(type==='roSettle'){
  yes();const ref=receipt();
  if(q.value!==part.due)fail('客户回款必须与本期两户合计应收一致');
  for(const x of part.rows)exec(x.a,{type:'closeBill',id:x.bill.id,memo:ref+' / '+x.a.code});
  h.receipts.push({month:period,value:part.due,ref,at,by});
  log('收款并锁账',period+' · '+ref+' · ¥'+part.due);return
 }
 fail('请选择跨月拆户操作')
}

export {fresh,apply,v4Init,visible4,allocation,planKeys,covers,evaluate4,billStats};
