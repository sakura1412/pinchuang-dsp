import test from 'node:test';
import assert from 'node:assert/strict';
import { fresh, apply, visible4, allocation } from './model.mjs';

function fixture(){
  const data=fresh(), now='2026-06-30T03:00:00.000Z';
  const run=(action,name='zy',role='operator')=>apply(data,action,{name,role},now);
  const decide=(id,approve=true,name='审批同事')=>run({type:'planDecision',id,approve,comment:'已复核'},name,'reviewer');
  run({type:'account',media:'巨量引擎',name:'华东',code:'000123',owner:'zy',cap:1000,client:'山野户外'});
  const account=data.accounts[0].id;
  const plan=(amount=400,end='2026-06-30')=>{
    run({type:'plan',title:'六月活动',goal:'收集报名',account,start:'2026-06-10',end,amount});
    return data.plans[0].id;
  };
  return {data,run,decide,account,plan};
}

test('审批时重新校验占用，预算不得降到已分配金额以下',()=>{
  const {run,decide,account,plan,data}=fixture();
  const a=plan(600),b=plan(500);
  assert.throws(()=>decide(a,true,'zy'),{status:403});
  assert.throws(()=>run({type:'planDecision',id:a,approve:true,comment:'审批'}),{status:403});
  decide(a);
  assert.throws(()=>decide(b),/不足/);
  run({type:'budget',account,cap:599.99,reason:'减少开支'});
  assert.throws(()=>run({type:'decision',id:data.requests[0].id,approve:true,comment:'同意'},'复核人','reviewer'),/低于/);
  run({type:'cancelPlan',id:a});decide(b);
  assert.equal(data.plans[0].state,'approved');
  assert.throws(()=>plan(501),/不足/);
  assert.throws(()=>plan(1,'2026-07-05'),/自然月/);
});
test('媒体广告不得重复计入重叠排期',()=>{
  const {run,decide,plan}=fixture();
  const a=plan(), b=plan(), campaign='0001234567890123456789';
  const link=id=>run({type:'linkAd',id,campaign});
  assert.throws(()=>link(a),/批准/);
  decide(a);decide(b);link(a);
  assert.throws(()=>link(b),/已经关联/);
  assert.throws(()=>run({type:'cancelPlan',id:a}),{status:403});
});
test('日报校验失败整批放弃，再次导入覆盖原值',()=>{
  const {data,run,account}=fixture();
  const row={account,date:'2026-06-29',campaign:'00011',name:'周末活动',spend:200.08,clicks:6,conversions:3,impressions:100};
  const batch=rows=>run({type:'import',file:'日报.csv',rows});
  assert.throws(()=>batch([row,row]),/重复/);
  assert.throws(()=>batch([row,{...row,clicks:120}]),/点击/);
  assert.equal(data.rows.length,0);
  batch([row]);batch([{...row,spend:200.09}]);
  assert.equal(data.rows.length,1);assert.equal(data.rows[0].spend,200.09);
  assert.equal(data.imports[0].updated,1);
  assert.equal(data.rows[0].campaign,'00011');
});

test('未关联消耗占用预算，计划关联多条广告后不重复占用',()=>{
 const data=fresh(),now='2026-05-14T09:00:00.000Z';
 const run=(q,review=false)=>apply(data,q,review?{name:'复核',role:'reviewer'}:{name:'zy',role:'operator'},now);
 run({type:'account',name:'华北',media:'巨量引擎',client:'客户乙',owner:'zy',cap:10000,code:'a001'});
 const account=data.accounts[0].id,plan={type:'plan',account,title:'测试',goal:'推广',start:'2026-05-01',end:'2026-05-30',amount:5000};
 run(plan);const id=data.plans[0].id;
 const row={account,campaign:'abc',date:'2026-05-14',name:'站外成交',impressions:900,clicks:60,conversions:15,spend:9000};
 run({type:'import',file:'报表.csv',rows:[row]});
 const pass={type:'planDecision',id,approve:true,comment:'同意'};
 assert.throws(()=>run(pass,true),/预算不足/);assert.throws(()=>run(plan),/额度不足/);
 run({type:'import',file:'修订.csv',rows:[{...row,spend:3000},{...row,campaign:'xyz',spend:2000}]});
 run(pass,true);run({type:'linkAd',id,campaign:'abc'});data.plans[0].channels=['abc','xyz'];
 run({...plan,amount:5000});assert.equal(data.plans.length,2)
});
test('公司和合同限制账户总预算，调额审批时再校验',()=>{
 const d=fresh(),now='2026-05-14T09:00:00Z';
 const save=(q,role='operator')=>apply(d,q,{role,name:role},now);
 save({type:'companyLimit',value:10000},'admin');
 const a={type:'account',client:'客户',media:'巨量引擎',owner:'zy',cap:6000,code:'119',name:'华北'};
 save(a);
 assert.throws(()=>save({...a,code:'120'}),/公司额度/);
 save({type:'client',edit:true,name:'客户',owner:'zy',industry:'家居',qualification:'已通过',contact:'zy',limit:7000});
 save({type:'budget',cap:8000,account:d.accounts[0].id,reason:'扩量'});
 assert.throws(()=>save({type:'decision',id:d.requests[0].id,approve:true,comment:'批准'},'reviewer'),/合同额度/);
 assert.equal(d.accounts[0].cap,6000)
});
function sandbox4(){
 const d=fresh(),now='2026-05-14T09:00:00Z';
 const save=(q,role='operator')=>apply(d,q,{role,name:role},now);
 for(const media of ['巨量引擎','腾讯广告']){
  save({type:'account',client:'客户A',media,owner:'zy',cap:20000,code:'1001',name:'北区'});
  const a=d.accounts.at(-1);
  Object.assign(d.customers[0],{qualification:'已通过',contract:'HT',end:'2028-01-01'});
  Object.assign(a,{cash:2000,credit:1000});
  const run=q=>save({...q,account:a.id});
  run({type:'grant',step:'invite'});
  const grant={type:'grant',step:'accept',code:a.code,invite:a.invite};run(grant);assert.throws(()=>run(grant),/使用或过期/);
  d.plans.push({id:'计划'+a.id,account:a.id,start:'2026-05-01',end:'2026-05-31',amount:5000,state:'linked',campaign:media});
  d.groups.push({id:'项目'+a.id,account:a.id,plan:'计划'+a.id,state:'启用'});
  d.ads.push({id:media,account:a.id,group:'项目'+a.id,name:'测试广告',review:'已通过',state:'投放中',bid:30,daily:400})
 }
 return {d,save}
}
test('两家媒体重复提交同一客户业务单号时只认首单，重试不重复计数',()=>{
 const {d,save}=sandbox4();
 for(const a of d.accounts){
  const run=q=>save({...q,account:a.id});
  run({type:'startVisit',id:a.media});const id=d.visits[0].id;
  run({type:'register',id});run({type:'bindVisit',id});run({type:'submitLead',id,name:'小禾',fault:true,order:'B101'});
 }
 assert.equal(d.leads.length,1);assert.equal(d.visits[0].stage,'重复拦截');
 assert.equal(d.visits[0].order,'B101');assert.equal(d.visits[0].lead,undefined);
 assert.equal(d.relay.length,1);const e=d.relay[0];assert.equal(e.account,d.accounts[0].id);assert.equal(e.status,'失败');
 const q={type:'retryLead',id:e.id,account:e.account};save(q);assert.throws(()=>save(q),/禁止重复/);
 assert.equal(d.rows.reduce((v,r)=>v+r.conversions,0),1);
 assert.equal(d.hours.reduce((v,r)=>v+r.conversions,0),1)
});
test('同步失败补偿、余额扣减、规则冷却和账户级锁账',()=>{
 const {d,save}=sandbox4(),a=d.accounts[0],account=a.id;
 const req=q=>save({...q,account});
 req({type:'sync4',kind:'报表同步',fault:true});const id=d.jobs[0].id;assert.equal(a.cash,2000);
 req({type:'retryJob',id});assert.ok(a.cash<2000);assert.throws(()=>req({type:'retryJob',id}),/无需重试/);
 req({type:'rule',name:'提醒',kind:'balance',threshold:2000,min:1,cool:60,max:2,rate:10,ceiling:500,enabled:true});
 for(let i=0;i<2;i++)req({type:'runRule',id:d.auto[0].id});
 assert.equal(d.executions[0].status,'冷却中');
 req({type:'bill',month:'2026-05'});const bill=d.bills[0];
 save({type:'checkBill',account,id:bill.id,ok:true,comment:'同意'},'reviewer');
 req({type:'closeBill',id:bill.id,memo:'确认结算'});
 const balance=a.cash;req({type:'sync4',kind:'报表同步'});assert.equal(a.cash,balance);assert.equal(d.jobs[0].ok,false);
 assert.throws(()=>req({type:'fund',kind:'退款',value:100,memo:'退款'}),/已结算/);
 save({type:'sync4',kind:'报表同步',account:d.accounts[1].id});assert.ok(d.accounts[1].cash<2000)
})


