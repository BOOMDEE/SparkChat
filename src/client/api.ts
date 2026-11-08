export class ApiFailure extends Error {
  constructor(public code: string, public status: number) { super(code); }
}

type ApiOptions = { method?: string; body?: unknown; form?: FormData; signal?: AbortSignal };

export async function api<T>(url: string, options: ApiOptions = {}): Promise<T> {
  const method = options.method || 'GET';
  const headers = new Headers();
  if (method !== 'GET' && method !== 'HEAD') headers.set('X-SparkChat-Request', '1');
  let body: BodyInit | undefined;
  if (options.form) body = options.form;
  else if (options.body !== undefined) { headers.set('Content-Type', 'application/json'); body = JSON.stringify(options.body); }
  let response: Response;
  try {
    response = await fetch(url, { method, headers, body, credentials: 'same-origin', signal: options.signal });
  } catch {
    throw new ApiFailure('NETWORK_ERROR', 0);
  }
  if (response.status === 204) return undefined as T;
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new ApiFailure(typeof data.error === 'string' ? data.error : 'UNKNOWN_ERROR', response.status);
  return data as T;
}

export function apiUploadWithProgress<T>(url:string,form:FormData,onProgress:(loaded:number,total:number)=>void,signal?:AbortSignal):Promise<T>{
  return new Promise((resolve,reject)=>{
    const xhr=new XMLHttpRequest();
    const cleanup=()=>signal?.removeEventListener('abort',abort);
    const abort=()=>xhr.abort();
    if(signal?.aborted){reject(new ApiFailure('NETWORK_ERROR',0));return;}
    xhr.open('POST',url);
    xhr.withCredentials=true;
    xhr.setRequestHeader('X-SparkChat-Request','1');
    xhr.upload.addEventListener('progress',(event)=>onProgress(event.loaded,event.lengthComputable?event.total:0));
    xhr.addEventListener('load',()=>{
      cleanup();
      if(xhr.status===204){resolve(undefined as T);return;}
      let data:Record<string,unknown>={};
      try{const parsed:unknown=JSON.parse(xhr.responseText);if(parsed&&typeof parsed==='object')data=parsed as Record<string,unknown>;}catch{/* Non-JSON errors use a generic code. */}
      if(xhr.status<200||xhr.status>=300){reject(new ApiFailure(typeof data.error==='string'?data.error:'UNKNOWN_ERROR',xhr.status));return;}
      resolve(data as T);
    });
    xhr.addEventListener('error',()=>{cleanup();reject(new ApiFailure('NETWORK_ERROR',0));});
    xhr.addEventListener('abort',()=>{cleanup();reject(new ApiFailure('NETWORK_ERROR',0));});
    signal?.addEventListener('abort',abort,{once:true});
    xhr.send(form);
  });
}
