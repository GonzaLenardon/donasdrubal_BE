import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { createHash } from 'node:crypto';
import { parseArgs } from 'node:util';
import { pathToFileURL } from 'node:url';
import dotenv from 'dotenv';
import { fail, validId, AdministrativeError } from '../authorization/administrativePolicy.js';
import { referenceOf, approvePlan, validateApproval, label } from '../authorization/superadminBootstrapProtocol.js';
import { backendRoot, readPrivate, writePrivate } from '../authorization/bootstrapArtifacts.js';
import { SuperadminBootstrapService } from '../services/SuperadminBootstrapService.js';

export const help = `Bootstrap inicial de SUPERADMIN. No existe endpoint HTTP.
status  --reference REF [--config ENV]
plan    --reference REF [--config ENV] --user-id ID --operator REF --out PLAN [--ttl-seconds 600]
approve --reference REF --plan PLAN --private-key KEY --approved-by REF --user-id ID --confirm-plan UUID --acknowledge-warnings CODIGOS --out APPROVAL
execute --reference REF [--config ENV] --plan PLAN --approval APPROVAL --user-id ID --operator REF --confirm-plan UUID
Los archivos REF/PLAN/APPROVAL/KEY deben estar custodiados fuera del workspace.
approve no se conecta a la base. execute queda reservado a la autorización específica de 2.4.B.`;

const options={reference:{type:'string'},config:{type:'string'},'user-id':{type:'string'},operator:{type:'string'},out:{type:'string'},'ttl-seconds':{type:'string'},plan:{type:'string'},approval:{type:'string'},'private-key':{type:'string'},'approved-by':{type:'string'},'confirm-plan':{type:'string'},'acknowledge-warnings':{type:'string'}};
const allowed={
  status:['reference','config'],
  plan:['reference','config','user-id','operator','out','ttl-seconds'],
  approve:['reference','plan','private-key','approved-by','user-id','confirm-plan','acknowledge-warnings','out'],
  execute:['reference','config','plan','approval','user-id','operator','confirm-plan'],
};
const required={
  status:['reference'],plan:['reference','user-id','operator','out'],
  approve:['reference','plan','private-key','approved-by','user-id','confirm-plan','acknowledge-warnings','out'],
  execute:['reference','plan','approval','user-id','operator','confirm-plan'],
};
export async function main(argv=process.argv.slice(2)) {
  if(!argv.length||argv[0]==='--help'){console.log(help);return;}
  const command=argv[0];
  if(!allowed[command])fail('INVALID_COMMAND','Comando inválido; usar --help',400);
  let values;
  try{({values}=parseArgs({args:argv.slice(1),options,strict:true,allowPositionals:false}));}catch{fail('INVALID_ARGUMENTS','Parámetros inválidos; usar --help',400);}
  if(Object.keys(values).some(key=>!allowed[command].includes(key))||required[command].some(key=>!values[key]))fail('EXPLICIT_PARAMETERS_REQUIRED','Faltan parámetros explícitos o hay opciones incompatibles',400);
  const reference=referenceOf(readPrivate(values.reference),command!=='status');
  const operator=values.operator?{reference:label(values.operator,'operator'),osUser:os.userInfo().username,host:os.hostname()}:null;
  const userId=values['user-id']?validId(values['user-id'],'user_id'):null;
  const plan=['execute','approve'].includes(command)?readPrivate(values.plan):null;
  if(command==='approve') {
    const codes=values['acknowledge-warnings']==='none'?[]:values['acknowledge-warnings'].split(',');
    const approval=approvePlan(plan,reference,{privateKey:readPrivate(values['private-key'],{json:false}),approvedBy:values['approved-by'],reviewedWarnings:codes,confirmPlan:values['confirm-plan'],userId});
    const output=writePrivate(values.out,approval);
    console.log(JSON.stringify({result:'approval_written',operationId:plan.operationId,userId,output,databaseAccess:false}));
    return;
  }
  const approval=command==='execute'?readPrivate(values.approval):null;
  if(command==='execute')validateApproval(plan,approval,reference,{userId,confirmPlan:values['confirm-plan'],operator});
  const configPath=path.resolve(values.config||path.join(backendRoot,'.env')),configBytes=fs.readFileSync(configPath);
  if(createHash('sha256').update(configBytes).digest('hex')!==reference.environmentDigest)fail('ENVIRONMENT_MISMATCH','La configuración no coincide con la referencia de destino',403);
  const env=dotenv.parse(configBytes);
  if(!env.DB_HOST||!env.DB_NAME||!env.DB_USER||!Object.hasOwn(env,'DB_PASS'))fail('INVALID_CONFIGURATION','Configuración DB incompleta',400);
  for(const name of ['DB_HOST','DB_NAME','DB_USER','DB_PASS'])process.env[name]=env[name];
  process.env.DB_PORT=String(env.DB_PORT||3306);
  process.env.DOTENV_CONFIG_QUIET='true';
  const models=await import('../models/index.js');
  models.db.options.logging=false;
  if(command!=='execute')models.db.addHook('afterConnect',connection=>new Promise((resolve,reject)=>connection.query('SET SESSION TRANSACTION READ ONLY',error=>error?reject(error):resolve())));
  const {default:audit}=await import('../services/AuditLogService.js');
  const service=new SuperadminBootstrapService({models,sequelize:models.db,audit});
  try {
    if(command==='status')console.log(JSON.stringify(await service.status(reference)));
    else if(command==='plan') {
      const plan=await service.plan(reference,{userId,operator,ttlSeconds:values['ttl-seconds']===undefined?600:Number(values['ttl-seconds'])});
      const output=writePrivate(values.out,plan);
      console.log(JSON.stringify({result:'plan_written',operationId:plan.operationId,userId,output,warnings:plan.warnings,executionAuthorized:false}));
    } else console.log(JSON.stringify(await service.execute(reference,{plan,approval,userId,confirmPlan:values['confirm-plan'],operator})));
  }finally{await models.db.close();}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(path.resolve(process.argv[1])).href)main().catch(error=>{
  console.error(JSON.stringify({code:error instanceof AdministrativeError?error.code:'BOOTSTRAP_CLI_FAILED',message:error instanceof AdministrativeError?error.message:'La operación no pudo completarse; revisar el estado sin cambiar de plan o cuenta'}));
  process.exitCode=1;
});