function changeSuite(i=0){
 const {d,save}=sandbox4(),a=d.accounts[i],account=a.id,g=d.groups[i],x=d.ads[i];
 Object.assign(g,{name:'华东投放',device:'不限',area:'上海'});
 Object.assign(x,{material:'图1',title:'原版',rev:1,reason:''});
 for(const id of ['图1','图2'])d.lib.push({id,account,kind:'图片',name:'推广'+id,state:'可用'});
 const run=(type,o={},role='operator')=>save({type,account,...o},role);
 const edit=extra=>run('outsideEdit',{id:g.id,ad:x.id,revision:g.mediaVersion||0,actor:'zy',name:g.name,area:g.area,device:g.device,state:g.state,start:'2026-05-01',end:'2026-05-31',bid:x.bid,daily:x.daily,title:x.title,material:x.material,...extra});
 const ticket=()=>d.mediaChanges[0],scan=(o={})=>run('scanMedia',o);
 const handle=(type,o={},role)=>run(type,{id:ticket().id,note:'已核对客户指令',...o},role);
 const ask=intent=>handle('requestChange',{intent}),judge=(approve=true)=>handle('reviewChange',{approve},'reviewer');
 return {d,a,g,x,run,scan,ticket,handle,edit,ask,judge}
}
for(const [i,media] of ['巨量引擎','腾讯广告'].entries())test(media+' · 修改、发现、独立审批及素材历史分摊',()=>{
 const {d,x,g,run,edit,scan,ticket,ask,judge,handle,a}=changeSuite(i);
 run('sync4',{kind:'报表同步'});const paid=d.rows[0].spend;
 edit({daily:480,bid:33,material:'图2',area:'北京',name:'京津新客',device:'安卓',end:'2026-05-24'});
 assert.equal(x.daily,400);assert.equal(g.area,'上海');assert.equal(d.mediaChanges.length,0);
 assert.equal(visible4(d,{name:'审',role:'reviewer'}).mediaEvents.length,0);
 assert.throws(()=>run('adAction',{ids:[x.id],op:'修改日预算',value:300}),/未核对/);
 scan();scan();assert.equal(d.mediaChanges.length,1);assert.ok(ticket().risk);
 assert.equal(ticket().fields.find(t=>t.field==='state').after,'审核中');
 assert.equal(ticket().actor,'广告主 · zy');assert.equal(ticket().source.length,1);
 assert.throws(()=>handle('acceptChange'),/审批/);ask('采纳');scan();assert.equal(ticket().status,'待审批');
 assert.throws(()=>handle('reviewChange',{approve:true}),/权限/);
 assert.throws(()=>apply(d,{type:'reviewChange',account:a.id,id:ticket().id,note:'自己签',approve:true},{name:'operator',role:'reviewer'},'2026-05-14T09:10:00Z'),/权限/);
 judge(false);assert.equal(x.daily,400);assert.equal(ticket().status,'已驳回');
 ask('采纳');judge();assert.equal(ticket().status,'已采纳');assert.equal(x.review,'审核中');
 assert.equal(x.material,'图2');assert.equal(x.daily,480);assert.equal(x.bid,33);assert.equal(g.name,'京津新客');assert.equal(g.mediaEnd,'2026-05-24');
 assert.equal(d.plans[i].amount,5000);assert.equal(d.mediaCopies.length,0);assert.equal(g.area,'北京');
 assert.equal(d.rows[0].creativeParts[0].spend,paid);assert.equal(d.rows[0].creativeParts[0].material,'图1');assert.equal(d.rows[0].spend,paid);
 assert.throws(()=>judge(),/已关闭/);assert.ok(d.audit.some(v=>v.title==='通过采纳申请'));
 run('adAction',{ids:[x.id],op:'媒体通过'});run('adAction',{ids:[x.id],op:'开启'});run('sync4',{kind:'报表同步'});
 assert.ok(d.rows[0].spend>paid);assert.equal(d.rows[0].creativeParts[0].spend,paid);assert.equal(d.hours[0].material,'图2')
});
test('预算降低可直接采纳，超时不丢失成功快照，重试和轮询按账户执行',()=>{
 const {d,x,g,run,edit,scan,ticket,a,handle}=changeSuite();
 scan();const prev=a.lastChecked;edit({daily:250,unknown:true});scan({fault:true});
 assert.equal(d.mediaChanges.length,0);assert.equal(a.lastChecked,prev);assert.equal(a.checkOK,false);
 const id=d.jobs[0].id;run('retryJob',{id});assert.equal(a.checkOK,true);assert.equal(d.jobs[0].attempts,2);
 assert.equal(ticket().actor,'媒体未提供操作人');assert.equal(ticket().risk,false);
 assert.throws(()=>handle('acceptChange',{note:''}),/处理意见/);handle('acceptChange');assert.equal(x.daily,250);
 assert.equal(ticket().status,'已采纳');assert.throws(()=>run('retryJob',{id}),/成功/);
 edit({state:'暂停'});run('mediaTimer',{minutes:1});assert.throws(()=>scan({scheduled:true}),/尚未到/);
 apply(d,{type:'scanMedia',account:a.id,scheduled:true},{role:'operator',name:'operator'},'2026-05-14T09:01:01Z');
 assert.equal(d.mediaChanges.length,2);assert.equal(g.state,'启用');run('sync4',{kind:'报表同步'});assert.equal(d.rows.length,0);
 handle('acceptChange');assert.equal(g.state,'暂停');assert.equal(x.state,'已暂停')
});
test('申请恢复与执行分离，未审批不可写回，写入失败支持重试',()=>{
 const {d,edit,scan,ask,handle,judge,ticket,x,g}=changeSuite(1);
 edit({daily:1500,material:'图2',area:'北京'});scan();ask('恢复');
 assert.throws(()=>handle('restoreChange'),/审批/);handle('recallChange');assert.equal(ticket().status,'待处理');
 ask('恢复');judge();assert.equal(ticket().status,'待恢复');assert.equal(d.mediaCopies[0].config.ads[0].daily,1500);
 handle('restoreChange',{fault:true});assert.equal(ticket().status,'恢复失败');assert.equal(x.review,'已通过');
 handle('restoreChange');assert.equal(ticket().status,'已恢复');assert.equal(g.mediaVersion,2);
 assert.equal(g.area,'上海');assert.equal(x.material,'图1');assert.equal(x.daily,400);assert.equal(x.review,'审核中');
 assert.match(d.jobs[0].detail,/回读确认/);assert.equal(d.mediaEvents[0].action,'恢复品创配置');
 assert.equal(d.mediaEvents[0].changes.find(x=>x.field==='daily').after,400);scan();assert.equal(d.mediaChanges.length,1)
});
test('审批和写回前复核版本，客户再次修改会废止旧申请，改回原值自动关闭',()=>{
 const {d,x,edit,scan,ask,judge,ticket,handle}=changeSuite();
 edit({daily:470});scan();const first=ticket();ask('采纳');edit({daily:550});judge();
 assert.equal(first.status,'已失效');assert.equal(x.daily,400);assert.equal(ticket().revision,2);
 assert.equal(ticket().fields[0].after,550);assert.equal(ticket().source.length,2);
 const second=ticket();ask('恢复');judge();edit({daily:620});handle('restoreChange');
 assert.equal(second.status,'已失效');assert.equal(ticket().revision,3);assert.equal(d.mediaCopies[0].config.ads[0].daily,620);
 edit({daily:400});scan();assert.equal(ticket().status,'已回退');assert.equal(d.mediaChanges.length,3);
 assert.equal(d.mediaCopies.length,0);assert.ok(d.mediaEvents.every(v=>v.reported))
});
test('授权、超额度、超排期、账户隔离和规则保护各自生效',()=>{
 const {d,a,x,run,edit,scan,ask,judge,ticket}=changeSuite();
 edit({daily:5100});run('grant',{step:'revoke'});scan();assert.equal(a.checkOK,false);assert.equal(d.mediaChanges.length,0);
 run('grant',{step:'invite'});run('grant',{step:'accept',code:a.code,invite:a.invite});scan();ask('采纳');
 assert.throws(()=>judge(),/已批计划总额/);assert.equal(ticket().status,'待审批');assert.ok(!ticket().authorizedBy);
 edit({end:'2026-06-01'});scan();ask('采纳');assert.throws(()=>judge(),/已批排期/);
 const scoped={role:'operator',name:'外区',scoped:true};
 d.staff.push({...scoped,clients:[],ids:[d.accounts[1].id],enabled:true});
 const v=visible4(d,scoped);assert.equal(v.mediaChanges.length+v.mediaCopies.length+v.mediaEvents.length,0);
 assert.throws(()=>apply(d,{type:'scanMedia',account:a.id},scoped,'2026-05-14T09:00:00Z'),/权限/);
 assert.throws(()=>run('scanMedia',{},'finance'),/权限/);
 d.rows.push({account:a.id,date:'2026-05-14',campaign:x.id,spend:120,conversions:0});
 d.auto.push({id:'规则',account:a.id,kind:'zero',name:'止损',enabled:true,cool:10,max:10,threshold:40});
 run('runRule',{id:'规则'});assert.equal(d.executions[0].status,'媒体配置待核对');assert.equal(x.state,'投放中')
});
test('外站先审核后同步，保留实际编辑人和审核操作，审批后手工开启',()=>{
 const {g,x,run,edit,scan,ticket,ask,judge}=changeSuite();
 edit({material:'图2'});run('outsideReview',{id:g.id,ad:x.id,revision:1,result:'已通过'});
 scan();assert.equal(ticket().source.length,2);assert.equal(ticket().actor,'广告主 · zy');ask('采纳');judge();
 assert.equal(x.state,'已通过');assert.equal(x.review,'已通过');assert.equal(x.material,'图2');
 run('adAction',{ids:[x.id],op:'开启'});assert.equal(x.state,'投放中')
});


