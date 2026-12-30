import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { fail } from './administrativePolicy.js';

export const backendRoot=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..');
const workspace=path.resolve(backendRoot,'..');
const inside=(root,value)=>value.toLowerCase()===root.toLowerCase()||value.toLowerCase().startsWith(root.toLowerCase()+path.sep);
function access(directory,set) {
  if(process.platform!=='win32') {
    if(set)fs.chmodSync(directory,0o700);
    if((fs.statSync(directory).mode&0o077)!==0)fail('PRIVATE_ARTIFACT_REQUIRED','Se requiere custodia privada de los artefactos',403);
    return;
  }
  const sid=execFileSync('powershell.exe',['-NoProfile','-Command','[System.Security.Principal.WindowsIdentity]::GetCurrent().User.Value'],{encoding:'utf8',stdio:['ignore','pipe','pipe']}).trim();
  if(!/^S-1-5-[0-9-]+$/.test(sid))fail('PRIVATE_ARTIFACT_REQUIRED','No se pudo verificar el propietario',403);
  if(set)execFileSync('icacls.exe',[directory,'/inheritance:r','/grant:r','*'+sid+':(OI)(CI)F','*S-1-5-18:(OI)(CI)F'],{stdio:'pipe'});
  const literal="'"+directory.replaceAll("'","''")+"'";
  const command="$ProgressPreference='SilentlyContinue'; $acl=Get-Acl -LiteralPath "+literal+"; $acl.Access | ForEach-Object { $_.IdentityReference.Translate([System.Security.Principal.SecurityIdentifier]).Value }";
  const encoded=Buffer.from(command,'utf16le').toString('base64');
  const entries=execFileSync('powershell.exe',['-NoProfile','-EncodedCommand',encoded],{encoding:'utf8',stdio:['ignore','pipe','pipe']}).trim().split(/\r?\n/);
  if(!entries.length||entries.some(entry=>![sid,'S-1-5-18'].includes(entry)))fail('PRIVATE_ARTIFACT_REQUIRED','El archivo o directorio tiene accesos adicionales',403);
}
export function secureDirectory(directory) {
  const resolved=path.resolve(directory);
  if(inside(workspace,resolved))fail('PRIVATE_ARTIFACT_REQUIRED','Los artefactos deben quedar fuera del workspace',400);
  if(!fs.existsSync(resolved)){fs.mkdirSync(resolved,{recursive:true,mode:0o700});access(resolved,true);}
  const actual=fs.realpathSync(resolved);
  if(inside(workspace,actual))fail('PRIVATE_ARTIFACT_REQUIRED','Destino privado inválido',400);
  access(actual,false);return actual;
}
export function readPrivate(file,{json=true}={}) {
  const actual=fs.realpathSync(path.resolve(file));
  if(inside(workspace,actual)||!fs.statSync(actual).isFile()||fs.statSync(actual).size>1024*1024)fail('PRIVATE_ARTIFACT_REQUIRED','Artefacto privado inválido',400);
  access(actual,false);
  const data=fs.readFileSync(actual,'utf8');
  try{return json?JSON.parse(data):data;}catch{fail('INVALID_ARTIFACT','JSON inválido',400);}
}
export function writePrivate(file,value) {
  const target=path.resolve(file),directory=secureDirectory(path.dirname(target));
  if(path.dirname(target).toLowerCase()!==directory.toLowerCase())fail('PRIVATE_ARTIFACT_REQUIRED','Destino inválido',400);
  fs.writeFileSync(target,JSON.stringify(value,null,2)+'\n',{flag:'wx',mode:0o600});
  access(target,false);return target;
}
