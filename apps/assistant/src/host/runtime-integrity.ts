import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import {dirname,resolve} from 'node:path';

interface FilePin {path: string; sha256: string; runtime: boolean}
interface PackagePin {name: string; version: string; patch: string; patchSha256: string; files: FilePin[]}
const hash=(path:string|URL)=>createHash('sha256').update(readFileSync(path)).digest('hex');
function fail(): never {throw new Error('助手内核与本构建清单不匹配，请使用匹配的锁定依赖重新构建并启动助手。');}

/** One read-only contract shared by standard build and actual Host startup.
 * Package self-resolution works for both src/host and dist/src/host callers. */
export function assertAssistantRuntimeIntegrity(appPackage: URL, mode: 'host'|'build' = 'host'): void {
  try {
    const pin=JSON.parse(readFileSync(new URL('runtime-version.json',appPackage),'utf8'));
    const manifest=JSON.parse(readFileSync(appPackage,'utf8'));
    const contract=pin.localPatches as {behavior?:string;packages?:PackagePin[]} | undefined;
    if(contract?.behavior!=='aegis-runtime-policies.v1'||!Array.isArray(contract.packages)||contract.packages.length!==6) fail();
    const require=createRequire(appPackage);
    const runtimePaths=new Map([
      ['@deepseek-ai/dsh-agent-loop',require.resolve('@deepseek-ai/dsh-agent-loop')],
      ['@deepseek-ai/dsh-tools',require.resolve('@deepseek-ai/dsh-tools')],
      ['@deepseek-ai/dsh-system-prompt',require.resolve('@deepseek-ai/dsh-system-prompt')],
      ['@deepseek-ai/dsh-api-session-controller',require.resolve('@deepseek-ai/dsh-api-session-controller')],
      // Request pressure and summary shrink use one explicitly paired policy;
      // old durable shadow prices/projections keep their original units.
      ['@deepseek-ai/dsh-token-meter',require.resolve('@deepseek-ai/dsh-token-meter')],
      ['@deepseek-ai/dsh-compaction-basic',require.resolve('@deepseek-ai/dsh-compaction-basic')],
    ]);
    for(const [name,entryPath] of runtimePaths) {
      const entry=contract.packages.find(value=>value.name===name);
      if(!entry||entry.version!=='0.3.0-rc.2'||Object.getOwnPropertyDescriptor(manifest.dependencies,name)?.value!==entry.version||!Array.isArray(entry.files)) fail();
      const packagePath=require.resolve(name+'/package.json');
      if(JSON.parse(readFileSync(packagePath,'utf8')).version!==entry.version) fail();
      const runtime=entry.files.filter(file=>file.runtime);
      const paths = [entryPath];
      if(name==='@deepseek-ai/dsh-tools') paths.push(require.resolve('@deepseek-ai/dsh-tools/pipeline'),
        resolve(dirname(entryPath), 'shared-DQyaYz78.js'));
      if(runtime.length!==paths.length || paths.some(path => !runtime.some(file =>
        resolve(dirname(packagePath),file.path)===path && file.sha256===hash(path)))) fail();
      if(mode==='build') {
        if(manifest.pnpm?.patchedDependencies?.[name+'@'+entry.version]!==entry.patch
          ||hash(new URL(entry.patch,appPackage))!==entry.patchSha256) fail();
        for(const file of entry.files) {
          if(!/^[a-zA-Z0-9_./-]+$/.test(file.path)||file.path.split('/').includes('..')
            ||!/^([a-f0-9]{64})$/.test(file.sha256)||hash(resolve(dirname(packagePath),file.path))!==file.sha256) fail();
        }
      }
    }
  } catch {fail();}
}