function intakeSuite(i=0){
 const setup=changeSuite(i),{d,a,g,run}=setup;
 a.fee=5;a.rebate=3;d.plans[i].group=g.id;d.plans[i].channels=[a.media];
 const create=(o={})=>run('outsideCreate',{name:'客户外部计划',area:'上海',actor:'zy',adName:'同名广告',title:'周末招募',daily:300,bid:25,material:'图1',spend:120,...o});
 const latest=()=>d.intakes[0],item=()=>d.outsidePool[0];
 const op=(type,o={},role='operator')=>run(type,{id:latest().id,note:'核对客户申请',...o},role);
 const req=(cap=500)=>op('requestIntake',{cap}),allow=(ok=true)=>op('reviewIntake',{ok},'reviewer');
 const more=(spend,status='投放中')=>run('outsideAdvance',{id:item().id,spend,status,actor:'zy'});
 const rate=(basis='仅收媒体费')=>op('priceIntake',{basis,proof:'客户核对记录 HT-101'},'finance');
 const bill=()=>run('bill',{month:'2026-05'},'finance');
 const verify=(ok=true)=>run('checkBill',{id:d.bills[0].id,ok,comment:'已核对服务费'},'reviewer');
 const close=()=>run('closeBill',{id:d.bills[0].id,memo:'客户付款凭据'},'finance');
 return {...setup,create,latest,item,op,req,allow,more,rate,bill,verify,close}
}
for(const [i,media] of ['巨量引擎','腾讯广告'].entries())test(media+' · 新计划接管前后分账，同日数次同步不重扣，账单锁定',()=>{
 const {d,a,create,latest,item,scan,req,allow,more,rate,run,bill,verify,close}=intakeSuite(i);
 const initial=allocation(d,a,'2026-05').free;
 create({spend:90});more(30);assert.equal(d.intakes.length,0);assert.equal(a.cash,2000);
 assert.throws(()=>bill(),/未拉取/);scan({fault:true});assert.equal(d.intakes.length,0);
 run('retryJob',{id:d.jobs[0].id});scan();scan();
 assert.equal(d.intakes.length,1);const t=latest();assert.equal(t.before,120);assert.equal(a.cash,1880);
 assert.equal(d.rows.length,1);assert.equal(d.rows[0].spend,120);assert.equal(d.mediaEvents.length,2);
 assert.equal(allocation(d,a,'2026-05').free,initial-12000);
 assert.throws(bill,/未核定/);assert.throws(()=>req(150),/日预算/);req();
 assert.throws(()=>apply(d,{type:'reviewIntake',account:a.id,id:t.id,ok:true,note:'自己审核'},{role:'reviewer',name:'operator'},'2026-05-14T10:00:00Z'),/权限/);
 allow();assert.equal(t.stage,'已接管');assert.equal(t.ad,item().ad);
 assert.equal(d.groups.find(g=>g.id===t.mediaPlan).plan,t.plan);assert.equal(d.ads.filter(x=>x.id===t.ad).length,1);
 assert.equal(allocation(d,a,'2026-05').free,initial-50000);
 assert.throws(allow,/重复/);assert.throws(()=>more(5),/已接管/);
 run('sync4',{kind:'报表同步',targetAd:t.ad,increment:60});scan();
 assert.equal(d.rows.length,1);assert.equal(d.rows[0].spend,180);assert.equal(d.rows[0].preExternal,120);
 assert.equal(a.cash,1820);assert.equal(allocation(d,a,'2026-05').free,initial-50000);
 assert.throws(bill,/未核定/);rate();bill();
 const b=d.bills[0];assert.equal(b.external,120);assert.equal(b.managed,60);assert.equal(b.feeBase,60);assert.equal(b.service,5);
 assert.equal(b.total,183);assert.equal(b.fee,3);assert.equal(b.rebate,1.8);assert.equal(b.net,0);
 verify();close();assert.equal(b.state,'已结算');assert.throws(()=>rate('已另结'),/锁定/);
 assert.throws(()=>create(),/已锁账/);assert.throws(()=>run('sync4',{kind:'报表同步',targetAd:t.ad,increment:10}),/已结算/)
});
test('同名广告按独立编号发现，已有项目下接管不新建计划，不可重复导入',()=>{
 const {d,a,g,create,latest,scan,op,req,allow,rate,bill,run}=intakeSuite(1);
 create({group:g.id});scan();const t=latest();
 op('watchIntake');rate('已另结');assert.equal(t.stage,'仅同步');
 create({group:g.id,spend:50});scan();const u=latest();assert.notEqual(u.ad,t.ad);assert.equal(u.adName,t.adName);
 req();allow();rate('按代投计费');
 assert.equal(u.plan,g.plan);assert.equal(d.groups.length,2);assert.equal(d.plans.length,2);
 assert.equal(d.plans[1].amount,5000);assert.ok(d.plans[1].channels.includes(u.ad));
 assert.ok(!d.ads.some(x=>x.id===t.ad));assert.equal(d.rows.length,2);
 assert.throws(()=>run('import',{file:'重复',rows:[d.rows[0]]}),/重复导入/);
 run('adAction',{ids:[u.ad],op:'修改出价',value:40});assert.equal(d.ads[0].bid,40);
 run('adAction',{ids:[u.ad],op:'复制'});assert.ok(!d.ads[0].origin);
 bill();const b=d.bills[0];assert.equal(b.excluded,120);assert.equal(b.spend,170);assert.equal(b.principal,50);assert.equal(b.fee,2.5);assert.equal(b.total,52.5);assert.equal(a.cash,1830)
});
test('只同步的自投费用新增后必须重核，旧账单要退回重算',()=>{
 const {d,a,create,latest,scan,op,more,rate,bill,verify,close}=intakeSuite();
 create();scan();op('watchIntake');rate('已另结');bill();verify();
 const orig=d.bills[0];assert.equal(orig.total,0);const prior=orig.extSnapshot;more(40);
 assert.throws(close,/未拉取/);scan();assert.equal(orig.extSnapshot,prior);assert.ok(!latest().basis);
 assert.throws(close,/未核定/);assert.throws(()=>rate(),/退回/);
 verify(false);rate();bill();assert.equal(d.bills.length,1);assert.equal(orig.total,160);
 assert.notEqual(orig.extSnapshot,prior);verify();close();assert.equal(a.cash,1840)
});
test('审批间新增消耗使申请失效，禁止超限和越权，支持撤回及驳回',()=>{
 const {d,a,create,latest,scan,op,req,allow,more,run}=intakeSuite();
 assert.throws(()=>create({spend:301}),/日预算/);assert.throws(()=>create({spend:2500,daily:3000}),/可用余额/);assert.equal(d.outsidePool.length,0);
 create();scan();const t=latest();assert.throws(()=>req(16000),/可分配预算/);
 req();more(25);allow();assert.equal(t.stage,'待认领');assert.equal(t.before,145);assert.equal(a.cash,1855);
 assert.ok(!d.ads.some(x=>x.id===t.ad));req();op('withdrawIntake');req();allow(false);assert.equal(t.stage,'已驳回');
 assert.throws(()=>op('requestIntake',{cap:500},'finance'),/权限/);req();
 a.cap=5400;assert.throws(allow,/预算不足/);a.cap=20000;allow();
 assert.equal(t.stage,'已接管');assert.ok(t.history.some(e=>e.action==='原接管申请失效'));
 assert.throws(()=>run('outsideCreate',{},'viewer'),/权限/)
});
test('未授权只允许模拟媒体操作，授权后定时扫描，按账户隔离',()=>{
 const {d,a,create,run,scan}=intakeSuite();
 run('grant',{step:'revoke'});create();scan();assert.equal(a.checkOK,false);assert.equal(d.rows.length,0);
 run('grant',{step:'invite'});run('grant',{step:'accept',code:a.code,invite:a.invite});
 run('mediaTimer',{minutes:1});
 apply(d,{type:'scanMedia',account:a.id,scheduled:true},{role:'operator',name:'operator'},'2026-05-14T09:01:08Z');
 assert.equal(d.rows.length,1);assert.equal(d.intakes.length,1);assert.equal(a.cash,1880);
 const scoped={name:'restricted',role:'operator',scoped:true};d.staff.push({...scoped,enabled:true,clients:[],ids:[d.accounts[1].id]});
 assert.equal(visible4(d,scoped).outsidePool.length,0);assert.equal(visible4(d,scoped).intakes.length,0);
 assert.equal(visible4(d,{name:'finance',role:'finance'}).outsidePool.length,0);
 assert.throws(()=>apply(d,{type:'requestIntake',account:a.id,id:d.intakes[0].id,cap:500,note:'越权'},scoped,'2026-05-14T09:10:00Z'),/权限/)
});


