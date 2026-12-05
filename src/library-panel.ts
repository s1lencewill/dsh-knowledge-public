/** Human control plane. Workspace is read from the host session, never from browser or model arguments. */
import { RUNNING_BUILD, requireCompatibleService } from './build.js';
import { LibrarySelection } from './selection.js';
import { randomUUID } from 'node:crypto';
export const LIBRARY_CODES=new Set(['BUILD_MISMATCH','SESSION_UNAVAILABLE','SERVICE_UNAVAILABLE','INVALID_LIBRARY_ACTION','LIBRARY_NOT_VISIBLE','FOLDER_INVALID','NAME_INVALID','UPDATE_UNAVAILABLE','UPDATE_WORKSPACE_MISMATCH','FOLDER_OUTSIDE_WORKSPACE','FOLDER_OVERLAPS_STORAGE','LINK_NOT_ALLOWED','WORKSPACE_TOO_BROAD','LIBRARY_CAPACITY_EXCEEDED','SOURCE_CHANGED','CONFIG_INVALID','PREVIEW_LIMIT','CONSENT_REQUIRED','PREVIEW_EXPIRED','PREVIEW_FOREIGN','PREFLIGHT_FAILED','PUBLISH_BUSY','CONFIG_CHANGED','LOCAL_BUILD_FAILED','LIBRARY_ACTION_FAILED','SELECTION_FILE_UNREADABLE','SELECTION_NOT_SAVED']);
LIBRARY_CODES.add('SELECTION_BUSY');
const ACTIONS=new Set(['select','default','folders','preview','publish','cancel','refresh','remove','inventory','pdfPage','pdfTarget','composerIntent','dismissComposerIntent',
  'pdfFiles','mineruImport','mineruPlan','mineruStart','mineruCancel','mineruApply',
  'providerProbe','providerPlan','providerStart','providerStatus','providerCancel','providerPreview','providerCloudCredential']);
const FIELDS=new Set(['libraryAction','libraryId','root','name','previewId','consent','reference','page','fullPage',
  'documentIds','archivePath','planId','ocr','uploadConsent','providerId','resultKey','jobId','token','intentId']);
for(const code of ['PDF_ORIGINAL_CHANGED','PDF_ORIGINAL_UNAVAILABLE','PDF_REFERENCE_INVALID','PDF_RENDERER_UNAVAILABLE','PDF_RENDER_FAILED']) LIBRARY_CODES.add(code);
for(const code of ['MINERU_TOKEN_REQUIRED','MINERU_RESULT_TOO_LARGE','MINERU_RESULT_EMPTY','MINERU_RESULT_FORMAT',
  'MINERU_ARCHIVE_UNSAFE','MINERU_ARCHIVE_INVALID','MINERU_MULTIPLE_DOCUMENTS','MINERU_SELECTION_INVALID',
  'MINERU_IMPORT_PATH','MINERU_BUSY','MINERU_PLAN_INVALID','MINERU_UPLOAD_CONSENT_REQUIRED','MINERU_RESULT_NOT_READY']) LIBRARY_CODES.add(code);
for(const code of ['MINERU_PROVIDER_CONFIG_INVALID','MINERU_PROVIDER_NOT_CONFIGURED','MINERU_PROVIDER_INCOMPATIBLE',
  'MINERU_PROVIDER_UNAVAILABLE','MINERU_PROVIDER_CHANGED','MINERU_PROVIDER_REFUSED','MINERU_DSH_PLUGIN_UNAVAILABLE',
  'MINERU_DSH_RESULT_REQUIRED','MINERU_DSH_RESULT_UNAVAILABLE','MINERU_DSH_ORIGINAL_MISMATCH','MINERU_LOCAL_MODEL_UNAVAILABLE',
  'MINERU_MCP_TOOL_MISSING','MINERU_MCP_SCHEMA_INCOMPATIBLE','MINERU_MCP_PROTOCOL','MINERU_MCP_REQUEST_FAILED',
  'MINERU_MCP_INPUT_LIMIT','MINERU_DESTINATION_INVALID','MINERU_SUBMISSION_UNKNOWN','MINERU_JOB_INVALID','MINERU_RESULT_INVALID']) LIBRARY_CODES.add(code);
