import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, randomUUID } from 'node:crypto';
import { referenceOf, approvePlan, validateApproval, validatePlan } from './superadminBootstrapProtocol.js';

function fixture() {
  const keys=generateKeyPairSync('ed25519');
  const raw={identity:{uuid:'11111111-1111-1111-1111-111111111111',version:'8.0.30',database_name:'synthetic'},environmentDigest:'a'.repeat(64),bootstrapAuthority:{id:'synthetic-owner',publicKey:keys.publicKey.export({type:'spki',format:'pem'})}};
  const reference=referenceOf(raw),now=Date.now(),operator={reference:'synthetic-operator',osUser:'test',host:'test'};
  const plan={version:1,kind:'initial_superadmin_bootstrap',operationId:randomUUID(),createdAt:new Date(now).toISOString(),expiresAt:new Date(now+600000).toISOString(),identity:raw.identity,environmentDigest:raw.environmentDigest,authority:{id:reference.authority.id,tag:reference.authority.tag},operator,userId:701,snapshot:{target:{id:701}},warnings:[{code:'EXISTING_ROLES'}]};
  const approval=approvePlan(plan,reference,{privateKey:keys.privateKey.export({type:'pkcs8',format:'pem'}),approvedBy:'synthetic-owner',reviewedWarnings:['EXISTING_ROLES'],userId:701,confirmPlan:plan.operationId,now});
  const options={now,userId:701,confirmPlan:plan.operationId,operator};
  return {keys,raw,reference,plan,approval,options};
}
test('aprobación firmada corresponde al plan, instancia, operador y cuenta explícita',()=>{
  const f=fixture();assert.equal(validateApproval(f.plan,f.approval,f.reference,f.options).planId,f.plan.operationId);
});
test('sin autoridad, firma o clave del responsable no se autoriza una ejecución',()=>{
  const f=fixture();assert.throws(()=>referenceOf({...f.raw,bootstrapAuthority:undefined}),{code:'AUTHORITY_NOT_CONFIGURED'});
  assert.throws(()=>validateApproval(f.plan,{...f.approval,signature:'bad'},f.reference,f.options),{code:'BOOTSTRAP_APPROVAL_REQUIRED'});
  const other=generateKeyPairSync('ed25519');
  assert.throws(()=>approvePlan(f.plan,f.reference,{privateKey:other.privateKey.export({type:'pkcs8',format:'pem'}),approvedBy:'other',reviewedWarnings:['EXISTING_ROLES'],userId:701,confirmPlan:f.plan.operationId}),{code:'INVALID_AUTHORITY'});
});
test('plan alterado, objetivo diferente y destino incorrecto se rechazan',()=>{
  const f=fixture();
  assert.throws(()=>validateApproval({...f.plan,snapshot:{target:{id:701},extra:true}},f.approval,f.reference,f.options),{code:'BOOTSTRAP_APPROVAL_REQUIRED'});
  assert.throws(()=>validateApproval(f.plan,f.approval,f.reference,{...f.options,userId:702}),{code:'PLAN_TARGET_MISMATCH'});
  assert.throws(()=>validatePlan(f.plan,{...f.reference,identity:{...f.reference.identity,database_name:'other'}},f.options),{code:'PLAN_TARGET_MISMATCH'});
});
test('expiración, fechas futuras y confirmación incorrecta fallan cerradas',()=>{
  const f=fixture();
  assert.throws(()=>validateApproval(f.plan,f.approval,f.reference,{...f.options,now:Date.parse(f.plan.expiresAt)+1}),{code:'PLAN_EXPIRED'});
  assert.throws(()=>validatePlan({...f.plan,createdAt:new Date(f.options.now+10000).toISOString()},f.reference,f.options),{code:'INVALID_PLAN_TIME'});
  assert.throws(()=>validateApproval(f.plan,f.approval,f.reference,{...f.options,confirmPlan:randomUUID()}),{code:'PLAN_TARGET_MISMATCH'});
});
test('advertencias se reconocen explícitamente y el operador no se cambia después de aprobar',()=>{
  const f=fixture();
  assert.throws(()=>approvePlan(f.plan,f.reference,{privateKey:f.keys.privateKey.export({type:'pkcs8',format:'pem'}),approvedBy:'owner',reviewedWarnings:[],userId:701,confirmPlan:f.plan.operationId}),{code:'WARNINGS_NOT_REVIEWED'});
  assert.throws(()=>validateApproval(f.plan,f.approval,f.reference,{...f.options,operator:{...f.options.operator,osUser:'other'}}),{code:'OPERATOR_MISMATCH'});
});
test('diagnóstico de destino permite referencia antigua sin configurar firma, sin habilitar ejecución',()=>{
  const f=fixture();const raw={identity:f.raw.identity,environmentDigest:f.raw.environmentDigest};
  assert.equal(referenceOf(raw,false).authority,undefined);
  assert.throws(()=>referenceOf(raw),{code:'AUTHORITY_NOT_CONFIGURED'});
});