function sharedFixture(i=0){
 const h=intakeSuite(i),{d,a,x,run,op}=h;
 a.cash=0;a.credit=0;a.cap=10000;x.daily=4000;
 const rules=(options={})=>run('sharedPolicy',{managed:8000,daily:3000,self:500,warn:80,floor:1000,reason:'合同约定',auto:i===0,canPause:i===0,...options});
 const top=(kind,value)=>{
  run('fund',{kind,value,memo:'资金测试'},'finance');
  run('moneyDecision',{id:d.flows[0].id,ok:true,comment:'确认'},'reviewer')
 };
 const own=n=>run('sync4',{kind:'报表同步',targetAd:x.id,increment:n});
 const assign=(mode='仅收媒体费')=>op('sharedAssign',{mode,note:'客户回签'});
 const approve=(ok=true)=>op('sharedApprove',{ok,note:'订单复核'},'reviewer');
 const receive=(value,ref,way='银行收款')=>op('sharedReceipt',{value,ref,way},'finance');
 const check=(balance=a.cash,spent=d.rows.reduce((v,r)=>v+r.spend,0))=>run('sharedCheck',{month:'2026-05',ref:'对账001',balance,spent},'finance');
 rules();top('公司垫资充值',10000);own(2000);
 return {...h,rules,top,own,assign,approve,receive,check}
}
test('公司垫资账户按广告分摊，自动止损、核实争议、部分回款和月结只记一次',()=>{
 const {d,a,x,create,scan,latest,item,op,assign,approve,receive,check,bill,verify,close,rate}=sharedFixture();
 assert.equal(a.cash,8000);assert.equal(a.credit,0);
 create({daily:2000,spend:1200});assert.equal(a.cash,8000);
 scan();scan();const t=latest();
 assert.equal(t.before,1200);assert.equal(t.status,'已暂停');assert.equal(item().status,'已暂停');
 assert.equal(x.state,'投放中');assert.equal(a.cash,6800);assert.equal(d.jobs.filter(j=>j.title==='暂停外部广告').length,1);
 assert.throws(()=>rate('已另结'),/独立复核/);
 op('sharedDispute');assert.throws(bill,/争议/);assert.throws(()=>receive(100,'缺少确认'),/先由/);
 assign();assert.throws(()=>apply(d,{type:'sharedApprove',ok:true,account:a.id,id:t.id,note:'自己确认'},{role:'reviewer',name:'operator'},'2026-05-14T10:00:00Z'),/权限/);
 approve(false);assign();approve();assert.equal(t.stage,'仅同步');
 receive(300,'收款01');assert.throws(()=>receive(300,'收款01'),/重复/);assert.throws(()=>receive(901,'收款02'),/剩余/);
 check(6900);assert.equal(d.sharedChecks[0].ok,false);assert.throws(bill,/重新核对/);
 check();receive(900,'收款02');assert.throws(bill,/重新核对/);check();bill();
 const b=d.bills[0];assert.equal(b.spend,3200);assert.equal(b.feeBase,2000);assert.equal(b.byClient,1200);assert.equal(b.byDSP,2000);
 assert.equal(b.total,3300);assert.equal(b.fee,100);assert.equal(b.received,1200);assert.equal(b.due,2100);
 assert.equal(b.net,0);assert.equal(a.cash,6800);assert.equal(a.credit,0);
 verify();close();assert.equal(b.state,'已结算');assert.throws(()=>receive(1,'收款03'),/出账/);
 assert.throws(()=>op('sharedVoid',{flow:d.flows[0].id},'finance'),/出账/)
});
test('只读媒体告警、客户继续花费，原归属失效，已核销款保留，先同步再结算',()=>{
 const {a,create,scan,latest,item,op,assign,approve,receive,check,more,bill,d}=sharedFixture(1);
 create({daily:2000,spend:1200});scan();const t=latest();
 assert.equal(t.status,'投放中');assert.equal(t.stop,'待客户暂停');
 assert.throws(()=>op('sharedStop'),/未授权/);assert.equal(item().status,'投放中');
 assign();approve();receive(500,'补回500');more(100,'已暂停');assert.throws(check,/未同步/);
 scan();assert.equal(a.cash,6700);assert.equal(t.status,'已暂停');assert.equal(t.responsibility,null);
 assert.throws(bill,/待复核/);assign();approve();check();bill();const b=d.bills[0];
 assert.equal(b.total,3400);assert.equal(b.received,500);assert.equal(b.due,2900)
});
test('代投日限、月限、余额保护线约束代投，外部写入失败时保留已发生成本',()=>{
 const {a,x,own,scan,create,latest,rules,op,run}=sharedFixture();
 assert.throws(()=>own(1001),/最多/);
 assert.throws(()=>rules({daily:4000,managed:2400}),/不能超过/);
 rules({daily:2400,managed:2400});assert.throws(()=>own(401),/最多/);
 rules({floor:7900});assert.throws(()=>own(101),/最多/);own(100);assert.equal(x.state,'已暂停');assert.equal(a.cash,7900);
 create({spend:200,daily:500});scan({pauseFault:true});assert.equal(a.cash,7700);assert.equal(latest().stop,'暂停失败');assert.equal(latest().status,'投放中');
 op('sharedStop');assert.equal(latest().status,'已暂停');assert.equal(a.cash,7700);
 assert.throws(()=>run('adAction',{op:'开启',ids:[x.id]}),/余额底线/);
})