LIBRARY_CODES.add('MINERU_DSH_SESSION_RESULT_MISSING');
for (const code of ['MINERU_AUTHENTICATION_FAILED','MINERU_ARCHIVE_DOWNLOAD_FAILED','MINERU_CREDENTIAL_UNAVAILABLE',
  'MINERU_CREDENTIAL_INVALID','MINERU_CREDENTIAL_NOT_SAVED']) LIBRARY_CODES.add(code);

const CLOUD_PROVIDER = 'mineru-cloud';
const CLOUD_CREDENTIAL = 'DSH_KNOWLEDGE_MINERU_TOKEN';
const validCloudToken = (token: unknown): token is string =>
  typeof token === 'string' && token.length>=16 && token.length<=2048 && !/[^\x21-\x7e]/.test(token);

interface CloudCredentials {
  describe(ref: string): Promise<{configured: boolean; writable: boolean}>;
  resolve(ref: string): Promise<{value: string} | undefined>;
  set(ref: string, value: string): Promise<void>;
}

type PdfActivity = 'none'|'ready'|'token-expired'|'auth-failed'|'archive-download-failed'|'failed'|'running'|'collect-result';

function pdfFailure(code: unknown, message?: any): PdfActivity {
  const blocks = Array.isArray(message?.content) ? message.content : [];
  const excerpt = blocks[0]?.type === 'text' && typeof blocks[0].text === 'string' ? blocks[0].text.slice(0, 512) : '';
  if (/MinerU authentication failed\s*\(401\):\s*user token expired\b/i.test(excerpt)) return 'token-expired';
  if (code === 'AUTHENTICATION_FAILED' || /MinerU authentication failed\s*\(401\)/i.test(excerpt)) return 'auth-failed';
  if (code === 'RESULT_DOWNLOAD_FAILED' || code === 'mineru/download-failed'
      || /^(?:Error:\s*)?Failed to download result archive\b/i.test(excerpt)) return 'archive-download-failed';
  return 'failed';
}

