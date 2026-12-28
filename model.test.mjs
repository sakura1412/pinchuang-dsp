import test from 'node:test';
import assert from 'node:assert/strict';
import { fresh, apply } from './model.mjs';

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