test('客户预付款抵扣与撤销都不会改变媒体余额，撤销需要重新核对',()=>{
 const {a,d,create,scan,top,assign,approve,receive,op,check,bill}=sharedFixture(1);
 top('客户充值',500);create({spend:250});scan();assign('按代投计费');approve();
 receive(200,'抵扣-1','预付款抵扣');assert.equal(a.cash,7750);assert.equal(a.credit,300);check();
 const flow=d.flows[0].id;assert.throws(()=>op('sharedVoid',{flow}),/权限/);
 op('sharedVoid',{flow,note:'错录'},'finance');assert.equal(a.credit,500);assert.equal(a.cash,7750);
 assert.throws(()=>op('sharedVoid',{flow},'finance'),/未撤销/);
 assert.throws(bill,/重新核对/);receive(250,'抵扣-2','预付款抵扣');check();bill();
 assert.equal(a.credit,250);assert.equal(d.bills[0].fee,112.5);assert.equal(d.bills[0].due,2112.5)
});
test('共用账户不混用客户资金，零自投限额即时检查，接管时拆分同广告同日消耗',()=>{
 const {a,d,rules,create,scan,latest,req,allow,run,assign,approve,check,bill}=sharedFixture();
 assert.throws(()=>rules({self:2100}),/合计/);
 assert.throws(()=>rules({auto:true,canPause:false}),/权限/);
 assert.throws(()=>run('fund',{kind:'媒体充值',memo:'冲抵',value:100}),/有效选项/);
 assert.throws(()=>run('import',{rows:d.rows}),/共用垫资/);
 rules({self:0});create({spend:10});scan();const t=latest();assert.equal(t.status,'已暂停');
 req();allow();assert.equal(t.stage,'已接管');assign();approve();
 run('adAction',{op:'开启',ids:[t.ad]});run('sync4',{kind:'报表同步',targetAd:t.ad,increment:90});check();bill();
 const b=d.bills[0];assert.equal(b.byClient,10);assert.equal(b.byDSP,2090);assert.equal(b.fee,104.5);assert.equal(b.total,2204.5);assert.equal(a.cash,7900)
});

function mixedFixture(i=0){
 const base=sharedFixture(i),{d,a,run}=base;
 const policy=(rule='本方优先')=>run('mixPolicy',{rule,agreement:'双方签认-01'});
 policy();
 const submit=(kind,value,memo,lot)=>{run('mixFund',{kind,value,memo,lot},'finance');return d.flows[0]};
 const decide=(r,ok=true)=>run('moneyDecision',{id:r.id,ok,comment:'查验凭证'},'reviewer');
 const recharge=(value,memo='直充-01',kind='客户直接充值')=>{const r=submit(kind,value,memo);decide(r);return r};
 const refund=(value,lot)=>submit('媒体余额退款',value,'未花完的余额',lot);
 const done=(r,ref='媒体退款-01',failed=false)=>run('mixRefund',{id:r.id,ref,failed},'finance');
 return {...base,policy,submit,decide,recharge,refund,done,opening:d.mixEntries[0].lot}
}
for(const [i,media] of ['巨量引擎','腾讯广告'].entries())test(media+' · 同一笔自投先扣客户再扣公司，按批次退余款，剔除直充本金后核销与结算',()=>{
 const {d,a,run,policy,create,scan,assign,approve,receive,check,bill,verify,close,recharge,refund,decide,done,opening}=mixedFixture(i);
 assert.equal(d.mixEntries[0].value,8000);assert.equal(d.mixEntries[0].kind,'期初承接');
 const direct=recharge(5000);assert.equal(a.cash,13000);assert.equal(a.credit,0);
 create({spend:6000,daily:7000});assert.throws(policy,/扫描/);assert.throws(()=>refund(1,opening),/未同步/);
 scan();scan();assert.equal(a.cash,7000);
 assert.deepEqual(d.mixEntries[0].cuts,[{lot:direct.id,owner:'客户',value:5000},{lot:opening,owner:'公司',value:1000}]);
 assert.equal(d.mixEntries.filter(e=>e.kind==='消耗').length,1);
 assert.throws(()=>refund(.01,direct.id),/余额/);assert.throws(()=>refund(7000.01,opening),/余额/);
 assign();approve();assert.throws(()=>receive(1000.01,'多收'),/剩余/);
 receive(1000,'补款');assert.equal(a.cash,7000);check();
 const back=refund(1500,opening);assert.equal(a.cash,7000);assert.throws(bill,/待办/);
 decide(back);assert.equal(back.state,'待媒体退款');assert.throws(bill,/待办/);done(back);
 assert.equal(a.cash,5500);assert.throws(()=>done(back),/待确认/);assert.throws(bill,/重新核对/);
 check();bill();const b=d.bills[0];
 assert.equal(b.clientTopup,5000);assert.equal(b.opening,0);assert.equal(b.companyTopup,10000);assert.equal(b.companyReturn,1500);
 assert.equal(b.agencyForSelf,1000);assert.equal(b.clientSource,5000);assert.equal(b.endCash,5500);assert.equal(b.companyLeft,5500);
 assert.equal(b.clientLeft,0);assert.equal(b.spend,8000);assert.equal(b.principal,3000);assert.equal(b.feeBase,2000);
 assert.equal(b.total,3100);assert.equal(b.due,2100);assert.equal(b.net,0);verify();close();
 assert.throws(()=>recharge(150,'新单'),/已出账/);assert.throws(()=>run('mixPolicy',{rule:'先充先用',agreement:'另一条款'}),/已出账/)
});
test('代投使用客户两笔直充，服务费按代投全额，客户剩余只退回原批次',()=>{
 const {d,a,recharge,refund,decide,done,opening,rules,own,check,bill}=mixedFixture();
 rules({floor:0});
 const one=recharge(100.01),two=recharge(999.99,'客户-02');
 const returnCompany=refund(8000,opening);decide(returnCompany);done(returnCompany);own(650.05);
 assert.deepEqual(d.mixEntries[0].cuts,[{lot:one.id,owner:'客户',value:100.01},{lot:two.id,owner:'客户',value:550.04}]);
 const back=refund(299.94,two.id);decide(back);assert.throws(()=>done(back),/已登记/);done(back,'媒体退款-02');
 assert.equal(a.cash,150.01);check();bill();const b=d.bills[0];assert.equal(b.feeBase,2650.05);assert.equal(b.principal,2000);
 assert.equal(b.due,2132.5);assert.equal(b.clientReturn,299.94);assert.equal(b.clientLeft,150.01);assert.equal(b.clientForDSP,650.05)
});
test('拒绝重复凭证、跨账户读写、自审和重复退款，撤回、驳回、失败均释放预留',()=>{
 const {d,a,run,submit,recharge,refund,decide,done}=mixedFixture(1);
 const first=submit('客户直接充值',500.15,'外部001');
 assert.throws(()=>recharge(500.15,'外部001'),/重复/);assert.throws(()=>apply(d,{type:'moneyDecision',account:a.id,id:first.id,ok:true,comment:'自己批'},{role:'reviewer',name:first.by},'2026-05-14T09:00:00Z'),/权限/);
 decide(first);assert.throws(()=>recharge(500.15,'外部001'),/重复/);assert.equal(a.cash,8500.15);
 assert.equal(visible4(d,{role:'operator',name:'other',scoped:true}).mixEntries.length,0);
 assert.throws(()=>run('mixFund',{kind:'媒体余额退款',lot:d.accounts[0].id,memo:'错误批次',value:10}),/余额/);
 const x=refund(400,first.id);assert.throws(()=>refund(100.16,first.id),/余额/);
 assert.throws(()=>run('mixCancel',{id:x.id,note:'越权'}),/权限/);run('mixCancel',{id:x.id,note:'改金额'},'finance');assert.equal(x.state,'已撤回');
 const y=refund(500.15,first.id);decide(y,false);assert.equal(y.state,'已驳回');
 const z=refund(500.15,first.id);decide(z);done(z,'媒体未通过',true);assert.equal(z.state,'退款失败');assert.equal(a.cash,8500.15);
 const final=refund(500.15,first.id);decide(final);done(final);assert.equal(a.cash,8000)
});
test('更改分账规则不修改旧分摊，按媒体实际发生顺序补记，未确认的归属不能开单',()=>{
 const {d,recharge,opening,create,scan,policy,bill}=mixedFixture(1);
 const direct=recharge(200);create({spend:80});scan();const prev=d.mixEntries[0];
 assert.equal(prev.cuts[0].lot,direct.id);policy('先充先用');create({spend:150});create({spend:90});scan();
 assert.deepEqual(d.mixEntries.filter(e=>e.kind==='消耗').map(e=>e.value),[90,150,80]);
 assert.equal(d.mixEntries[0].cuts[0].lot,opening);assert.equal(prev.rule,'本方优先');assert.equal(prev.cuts[0].lot,direct.id);
 assert.throws(bill,/复核/)
});
test('模拟余额被媒体消耗时先使用未预留资金，退款不足时作废，保留真实消耗',()=>{
 const {a,d,create,scan,opening,refund,decide,done}=mixedFixture();
 const back=refund(7800,opening);decide(back);create({spend:300});scan();
 assert.equal(a.cash,7700);assert.equal(back.state,'退款失效');assert.throws(()=>done(back),/待确认/);
 assert.equal(d.mixEntries[0].cuts[0].value,300)
});
test('共用广告接管前客户出资，接管后公司出资，同日两阶段费用分开',()=>{
 const {a,d,recharge,create,scan,latest,req,allow,run,assign,approve,check,bill,receive}=mixedFixture();
 recharge(500);create({spend:20});scan();const t=latest();req();allow();assign();approve();
 assert.throws(()=>receive(.01,'已直充'),/剩余/);
 assert.equal(d.ads.find(x=>x.id===t.ad).state,'投放中');run('sync4',{kind:'报表同步',targetAd:t.ad,increment:80});check();bill();
 const b=d.bills[0];assert.equal(b.clientSource,20);assert.equal(b.byClient,20);assert.equal(b.byDSP,2080);
 assert.equal(b.principal,2080);assert.equal(b.fee,104);assert.equal(b.due,2184);assert.equal(a.cash,8400);
 assert.deepEqual(d.mixEntries.filter(e=>e.ad===t.ad).map(e=>e.source),['代投','自投'])
});


