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
