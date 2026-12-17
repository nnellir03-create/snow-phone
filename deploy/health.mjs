const res=await fetch('http://127.0.0.1:8765/',{redirect:'error',signal:AbortSignal.timeout(4000)});
if(res.status!==200||!(await res.text()).includes('openSnowPhonePage('))process.exitCode=1;