test('跨月资金分别结转，次月按上月原单退款，新账期没有消耗也能对账',()=>{
 const {a,d,recharge,check,bill,verify,close}=mixedFixture();
 const r=recharge(818.26);check();bill();verify();close();
 const last=structuredClone(d.bills[0]);a.until='2026-08-01';
 const june=(type,o,role='finance')=>apply(d,{type,account:a.id,...o},{role,name:role},'2026-06-12T04:30:00Z');
 june('mixFund',{kind:'媒体余额退款',lot:r.id,value:18.26,memo:'退客户'});const id=d.flows[0].id;
 june('moneyDecision',{id,ok:true,comment:'核对原充值凭据'},'reviewer');
 june('mixRefund',{id,ref:'次月-余额退回',failed:false});assert.equal(a.cash,8800);
 june('sharedCheck',{month:'2026-06',ref:'对账02',spent:0,balance:8800});june('bill',{month:'2026-06'});
 const b=d.bills[0];assert.equal(b.opening,8818.26);assert.equal(b.companyLeft,8000);assert.equal(b.clientLeft,800);assert.equal(b.due,0);
 assert.equal(b.clientReturn,18.26);assert.equal(b.clientTopup,0);assert.deepEqual(d.bills[1],last)
});
test('已核对后若出资批次和消耗不一致，拦截核对与月结',()=>{
 const {d,recharge,own,check,bill}=mixedFixture();
 recharge(1000);own(500);check();
 d.mixEntries[0].cuts[0].value=499;
 assert.throws(check,/明细存在差异/);assert.throws(bill,/批次余额/)
});

function guardFixture(i=0){
 const h=mixedFixture(i),{run,create,recharge,scan,latest}=h;
 const policy=(extra={})=>run('guardPolicy',{warn:300,cut:0,frequency:1,scope:'授权单条暂停',note:'禁止占款，已取得自投暂停授权',...extra});
 const confirm=(t=latest())=>run('guardConfirm',{id:t.id,note:'客户确认自投编号并授权'});
 const spend=(value,mode='正常扫描',t=latest())=>run('guardSpend',{id:t.source,value,mode});
 const resume=(t=latest())=>run('guardResume',{id:t.id,note:'已核实充值'});
 const lot=recharge(300);policy();create({spend:50,daily:1000});scan();confirm();const first=latest();
 create({spend:50,daily:1000});scan();confirm();
 return {...h,policy,confirm,spend,resume,first,lot}
}
for(const [i,media] of ['巨量引擎','腾讯广告'].entries())test(media+' · 客户余额用尽按编号停两条自投，代投续跑，充值后逐条恢复',()=>{
 const {a,d,x,own,first,latest,spend,resume,scan,recharge,more}=guardFixture(i);
 spend(200);assert.equal(a.cash,8000);
 for(const t of [first,latest()]){assert.equal(t.status,'已暂停');assert.equal(t.guardHalt,true)}
 assert.equal(x.state,'投放中');own(200);assert.equal(a.cash,7800);scan();
 assert.equal(d.jobs.filter(j=>j.title==='暂停外部广告').length,2);
 assert.throws(()=>resume(),/余额已用完/);
 more(0,'投放中');scan();assert.equal(latest().status,'已暂停');
 recharge(150,'补充');assert.equal(latest().status,'已暂停');resume();
 assert.equal(latest().status,'投放中');assert.equal(first.status,'已暂停');
 assert.equal(a.cash,7950);assert.equal(x.state,'投放中')
});
test('预警停投线、只读授权、写入失败、未授权扫描和重试均以回读为准',()=>{
 const {a,d,latest,policy,scan,spend,first,run}=guardFixture();
 assert.throws(()=>policy({warn:100,cut:101}),/停投线/);
 policy({scope:'仅可查询',cut:100});spend(100,'模拟扫描超时');assert.equal(a.checkOK,false);assert.equal(a.cash,8200);
 scan();assert.equal(first.stop,'待客户暂停');assert.equal(first.status,'投放中');assert.equal(a.cash,8100);
 assert.throws(()=>run('sharedStop',{id:first.id}),/未授权/);policy({cut:100});assert.equal(first.status,'已暂停');
 policy({cut:0});run('guardResume',{id:latest().id,note:'恢复一条'});
 spend(100,'模拟暂停失败');assert.equal(latest().stop,'暂停失败');assert.equal(latest().status,'投放中');
 a.auth='失效';scan();assert.equal(a.checkOK,false);assert.equal(latest().status,'投放中');
 a.auth='已授权';scan();assert.equal(latest().status,'已暂停');
 assert.equal(d.mixEntries.filter(e=>e.kind==='消耗').length,4);
 assert.throws(()=>run('guardResume',{id:first.id,note:'越权'},'finance'),/权限/);
 assert.throws(()=>run('mixPolicy',{rule:'先充先用',agreement:'换规则'}),/保护/)
});
test('共户延迟已扣款按实际数补记，直充不抵占款，收回后再按原充退批次月结',()=>{
 const {a,d,scan,spend,first,latest,run,check,bill,assign,approve,receive,recharge,resume}=guardFixture(1);
 spend(280,'仅在媒体扣款');assert.equal(a.cash,8200);
 const at='2026-05-14T09:01:01Z';
 apply(d,{type:'scanMedia',scheduled:true,account:a.id},{role:'operator',name:'operator'},at);
 assert.equal(a.cash,7920);assert.equal(d.mixEntries[0].exception,80);assert.equal(first.status,'已暂停');
 scan();assert.equal(a.cash,7920);
 recharge(200,'新入账');assert.throws(()=>resume(),/占款/);
 assign();approve();assert.throws(()=>receive(80.01,'多收'),/剩余/);
 receive(80,'超扣补回');assert.equal(a.cash,8120);resume();assert.equal(latest().status,'投放中');
 run('sharedAssign',{id:first.id,mode:'仅收媒体费',note:'第一条归属'});run('sharedApprove',{id:first.id,ok:true,note:'确认'},'reviewer');
 check();bill();assert.equal(d.bills[0].due,2100);assert.equal(d.bills[0].received,80);
 assert.equal(d.bills[0].clientLeft,200);assert.equal(d.bills[0].companyLeft,7920)
});
test('同项目新增广告先确认，暂停时保留代投和已接管广告',()=>{
 const {a,x,d,g,create,latest,scan,run,confirm,spend,first,req,allow}=guardFixture();
 create({spend:0,group:g.id});scan();const t=latest();
 spend(200,'正常扫描',first);assert.equal(t.status,'投放中');assert.equal(x.state,'投放中');
 assert.throws(()=>run('sharedStop',{id:t.id}),/核实/);
 confirm(t);assert.equal(t.status,'已暂停');
 req(500);allow();assert.equal(t.stage,'已接管');
 run('adAction',{op:'开启',ids:[t.ad]});scan();assert.equal(d.ads.find(y=>y.id===t.ad).state,'投放中');
 assert.throws(()=>run('guardResume',{id:t.id,note:'再次操作'}),/接管/);assert.equal(a.cash,8000)
});
test('代投禁止使用客户直充，客户申请退款预留可用余额时触发保护',()=>{
 const {opening,refund,decide,done,lot,own,a,latest,run,rules}=guardFixture();
 rules({floor:0});
 const give=refund(8000,opening);decide(give);done(give);
 assert.equal(a.cash,200);assert.throws(()=>own(10),/代投预算/);
 assert.equal(latest().status,'投放中');const hold=refund(200,lot.id);assert.equal(latest().status,'已暂停');assert.equal(a.cash,200);
 run('mixCancel',{id:hold.id,note:'撤销退款'},'finance');assert.equal(latest().status,'已暂停')
});


