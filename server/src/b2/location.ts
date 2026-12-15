import {execFileSync} from 'node:child_process';
import {mkdirSync,lstatSync,existsSync,chmodSync} from 'node:fs';
import {homedir} from 'node:os';
import {join} from 'node:path';

const WINDOWS_ACL=String.raw`
$ErrorActionPreference = 'Stop'
$directory = $env:SNOW_PHONE_CONFIG_DIR
$current = [System.Security.Principal.WindowsIdentity]::GetCurrent().User
$system = [System.Security.Principal.SecurityIdentifier]::new('S-1-5-18')
$admins = [System.Security.Principal.SecurityIdentifier]::new('S-1-5-32-544')
$acl = [System.Security.AccessControl.DirectorySecurity]::new()
$acl.SetOwner($current)
$acl.SetAccessRuleProtection($true,$false)
foreach($identity in $current,$system,$admins) {
  $rule = [System.Security.AccessControl.FileSystemAccessRule]::new($identity,'FullControl','ContainerInherit,ObjectInherit','None','Allow')
  $acl.AddAccessRule($rule)
}
[IO.Directory]::SetAccessControl($directory,$acl)
foreach($name in 'language-model.sqlite3','language-model.sqlite3-wal','language-model.sqlite3-shm','language-model.sqlite3-journal'){
  $file=Join-Path $directory $name
  if(Test-Path -LiteralPath $file){
    $item=Get-Item -LiteralPath $file -Force
    if($item.Attributes -band [IO.FileAttributes]::ReparsePoint){throw 'Unsafe configuration file'}
    $fileAcl=[System.Security.AccessControl.FileSecurity]::new()
    $fileAcl.SetOwner($current)
    $fileAcl.SetAccessRuleProtection($true,$false)
    foreach($identity in $current,$system,$admins){
      $fileAcl.AddAccessRule([System.Security.AccessControl.FileSystemAccessRule]::new($identity,'FullControl','Allow'))
    }
    [IO.File]::SetAccessControl($file,$fileAcl)
  }
}
`;
const filename='language-model.sqlite3';
export function privateLocation(){
  const preferred=process.platform==='win32'?join(process.env.LOCALAPPDATA??join(homedir(),'AppData','Local'),'Snow Phone','config')
    :join(homedir(),'.local','share','snow-phone','config');
  const previous=process.platform==='win32'?join(process.env.LOCALAPPDATA??join(homedir(),'AppData','Local'),'Nellie','config')
    :join(homedir(),'.local','share','nellie','config');
  const folder=!existsSync(preferred)&&existsSync(join(previous,filename))?previous:preferred;
  mkdirSync(folder,{recursive:true,mode:0o700});
  if(lstatSync(folder).isSymbolicLink())throw Error('Unsafe directory');
  if(process.platform==='win32'){
    execFileSync('powershell.exe',['-NoProfile','-NonInteractive','-EncodedCommand',Buffer.from(WINDOWS_ACL,'utf16le').toString('base64')],{
      env:{...process.env,SNOW_PHONE_CONFIG_DIR:folder},stdio:'ignore',windowsHide:true,timeout:10000
    });
  }else{
    process.umask(0o077);
    chmodSync(folder,0o700);
    for(const suffix of ['','-wal','-shm','-journal']){
      const file=join(folder,filename+suffix);
      if(!existsSync(file))continue;
      if(!lstatSync(file).isFile())throw Error('Unsafe configuration file');
      chmodSync(file,0o600);
    }
  }
  return join(folder,filename);
}