function inspectPdfSession(session: any, id: string) {
  let state: PdfActivity = 'none', localPages = 0;
  const calls = new Map<string, boolean>();
  const matches = new Map<string, { resultId: string; fileId: string }>();
  const count = Number.isSafeInteger(session?.seq) && typeof session.eventAt === 'function' ? session.seq : 0;
  const lower = Math.max(0, count - 4000, session?.inheritedEventCount ?? 0);
  for (let seq = lower; seq < count; seq++) {
    const event = session.eventAt(seq);
    const data = event?.data;
    if (event?.type === 'tool/call' && data?.name === 'read_pdf' && typeof data.callId === 'string') {
      let page = false;
      try { page = typeof data.arguments === 'string' && data.arguments.length < 8192 && JSON.parse(data.arguments)?.view === 'page'; } catch {}
      calls.set(data.callId, page);
    } else if (event?.type === 'tool/result' && data?.message?.role === 'tool' && calls.has(data.message.toolCallId)) {
      const page = calls.get(data.message.toolCallId);
      calls.delete(data.message.toolCallId);
      const { result_id: resultId, file_ids: files } = data.meta ?? {};
      if (page || data.meta?.renderer || (typeof resultId === 'string' && resultId.startsWith('mr_page_'))) {
        if (!data.message.isError) localPages++;
      } else if (data.message.isError) {
        state = pdfFailure(data.error?.code, data.message);
      } else if (typeof resultId === 'string' && /^mr_[a-f0-9]{32}$/.test(resultId)
          && Array.isArray(files) && files.length === 1 && typeof files[0] === 'string' && /^mf_[a-f0-9]{28}_0$/.test(files[0])) {
        matches.delete(resultId);
        matches.set(resultId, { resultId, fileId: files[0] });
        state = 'ready';
      }
    } else if (data?.kind === 'mineru' && data.owner === id) {
      if (event?.type === 'job/registered') state = 'running';
      if (event?.type === 'job/settled') {
        state = data.status === 'completed' ? 'collect-result' : pdfFailure(data.detail);
      }
    }
  }
  const results = [...matches.values()].reverse().slice(0,64);
  return { results, activity:{state,localPages,resultCount:results.length} };
}
export class LibraryPanel {
  sessions: any = null;
  credentials?: CloudCredentials;
  private readonly intents=new Map<string,{id:string;question:string;matches:string[];expires:number}>();
  constructor(private selection: LibrarySelection, private endpoint:()=>{url:string;token:string}) {}
  openComposer(session:string, question='', matches:string[]=[]): void {
    this.intents.delete(session);
    this.intents.set(session,{id:randomUUID(),question,matches,expires:Date.now()+5*60_000});
    while(this.intents.size>100)this.intents.delete(this.intents.keys().next().value!);
  }
  private context(id:string) {
    const header=this.sessions?.get(id)?.header;
    if(typeof header?.cwd!=='string')throw Error('SESSION_UNAVAILABLE');
    this.selection.observe(id,header.cwd,header.createdAt);
    return {workspace:header.cwd,session:id};
  }
  private async request(context:any,value:any) {
    const {url,token}=this.endpoint(),parsed=new URL(url);
    if(parsed.protocol!=='http:' || parsed.hostname!=='127.0.0.1' || parsed.username || parsed.password || token.length<24)throw Error('SERVICE_UNAVAILABLE');
    try{await requireCompatibleService(parsed.origin,token,RUNNING_BUILD);}catch{throw Error('BUILD_MISMATCH');}
    const {action,...args}=value;
    let cloudToken: string | undefined;
    if (action==='providerStart' && value.providerId===CLOUD_PROVIDER && value.uploadConsent===true) {
      if (!/^kpplan-[a-f0-9]{32}$/.test(value.planId)) throw Error('MINERU_PLAN_INVALID');
      try { cloudToken=(await this.credentials?.resolve(CLOUD_CREDENTIAL))?.value; }
      catch { throw Error('MINERU_CREDENTIAL_UNAVAILABLE'); }
      if (cloudToken!==undefined && !validCloudToken(cloudToken)) throw Error('MINERU_CREDENTIAL_INVALID');
    }
    const pdfRoute=action==='pdfPage'?'/pdf-page':action==='pdfTarget'?'/pdf-target':null;
    const response=await fetch(parsed.origin+(pdfRoute??'/library-admin'),{method:'POST',redirect:'error',
      headers:{Authorization:`Bearer ${token}`,'Content-Type':'application/json',...(RUNNING_BUILD?{'X-Knowledge-Build':RUNNING_BUILD.id}:{}),
        ...(cloudToken===undefined?{}:{'X-Knowledge-Mineru-Token':cloudToken})},
      body:JSON.stringify({...(pdfRoute?args:value),...context}),
      signal:AbortSignal.timeout(['preview','publish','pdfPage','pdfTarget','mineruImport','mineruApply','mineruPlan','mineruStart',
        'providerProbe','providerPlan','providerStart','providerPreview'].includes(action)?120000:5000)});
    const body=await response.json();
    if(!response.ok)throw Error(typeof body.code==='string' && LIBRARY_CODES.has(body.code)?body.code:'LIBRARY_ACTION_FAILED');
    if (action==='providerProbe' && value.providerId===CLOUD_PROVIDER) {
      let stored;
      try { stored=await this.credentials?.describe(CLOUD_CREDENTIAL); } catch {}
      return {...body,tokenConfigured:body.tokenConfigured===true || stored?.configured===true,
        canSaveToken:stored?.writable===true};
    }
    return body;
  }
  async project(id:string) {
    const context=this.context(id),value=await this.request(context,{action:'list'});
    return this.projectSelection(id,context.workspace,value);
  }
  private projectSelection(id:string,workspace:string,value:any) {
    const selected=this.selection.get(id)??null;
    return {...value,workspace,selectedLibraryId:selected,selectionOrigin:this.selection.origin(id),workspaceDefault:this.selection.defaultFor(workspace),
      selectionUnavailable:selected!==null&&!value.libraries.some((v:any)=>v.id===selected),selectionReadable:this.selection.readable,selectionPersisted:this.selection.persisted};
  }
  async act(id:string,value:any) {
    if(!value || Object.keys(value).some(k=>!FIELDS.has(k)) || !ACTIONS.has(value.libraryAction))throw Error('INVALID_LIBRARY_ACTION');
    const fields: Record<string,string[]>={select:['libraryId'],default:['libraryId'],refresh:[],composerIntent:[],dismissComposerIntent:['intentId'],folders:['root'],preview:['libraryId','root','name'],publish:['previewId','consent'],cancel:['previewId'],remove:['libraryId','consent'],inventory:['libraryId'],pdfPage:['reference','page','fullPage'],pdfTarget:['reference','page'],
      pdfFiles:['libraryId','ocr'],mineruImport:['libraryId','documentIds','ocr','archivePath'],mineruPlan:['libraryId','documentIds','ocr'],
      mineruStart:['libraryId','planId','uploadConsent'],mineruCancel:['libraryId','planId'],mineruApply:['libraryId','documentIds','ocr'],
      providerProbe:['libraryId','providerId'],providerPlan:['libraryId','providerId','documentIds','ocr','resultKey'],
      providerStart:['libraryId','planId','uploadConsent','providerId'],providerStatus:['libraryId','jobId'],providerCancel:['libraryId','planId','jobId'],providerPreview:['libraryId','jobId'],
      providerCloudCredential:['libraryId','token']};
    if(Object.keys(value).some(k=>k!=='libraryAction'&&!fields[value.libraryAction]?.includes(k)) || (value.libraryAction==='preview'&&value.libraryId!==undefined&&value.root!==undefined))throw Error('INVALID_LIBRARY_ACTION');
    const context=this.context(id);
    if(value.libraryAction==='composerIntent'||value.libraryAction==='dismissComposerIntent') {
      const intent=this.intents.get(id);
      if(!intent||intent.expires<=Date.now()){this.intents.delete(id);return {intent:null};}
      if(value.libraryAction==='composerIntent')return {intent:{id:intent.id,question:intent.question,matches:intent.matches}};
      if(value.intentId===intent.id)this.intents.delete(id);
      return {intent:null};
    }
    if (value.libraryAction==='providerCloudCredential') {
      if (!validCloudToken(value.token)) throw Error('MINERU_CREDENTIAL_INVALID');
      const credentials=this.credentials;
      if (!credentials) throw Error('MINERU_CREDENTIAL_UNAVAILABLE');
      const probe={action:'providerProbe',providerId:CLOUD_PROVIDER,libraryId:value.libraryId};
      const before=await this.request(context,probe);
      if (!before.available || !before.canSaveToken) throw Error('MINERU_CREDENTIAL_UNAVAILABLE');
      try { await credentials.set(CLOUD_CREDENTIAL,value.token); }
      catch { throw Error('MINERU_CREDENTIAL_NOT_SAVED'); }
      return {...before,tokenConfigured:true};
    }
    if(['select','default'].includes(value.libraryAction)) {
      if(value.libraryId!==null && typeof value.libraryId!=='string')throw Error('INVALID_LIBRARY_ACTION');
      let listed:any;
      const validate=async()=>{
        listed=await this.request(context,{action:'list'});
        if(value.libraryId!==null && !listed.libraries.some((v:any)=>v.id===value.libraryId))throw Error('LIBRARY_NOT_VISIBLE');
        return value.libraryId;
      };
      if(value.libraryAction==='select')await this.selection.change(id,validate);
      else this.selection.setDefault(context.workspace,await validate());
      return {code:value.libraryAction==='select'?'SESSION_LIBRARY_CHANGED':'WORKSPACE_DEFAULT_CHANGED',
        ...this.projectSelection(id,context.workspace,listed)};
    }
    if(value.libraryAction==='refresh')return this.project(id);
    if(value.root!==undefined && (typeof value.root!=='string' || value.root.length>512))throw Error('FOLDER_INVALID');
    if(value.name!==undefined && (typeof value.name!=='string' || value.name.length>120))throw Error('NAME_INVALID');
    const {libraryAction,...arguments_}=value;
    const dshAction = ['providerProbe','providerPlan'].includes(libraryAction) && value.providerId === 'dsh-pdf-mineru';
    const pdfSession = dshAction ? inspectPdfSession(this.sessions.get(id),id) : undefined;
    const dshLookup = libraryAction === 'providerPlan' && value.resultKey === undefined && pdfSession;
    const result=await this.request(context,{...arguments_,action:libraryAction,
      ...(dshLookup ? {dshResults:dshLookup.results} : {})});
    if (pdfSession) return {...result,sessionActivity:pdfSession.activity};
    if(libraryAction==='remove') {
      if(this.selection.defaultFor(context.workspace)===value.libraryId)this.selection.setDefault(context.workspace,null);
      if(this.selection.get(id)===value.libraryId)this.selection.clear(id);
      return {...result,...await this.project(id)};
    }
    return result;
  }
}