test('两套独立账户需权限和资金核验，自投实扣止于独立余额，不写公司账户',()=>{
 const h=intakeSuite(),{d,a,run,create,scan,latest}=h;
 const company=d.accounts[1];company.media=a.media;company.code='1002';
 d.ads=d.ads.filter(x=>x.account!==a.id);
 const setup=(target,kind,value)=>{
  target.cash=0;target.credit=0;
  const send=(type,o,role='operator')=>run(type,{account:target.id,...o},role);
  send('sharedPolicy',{managed:8000,self:1000,daily:3000,floor:0,warn:80,reason:'独立运营',auto:true,canPause:true});
  send('mixPolicy',{rule:'本方优先',agreement:'独立资金'});
  send('mixFund',{kind,value,memo:'到账-'+target.id});
  send('moneyDecision',{id:d.flows[0].id,ok:true,comment:'核对'},'reviewer')
 };
 setup(a,'客户直接充值',200);setup(company,'公司垫资充值',7000);
 const pair={peer:company.id,cut:0,warn:300,frequency:1,scope:'授权单条暂停',note:'单条启停确认',separate:true,acl:true};
 assert.throws(()=>run('guardPair',{...pair,acl:false}),/核实/);
 assert.throws(()=>run('guardPair',{...pair,peer:a.id}),/编号不同/);
 run('guardPair',pair);assert.equal(company.guard.peer,a.id);
 assert.throws(()=>run('mixFund',{kind:'公司垫资充值',value:500,memo:'误转'}),/专户/);
 assert.throws(()=>create({account:company.id}),/权限拦截/);
 create({spend:0});scan();const t=latest();
 run('guardConfirm',{id:t.id,note:'客户自投'});
 run('guardSpend',{id:t.source,value:280,mode:'仅在媒体扣款'});
 assert.equal(t.status,'投放中');assert.equal(d.outsidePool[0].status,'已暂停');assert.equal(a.cash,200);
 scan();assert.equal(t.before,200);assert.equal(a.cash,0);assert.equal(company.cash,7000);
 assert.equal(t.stop,'专户余额停投');assert.equal(d.mixEntries[0].exception,undefined);
 assert.throws(()=>create({spend:1}),/余额已用尽/);
 assert.throws(()=>run('requestIntake',{id:t.id}),/专户禁止/)
});

function splitFixture(i=0){
 const h=mixedFixture(i),{d,a,x,g,run,recharge}=h;
 recharge(2000);
 Object.assign(g,{page:'报名主页',identity:'品牌号',event:'预约成功',objective:'线索收集',age:'18 岁以上',audience:'不限'});
 Object.assign(d.plans[i],{title:'户外拉新',goal:'到店'});x.cta='立即预约';
 const begin=(opts={})=>run('spStart',{consent:true,basis:'签认01',name:'独立代投账户',code:'99880001',...opts});
 const step=(type,o={},role)=>run(type,{id:d.splits[0].id,...o},role);
 const prepare=()=>{
  begin();const t=d.splits[0],b=d.accounts.at(-1);
  step('spAuth',{code:b.code,invite:b.invite,separate:true,rights:true});
  step('spAssets',{rights:true,trace:true,method:i?'原文件重传':'授权绑定'});
  step('spBuild');step('spReview');step('spFreeze',{confirm:true});
  return {b,t}
 };
 const approval=(extra={},role='reviewer')=>step('spApprove',{confirm:true,route:i?'退回重充':'账户划转',memo:'核实现金',balance:a.cash,value:d.splits[0].amount,...extra},role);
 const pay=(code,ref,extra={},role='finance')=>step('spPay',{code,ref,value:d.splits[0].amount,confirm:true,...extra},role);
 return {...h,prepare,begin,step,approval,pay}
}
for(const [i,media] of ['巨量引擎','腾讯广告'].entries())test(media+' · 代投拆分，资金核平、预算与历史数据不重复，两户分别出账',()=>{
 const {a,x,d,prepare,step,run,approval,pay}=splitFixture(i);
 const {t,b}=prepare();
 assert.equal(t.stage,'待复核');assert.equal(x.state,'已暂停');assert.equal(b.cash,0);
 assert.equal(t.assets.length,4);assert.ok(t.assets.every(k=>k.id!==k.old&&d.lib.some(l=>l.account===b.id&&l.id===k.id)));
 assert.throws(()=>approval({value:8000.01}),/可迁金额/);
 assert.throws(()=>approval({},'operator'),/权限/);
 if(i)assert.throws(()=>approval({route:'账户划转'}),/选项/);
 approval();
 assert.throws(()=>pay(b.code,'凭证',{},'operator'),/权限/);
 assert.throws(()=>pay('错误账户','误入'),/收付/);
 if(i){
  pay(a.code,'原路退款');
  assert.deepEqual([a.cash,b.cash,t.stage],[2000,0,'待重充']);
  assert.throws(()=>step('spLive',{confirm:true}),/进度/);
  assert.throws(()=>pay(b.code,'原路退款'),/已使用/);
  pay(b.code,'重新入账')
 }else pay(b.code,'同媒体划转');
 assert.throws(()=>pay(b.code,'重复到账'),/进度/);
 assert.throws(()=>step('spAbort',{reason:'已付款'}),/已有实付/);
 assert.deepEqual([a.cash,b.cash,t.payments.length],[2000,8000,2]);
 step('spLive',{confirm:true});
 assert.deepEqual([a.cap,b.cap,a.guard.side,b.guard.side,t.budget],[4000,6000,'客户','公司',3000]);
 assert.throws(()=>run('adAction',{op:'开启',ids:[x.id]}),/归档/);
 const ad=d.ads.find(y=>y.account===b.id);
 assert.equal(ad.fromAd,x.id);assert.equal(ad.state,'投放中');assert.equal(ad.carry.limit,2000);
 const spend=increment=>run('sync4',{account:b.id,kind:'报表同步',targetAd:ad.id,increment});
 assert.throws(()=>spend(1000.01));spend(300);
 assert.equal(d.rows.find(r=>r.account===a.id).spend,2000);assert.equal(b.cash,7700);
 step('spFinish',{confirm:true,memo:'回读无误'});assert.equal(t.stage,'已验收');
 for(const [r,spent] of [[a,2000],[b,300]]){
  run('sharedCheck',{account:r.id,ref:'核对'+r.code,month:t.month,balance:r.cash,spent},'finance');
  assert.ok(d.sharedChecks[0].ok);
  run('bill',{account:r.id,month:t.month},'finance');const bill=d.bills[0];
  assert.equal(bill.endCash,r.cash);assert.equal(bill.principal,spent);assert.equal(bill.fee,spent*.05);
  assert.equal(bill.moved||0,i?0:r===a?-8000:8000);
  run('checkBill',{account:r.id,id:bill.id,ok:true,comment:'金额无误'},'reviewer');
  run('closeBill',{account:r.id,id:bill.id,memo:'完成结算'},'finance');
 }
});
test('拆户审批只对新旧两户都有权限的人员可见，失败回执不扣款，尾量触发重审',()=>{
 const {a,d,x,step,prepare,approval,pay}=splitFixture();
 const {t,b}=prepare();
 d.staff.push({name:'局部查看',enabled:true,clients:[],ids:[a.id]});
 const restricted={name:'局部查看',role:'reviewer'};
 assert.equal(visible4(d,restricted).splits.length,0);
 assert.throws(()=>apply(d,{type:'spApprove',account:a.id,id:t.id},restricted,'2026-05-14T11:00:00Z'),/权限/);
 assert.throws(()=>apply(d,{type:'spApprove',account:a.id,id:t.id},{name:t.by,role:'reviewer'},'2026-05-14T11:00:00Z'),/权限/);
 approval();
 step('spTail',{ad:x.id,value:50,ref:'扣款记录01'});
 assert.deepEqual([t.stage,a.cash,t.amount],['待复核',9950,7950]);
 assert.throws(()=>step('spTail',{ad:x.id,value:50,ref:'扣款记录01'}),/已登记/);
 approval();pay(b.code,'不支持划转',{fail:true,fallback:true});assert.equal(t.stage,'待复核');
 assert.throws(()=>approval(),/选项/);
 approval({route:'退回重充'});pay(a.code,'退款失败',{fail:true});
 assert.deepEqual([a.cash,b.cash,t.payments.length],[9950,0,0]);
 step('spAbort',{reason:'暂缓',resume:true});
 assert.equal(t.stage,'已撤销');assert.equal(x.state,'投放中');assert.ok(!a.sepLock&&!b.sepLock)
});
test('原户未完成扫描、新旧户相同或授权未核实均不能进入拆户下一步',()=>{
 const {a,d,x,edit,begin,step}=splitFixture();
 assert.throws(()=>begin({code:a.code}),/空账户/);assert.throws(()=>begin({consent:false}),/授权/);
 begin();const b=d.accounts.at(-1);
 assert.throws(()=>step('spAuth',{code:b.code,invite:b.invite,separate:false,rights:true}),/独立扣费/);
 assert.equal(x.state,'投放中');assert.equal(b.cash,0);
 step('spAbort',{reason:'客户未授权'});edit({title:'客户临时调整'});
 assert.throws(()=>begin({code:'99880002'}),/媒体变更/)
});

function monthEndSuite(i=0){
 const h=splitFixture(i),{a,d,x,begin,step}=h;
 begin();const b=d.accounts.at(-1),t=d.splits[0];
 step('spAuth',{code:b.code,invite:b.invite,separate:true,rights:true});
 step('spAssets',{method:'原文件重传',rights:true,trace:true});step('spBuild');step('spReview');
 const ad=t.entries[0].ads[0].id;
 const send=(type,params={},role='operator',when=type==='roNext'||t.bridge?.forward?'2026-06-01T02:00:00Z':'2026-05-31T12:00:00Z')=>apply(d,{type,account:a.id,id:t.id,confirm:true,...params},{name:role,role},when);
 send('startVisit',{id:x.id});const v=d.visits[0];send('register',{id:v.id});send('bindVisit',{id:v.id});
 const request=()=>send('roRequest',{value:5000,reserve:200,limit:4000,basis:'合同附页',isolation:true});
 const approve=()=>send('roReview',{memo:'查验签认和账户受限证明'},'reviewer');
 const credit=(o={})=>send('roCredit',{value:5000,code:b.code,ref:'ADV',...o},'finance');
 const refund=(value,ref)=>send('roRefund',{value,code:a.code,ref},'finance');
 const start=()=>{
  request();approve();credit();send('roSwitch');send('roSpend',{value:300,ad});
  send('roNext',{value:2000,ad})
 };
 const charge=(value=50)=>send('roTail',{value,ref:'DELAY',ad:x.id});
 const close=(month,due,early=false)=>{
  const old=month===t.month;
  const n=old?2000+(t.bridge.delta?.value||0):0;
  const q={month,spent0:n,balance0:old?12000-n:a.cash,spent1:old?300:5000-300-b.cash,balance1:old?4700:b.cash,ref:'核单-'+month,early,lock:early};
  send('roCheck',{...q,balance0:q.balance0+.01},'finance');assert.equal(d.bills.filter(y=>y.month===month).length,0);
  send('roCheck',q,'finance');const list=d.bills.filter(y=>y.month===month);
  assert.equal(list.length,2);assert.equal(list.reduce((s,y)=>s+y.due,0),due);
  send('roVerify',{month,memo:'核对无误'},'reviewer');
  const o={month,value:due,ref:'收款-'+month};
  assert.throws(()=>send('roSettle',{...o,value:due+.01},'finance'),/合计/);send('roSettle',o,'finance')
 };
 return {...h,t,b,v,ad,send,request,approve,credit,refund,start,charge,close}
}
for(const [i,media] of ['巨量引擎','腾讯广告'].entries())test(media+' · 跨月垫资、切换、原广告尾量及回传、分批退款、双月收款仅计一次',()=>{
 const {d,x,a,b,t,start,charge,close,send,refund,v}=monthEndSuite(i);
 start();const h=t.bridge;
 assert.equal(t.budget,2800);assert.equal(x.state,'已暂停');
 assert.deepEqual([a.cash,b.cash,h.pending],[10000,2700,8000]);
 assert.deepEqual(d.plans.filter(p=>p.account===b.id).map(p=>[p.start,p.amount]),[['2026-06-01',4000],['2026-05-31',2800]]);
 if(i)close('2026-05',2415,true);
 const locked=JSON.stringify(d.bills);charge();
 assert.equal(JSON.stringify(d.bills),locked);assert.equal(h.delta.locked,!!i);
 assert.equal(h.pending,7950);assert.throws(()=>charge(),/进度/);
 assert.equal(d.rows.find(r=>r.account===a.id&&r.date==='2026-05-31').spend,50);
 send('roVisit',{order:'late-order',fault:true});send('roVisit');
 const evt=d.relay.find(y=>y.id===h.relay);
 assert.equal(evt.account,a.id);assert.equal(evt.ad,x.id);assert.equal(evt.click,v.click);assert.equal(evt.status,'已送达');
 assert.equal(d.rows.find(r=>r.account===a.id&&r.date==='2026-06-01').conversions,1);
 assert.throws(()=>send('roVisit',{order:'repeat'}),/进度/);
 assert.throws(()=>refund(7950.01,'超退'),/金额/);
 refund(5000,'RF1');assert.throws(()=>refund(1000,'RF1'),/已使用/);
 refund(2950,'RF2');
 assert.deepEqual([a.cash,b.cash,h.pending],[2000,2700,0]);
 if(!i)close('2026-05',2467.5);
 close('2026-06',i?2152.5:2100);
 const adj=d.bills.find(r=>r.month==='2026-06'&&r.account===a.id);
 assert.equal(adj.adjust||0,i?50:0);assert.equal(adj.adjustFee||0,i?2.5:0);
 assert.equal(adj.opening,9950);assert.equal(adj.endCash,2000);
 assert.equal(t.stage,'已验收');assert.equal(h.receipts.reduce((v,r)=>v+r.value,0),4567.5);
 assert.equal(d.bills.filter(y=>y.state==='已结算').length,4);
 assert.ok(!a.rollBusy&&!b.rollBusy)
});
test('未到账和新户未开启时保留旧投放，拒绝重复垫资、越权及未核实的切换',()=>{
 const {d,x,t,a,b,request,approve,credit,send}=monthEndSuite();
 request();
 assert.throws(()=>send('roReview',{memo:'本人审批'}),/权限/);
 assert.throws(()=>send('spFreeze'),/跨月拆户/);
 assert.throws(()=>send('roCredit',{value:5000,code:b.code,ref:'ADV'},'finance'),/进度/);
 approve();credit({fail:true});assert.equal(b.cash,0);
 assert.throws(()=>credit({code:a.code}),/到账/);credit();
 assert.throws(()=>credit(),/进度/);assert.throws(()=>send('roCancel',{reason:'已到账'}),/垫资到账/);
 send('roSwitch',{fail:true});send('roSwitch',{stopFail:true});
 assert.equal(x.state,'投放中');assert.ok(!d.ads.some(y=>y.account===b.id&&y.state==='投放中'));
 assert.deepEqual([a.cash,b.cash,t.payments.length],[10000,5000,1]);
 send('roSwitch');assert.equal(d.ads.filter(y=>y.account===b.id&&y.state==='投放中').length,1);
 assert.throws(()=>send('roNext',{value:2000}));send('roSpend',{value:300,ad:t.entries[0].ads[0].id});
 assert.throws(()=>send('roNext',{value:100,ad:t.entries[0].ads[0].id},'operator','2026-05-31T14:00:00Z'),/次月/)
});
test('退款在途期间可核销上月账款并续投，次月新增消耗幂等',()=>{
 const {a,b,t,ad,start,send,charge,refund,close}=monthEndSuite();start();charge();send('roVisit',{order:'LT-88'});
 const add=()=>send('roAdd',{ad,value:100,ref:'CD1'});add();
 assert.throws(add,/重复/);assert.equal(b.cash,2600);assert.equal(t.bridge.pending,7950);
 close(t.month,2467.5,true);assert.equal(t.stage,'待收退款');
 refund(7950,'RF');close(t.bridge.next,2205);
 assert.deepEqual([a.cash,b.cash],[2000,2600])
})
