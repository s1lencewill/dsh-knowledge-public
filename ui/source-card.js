/**
 * dsh-knowledge browser half: the source card for the knowledge tools.
 *
 * This file is the tracked SOURCE of the served artifact; `scripts/build-client.mjs` injects the frozen build identity into
 * `lib/browser.js`, which `exports["./client"].default` points at. It is hand-authored in the exact
 * container format the shell's module loader expects
 * (`window.__ModuleLoader__.load({id, factory})`, lazy-CJS), so no bundler and no new dependency is
 * needed. Two facts from the host were verified by probe before writing this (see
 * `docs/m0-host-integration.md`): a `dsh.client` package may resolve `react` and
 * `@deepseek-ai/dsh-client-ui-slots` against the shell's seeded module table, and `tool.call.toolview`
 * is the official keyed slot for owning one tool's conversation card.
 *
 * What this card deliberately does NOT do:
 *
 * - it never contacts the knowledge service. The panel holds no token; status and settings use the authenticated host bridge, so there is
 *   nothing here that could leak the Bearer token into the page, and opening a card cannot make the
 *   service do work (no model call, no read, no quota charge);
 * - it never injects anything into the conversation. Expanding a card is display only; loading more
 *   context is the main Agent's `knowledge_read` call, and the card says so;
 * - it never renders source text as HTML. Every string goes through React text children, so markup or a
 *   script inside a document stays inert text;
 * - it never invents a PDF page, a version, a verification status, or a "verified" badge. It renders the
 *   fields the service returned, and says "未核验 / 未评估" where the service said nothing.
 */
window.__ModuleLoader__.load({
  id: "dsh-knowledge",
  factory: (require) => {
    const clientBuild = '__KNOWLEDGE_CLIENT_BUILD_ID__';
    const fetch = (input, options = {}) => {
      const headers = new Headers(options.headers);
      if (/^[a-f0-9]{64}$/.test(clientBuild)) headers.set('X-Knowledge-Client-Build', clientBuild);
      if (options.method === 'POST') headers.set('X-Knowledge-Panel-Request', '1');
      return globalThis.fetch(input, {...options, headers});
    };
    var module = { exports: {} };
    var exports = module.exports;
    Object.defineProperty(exports, Symbol.toStringTag, { value: "Module" });
    const React = require("react");
    const h = React.createElement;

    // Optional official rightbar integration. A snapshot exists only for an explicit click;
    // no text is persisted into navigation params, browser storage or a URL.
    let panelRuntime = null;
    let managementRuntime = null;
    const PANEL_KIND = 'dsh-knowledge.sources';
    const MANAGEMENT_KIND = 'dsh-knowledge.manage';
    const UI_BUILD = 'knowledge-navigation-v1';
    let diagnosticSequence=0;
    function panelDiagnostic(code,phase){
      const record={code,build:UI_BUILD,phase,correlationId:'kw-'+(++diagnosticSequence).toString(16)};
      // Never pass Error, stack, event, message or source text to the console.
      if(typeof console!=='undefined')console.warn('knowledge-panel',record);
      return record;
    }
    const runtimeListeners=new Set();
    const subscribeRuntime=listener=>{runtimeListeners.add(listener);return()=>runtimeListeners.delete(listener);};
    function notifyRuntime(){for(const listener of [...runtimeListeners])try{listener();}catch{panelDiagnostic('PANEL_LISTENER_FAILED','runtime');}}
    function safeStrings(value){return Array.isArray(value)?value.filter(v=>typeof v==='string').slice(0,32):[];}
    function normalizeParseQuality(value){
      if(value==null)return {value:null,degraded:false};
      if(typeof value==='string')return value.length<=512&&[...value].length<=256?{value:value.trim()||null,degraded:false}:{value:null,degraded:true};
      if(typeof value!=='object'||Array.isArray(value)||Object.getPrototypeOf(value)!==Object.prototype)return {value:null,degraded:true};
      const clean={};
      for(const key of ['privateUseChars','replacementChars','searchableCjkRuns'])if(Object.hasOwn(value,key)){const n=value[key];if(n!==null&&(!Number.isSafeInteger(n)||n<0))return {value:null,degraded:true};clean[key]=n;}
      if(Object.hasOwn(value,'reviewPages')){const pages=value.reviewPages;if(pages===null)clean.reviewPages=null;else {if(!Array.isArray(pages)||pages.length>256||pages.some(n=>!Number.isSafeInteger(n)||n<1||n>100000))return {value:null,degraded:true};clean.reviewPages=[...new Set(pages)].sort((a,b)=>a-b);}}
      return {value:clean,degraded:false};
    }
    function formatParseQuality(value){const q=normalizeParseQuality(value).value;if(q===null)return '未记录';if(typeof q==='string')return q;const count=(key)=>q[key]==null?'未记录':String(q[key]);return '替换字符 '+count('replacementChars')+'；私用区字符 '+count('privateUseChars')+'；'+(q.reviewPages==null?'待复核页未记录':q.reviewPages.length?'待复核页 '+q.reviewPages.join('、'):'未标注待复核页')+'；连续中文串 '+count('searchableCjkRuns');}
    function sourceCard(value){
      if(!value||typeof value!=='object'||Array.isArray(value)||typeof value.libraryId!=='string')return null;
      for(const key of ['title','fileName','excerpt','sourceVersion','relativePath'])if(value[key]!=null&&typeof value[key]!=='string')return null;
      let location=null;const raw=value.location;
      if(raw!=null){if(typeof raw!=='object'||!Number.isSafeInteger(raw.startLine)||!Number.isSafeInteger(raw.endLine)||raw.startLine<1||raw.endLine<raw.startLine)return null;
        const pdf=raw.pageSource==='page-map'&&Number.isSafeInteger(raw.pdfPage)&&raw.pdfPage>0;
        location={coordinateSpace:'extracted-text',kind:pdf?'pdf-page':'text-line',startLine:raw.startLine,endLine:raw.endLine,
          pageHint:Number.isSafeInteger(raw.pageHint)&&raw.pageHint>0?raw.pageHint:null,pdfPage:pdf?raw.pdfPage:null,pdfPageEnd:pdf&&Number.isSafeInteger(raw.pdfPageEnd)&&raw.pdfPageEnd>=raw.pdfPage?raw.pdfPageEnd:pdf?raw.pdfPage:null,
          pageSource:['page-map','map-gap','map-unusable','unmapped','not-pdf'].includes(raw.pageSource)?raw.pageSource:'not-pdf'};
        for(const name of ['startChar','endChar','startOffset','endOffset'])if(raw[name]!==undefined){if(!Number.isSafeInteger(raw[name])||raw[name]<0)return null;location[name]=raw[name];}if(location.startChar!==undefined&&location.endChar!==undefined&&location.endChar<location.startChar)return null;
      }
      const quality=normalizeParseQuality(value.parseQuality);
      const status=value.status&&typeof value.status==='object'?value.status:{};
      return {libraryId:value.libraryId,title:value.title??null,fileName:value.fileName??null,relativePath:value.relativePath,
        excerpt:value.excerpt??null,sourceVersion:value.sourceVersion??null,citationId:/^ksrc-[a-f0-9]{16}$/.test(value.citationId||'')?value.citationId:null,
        originalPageRef:typeof value.originalPageRef==='string'&&value.originalPageRef.length<=4096&&/^kpg1\.[\w-]+\.[\w-]+$/.test(value.originalPageRef)?value.originalPageRef:null,
        contentSources:safeStrings(value.contentSources).filter(kind=>['native-text','caption','ocr','mineru-text'].includes(kind)),
        citationOrigin:['engine','engine-fragment','source-window','read','catalogue'].includes(value.citationOrigin)?value.citationOrigin:null,
        location,status:{identity:['verified','partial','conflict','undetermined','not-assessed'].includes(status.identity)?status.identity:'not-assessed',identityDetail:typeof status.identityDetail==='string'?status.identityDetail:null,locationVerified:!!location&&status.locationVerified===true,support:'not-assessed'},
        truncated:value.truncated===true,truncationNotices:safeStrings(value.truncationNotices),parseQuality:quality.value,parseQualityDegraded:quality.degraded||value.parseQualityDegraded===true,
        structureType:typeof value.structureType==='string'?value.structureType:'unknown',contentWarnings:safeStrings(value.contentWarnings),matched:safeStrings(value.matched),mismatched:safeStrings(value.mismatched),documentId:typeof value.documentId==='string'?value.documentId:undefined,conflicts:Array.isArray(value.conflicts)?value.conflicts.filter(v=>v&&typeof v==='object').slice(0,20).map(v=>({kind:typeof v.kind==='string'?v.kind:'unknown',detail:typeof v.detail==='string'?v.detail:null})):[]};
    }

    function createPanelStore() {
      const snapshots = new Map(), listeners = new Set();
      const empty = Object.freeze({ kind: 'empty' });
      return {
        snapshot: sessionId => snapshots.get(sessionId) || empty,
        subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
        select(sessionId, value) {
          if (typeof sessionId !== 'string' || !sessionId) return false;
          snapshots.delete(sessionId); snapshots.set(sessionId, Object.freeze(value));
          while (snapshots.size > 100) snapshots.delete(snapshots.keys().next().value);
          for (const listener of [...listeners]) try{listener();}catch{panelDiagnostic('PANEL_LISTENER_FAILED','store');}
          return true;
        },
        clear() { snapshots.clear(); for (const listener of [...listeners]) try{listener();}catch{panelDiagnostic('PANEL_LISTENER_FAILED','store');} listeners.clear(); },
      };
    }
    function panelOpener(props, value) {
      const runtime = panelRuntime;
      if (!runtime || typeof props.sessionId !== 'string') return null;
      // A callback from a hidden/old conversation cannot navigate the newly selected conversation.
      return () => {
        if (panelRuntime !== runtime || runtime.sidebar.mounted.getSnapshot() !== props.sessionId) return;
        runtime.store.select(props.sessionId, value);
        runtime.sidebar.openTab(PANEL_KIND);
      };
    }
    // Build from the host's observable journal, never from whether a tool card was expanded.
    function journalTree(window,sessionId='') {
      if(!window||typeof window!=='object'||!Array.isArray(window.entries))throw Error('PANEL_SNAPSHOT_INVALID');
      const calls=new Map(),groups=new Map(),failures=[],answers=new Map(),libraryNames=new Map();let budget=null,jobUsage=null,invalidRecords=0,qualityDegraded=0,sourceRejected=0,recordFailures=0,issued=new Map(),turn='unobserved',questionTitle='';
      const scopeCommands=new Set();let scopeReceipt=null;
      for(const row of window.entries){
        try{
          const e=row?.event||row;if(!e||typeof e!=='object'){invalidRecords++;recordFailures++;continue;}const d=e.data&&typeof e.data==='object'?e.data:{};
          if(e.type==='command/run'&&d.name==='knowledge-use'&&d.source?.kind==='user')scopeCommands.add(d.commandId);
          if(e.type==='command/done'&&scopeCommands.delete(d.commandId)&&d.kind==='success'){
            scopeReceipt={id:d.commandId,open:typeof d.text==='string'&&d.text.startsWith('选择本会话使用的知识库。')};
          }
          if(e.type==='turn/start'){budget=null;issued=new Map();turn=String(e.seq??d.turn??'unobserved');}
          if(e.type==='user/message'&&d.source?.kind==='user'&&Array.isArray(d.content))questionTitle=d.content.filter(b=>b?.type==='text'&&typeof b.text==='string').map(b=>b.text).join(' ').replace(/\s+/g,' ').slice(0,48);
          if(e.type==='tool/call'&&TOOL_NAMES.includes(d.name)&&typeof d.callId==='string')calls.set(d.callId,d.name);
          if(e.type==='assistant/message'){
            const message=d.message;if(!message||typeof message.id!=='string'||!Array.isArray(message.content))continue;
            const prose=message.content.filter(b=>b?.type==='text'&&typeof b.text==='string').map(b=>b.text).join('\n');if(!prose)continue;
            const references=[...new Set([...prose.matchAll(/\[(\d{1,3})\]/g)].map(m=>Number(m[1])))];
            answers.set(message.id,{assistantMessageId:message.id,sessionId,turn,prose,questionTitle,
              citations:references.map(number=>{const binding=issued.get(number);return binding?{number,...binding}:{number,unmatched:true,reason:window.hasMore?'HISTORY_NOT_LOADED':'NUMBER_NOT_ISSUED'};})});continue;
          }
          if(e.type!=='tool/result')continue;const message=d.message||{},id=message.toolCallId;if(!calls.has(id))continue;
          const name=calls.get(id);calls.delete(id);const block={...message,kind:'tool-result',call:{name},callId:id,meta:d.meta,error:d.error};
          const failure=failureOf(block);if(failure){failures.push(failure);if(failure.budget&&(!budget||failure.budget.used>=budget.used))budget=failure.budget;}
          let result;try{result=JSON.parse(toolText(block));if(name==='knowledge_search'){const rows=Array.isArray(result.usage)?result.usage:[];jobUsage={knownTokens:rows.reduce((n,r)=>n+(Number.isSafeInteger(r?.total_tokens)&&r.total_tokens>=0?r.total_tokens:0),0),unknown:!rows.length||rows.some(r=>!Number.isSafeInteger(r?.total_tokens)||r.total_tokens<0)};}if(safeBudget(result.budget)&&(!budget||result.budget.used>=budget.used))budget=result.budget;}catch{}
          if(name==='knowledge_list_libraries'&&Array.isArray(result?.libraries))for(const library of result.libraries){
            if(typeof library?.id==='string'&&typeof library.name==='string'&&library.name.trim())libraryNames.set(library.id,library.name.slice(0,120));
          }
          const payload=readPayload(block),cards=[];sourceRejected+=payload?.invalidSources||0;invalidRecords+=payload?.invalidSources||0;
          for(const raw of payload?.sources||[]){const card=sourceCard(raw);if(!card){invalidRecords++;sourceRejected++;continue;}if(card.parseQualityDegraded)qualityDegraded++;cards.push(card);
            const lib=card.libraryId||'未标注知识库';if(!groups.has(lib))groups.set(lib,new Map());const docs=groups.get(lib);
            const key=JSON.stringify([card.relativePath||card.fileName||card.title,card.sourceVersion]);if(!docs.has(key))docs.set(key,{key,title:card.title||card.fileName||'未命名来源',cards:[],seen:new Set()});
            const doc=docs.get(key),fragment=JSON.stringify([card.location,card.excerpt,card.citationOrigin]);if(!doc.seen.has(fragment)){doc.seen.add(fragment);doc.cards.push(card);}
          }
          const mapping=payload?.answerCitations||result?.answerCitations;
          if(mapping?.version===1&&Array.isArray(mapping.entries))for(const entry of mapping.entries){
            if(!Number.isSafeInteger(entry?.number)||entry.number<1||entry.number>300)continue;
            let reason=mapping.sessionId!==sessionId?'SESSION_MISMATCH':turn==='unobserved'?'HISTORY_NOT_LOADED':mapping.turnKey!==sessionId+'#'+turn?'TURN_MISMATCH':null;
            const sameId=cards.filter(card=>card.citationId===entry.citationId);
            const matches=sameId.filter(card=>card.sourceVersion===entry.sourceVersion&&typeof card.excerpt==='string'&&card.excerpt.trim()&&card.location&&card.citationOrigin!=='catalogue');
            if(!reason&&matches.length!==1)reason=(payload?.rejectedSources||[]).some(c=>c.citationId===entry.citationId)?'SOURCE_FIELDS_INVALID':sameId.length?'VERSION_MISMATCH':window.hasMore?'HISTORY_NOT_LOADED':'SOURCE_MISSING';
            const previous=issued.get(entry.number);if(previous&&(previous.citationId!==entry.citationId||previous.sourceVersion!==entry.sourceVersion||previous.reason==='NUMBER_CONFLICT'))reason='NUMBER_CONFLICT';
            issued.set(entry.number,reason?{citationId:entry.citationId,sourceVersion:entry.sourceVersion,unmatched:true,reason}:{citationId:entry.citationId,sourceVersion:entry.sourceVersion,card:matches[0]});
          }
        }catch{invalidRecords++;recordFailures++;}
      }
      if(qualityDegraded)panelDiagnostic('PARSE_QUALITY_INVALID','quality');
      return {kind:'tree',groups:[...groups].map(([library,docs])=>({library,name:libraryNames.get(library),documents:[...docs.values()]})),failures:failures.slice(-20),pending:calls.size,budget,jobUsage,hasMore:window.hasMore===true,invalidRecords,qualityDegraded,sourceRejected,recordFailures,answers:[...answers.values()],scopeReceipt};
    }
    function followSession(runtime,sessions){
      let release=()=>{},disposed=false,generation=0;const retries=new Map();
      const mount=()=>{
        const id=runtime.sidebar.mounted.getSnapshot(),own=++generation;release();release=()=>{};if(!id||disposed)return;
        const last=runtime.trees.snapshot(id);runtime.trees.select(id,{...last,kind:'loading'});
        let ref;try{ref=sessions.retain(id,{source:'knowledge-panel'});}catch{runtime.trees.select(id,{...last,kind:'unavailable',error:panelDiagnostic('PANEL_RETAIN_FAILED','retain')});return;}
        let unsubscribe=()=>{};release=()=>{unsubscribe();ref.release();};
        ref.ready.then(binding=>{
          if(disposed||own!==generation)return;
          const publish=()=>{if(disposed||own!==generation)return;try{const snapshot=binding.eventSource.getSnapshot();runtime.trees.select(id,journalTree(snapshot,id));}
            catch{runtime.trees.select(id,{...runtime.trees.snapshot(id),updateFailed:true,error:panelDiagnostic('PANEL_UPDATE_FAILED','subscription')});}};
          try{unsubscribe=binding.eventSource.subscribe(publish);publish();}catch{runtime.trees.select(id,{...last,updateFailed:true,error:panelDiagnostic('PANEL_SUBSCRIBE_FAILED','subscription')});}
        }).catch(()=>{if(!disposed&&own===generation)runtime.trees.select(id,{...last,kind:'unavailable',error:panelDiagnostic('PANEL_READY_FAILED','ready')});});
      };
      runtime.reload=id=>{if(disposed||runtime.sidebar.mounted.getSnapshot()!==id)return false;const count=retries.get(id)||0;if(count>=3)return false;retries.set(id,count+1);mount();return true;};
      const off=runtime.sidebar.mounted.subscribe(mount);mount();return()=>{disposed=true;generation++;off();release();runtime.reload=null;};
    }
    const SERVICE_LABELS = { ready: '服务已启动 · 隔离已启用', unreachable: '服务不可达（可能未启动或已关闭）',
      unauthorized: '服务可达，但认证失败', 'not-isolated': '服务可达，但隔离未就绪', 'build-mismatch': '组件版本不一致，请完成更新并刷新页面', unhealthy: '服务健康检查失败', unknown: '服务状态未知' };
    const LIBRARY_ERRORS={FOLDER_OVERLAPS_STORAGE:'所选文件夹包含插件数据目录，请选择独立的资料子文件夹。',LIBRARY_CAPACITY_EXCEEDED:'文件数超过建库上限；未提高限制或发布部分库。',PREVIEW_LIMIT:'预检数量已达上限，请关闭其他预检或稍后重试。',CONFIG_INVALID:'库配置无法读取，请检查配置后再试。',NAME_INVALID:'名称无效，请使用不超过 120 字的名称。',INVALID_LIBRARY_ACTION:'操作参数无效，请重新打开向导。',LOCAL_BUILD_FAILED:'本地构建未完成，旧配置未被替换。',LIBRARY_ACTION_FAILED:'操作未完成；请检查预检结果及服务状态。',FOLDER_INVALID:'请选择有效的文件夹。',FOLDER_OUTSIDE_WORKSPACE:'文件夹须在当前工作区内。',
      LINK_NOT_ALLOWED:'不支持链接或联接目录，请选原目录。',WORKSPACE_TOO_BROAD:'请先打开具体工作区，不使用整盘作为范围。',
      CONFIG_CHANGED:'配置已变化，请重新预检。',SOURCE_CHANGED:'原件已变化，请重新预检。',PREFLIGHT_FAILED:'预检未通过，请处理异常文件后再试。',
      UPDATE_UNAVAILABLE:'此库尚未使用向导建立，请沿用原注册脚本更新。',UPDATE_WORKSPACE_MISMATCH:'请回到建立此库时的工作区更新。',
      PREVIEW_EXPIRED:'预检已过期，请重新预检。',PREVIEW_FOREIGN:'此预检不属于当前会话。',CONSENT_REQUIRED:'请先确认目录与数据使用授权。',
      PUBLISH_BUSY:'另一个发布操作尚未完成，请稍后检查列表。',LIBRARY_NOT_VISIBLE:'此库在当前工作区不可用，未自动选择其他库。',
      SELECTION_NOT_SAVED:'选择未保存，旧选择保持不变。',SELECTION_FILE_UNREADABLE:'选择配置无法读取，未覆盖原文件。',
      BUILD_MISMATCH:'组件版本不一致，请完成更新并刷新页面。',SERVICE_UNAVAILABLE:'知识库服务不可用，请检查服务状态。',SESSION_UNAVAILABLE:'会话尚未就绪，请稍后重试。',SELECTION_BUSY:'本会话正在确认另一项选库。可稍后重试。',
      PANEL_ORIGIN_REFUSED:'宿主未能验证面板请求的来源。请退出并重新打开 DSH 后重试。'};
    const libraryProjections=createPanelStore();
    async function libraryRequest(sessionId, value, signal) {
      const previous=libraryProjections.snapshot(sessionId);
      const response = await fetch('/knowledge-panel?sessionId='+encodeURIComponent(sessionId), {
        method:'POST', credentials:'same-origin', headers:{'Content-Type':'application/json'},
        body:JSON.stringify(value), signal,
      });
      const result = await response.json();
      if(!response.ok)throw Error(result.code || 'LIBRARY_ACTION_FAILED');
      if(Array.isArray(result.libraries)&&!signal?.aborted&&
          (['select','default'].includes(value.libraryAction)||value.libraryAction==='refresh'&&previous===libraryProjections.snapshot(sessionId))) {
        libraryProjections.select(sessionId,result);
      }
      return result;
    }

    const COMPOSER_CSS=`
      .kw-composer-button{display:inline-flex;align-items:center;gap:4px;min-width:0;max-width:170px;height:28px;padding:0 4px 0 8px;font-family:inherit;font-size:13px;font-weight:500;line-height:20px;color:var(--dsw-alias-label-secondary,#596761);border:0;border-radius:var(--dsw-radius-sm,6px);background:transparent;cursor:pointer;white-space:nowrap}
      .kw-composer-label{min-width:0;overflow:hidden;text-overflow:ellipsis}.kw-composer-button svg{flex:none}
      .kw-composer-chevron{color:var(--dsw-alias-label-caption,currentColor)}
      .kw-composer-button:hover,.kw-composer-button[aria-expanded=true]{background:var(--dsw-alias-interactive-bg-hover,#e7f2ed)}
      .kw-composer-button:focus-visible{outline:2px solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary,#236b59))}
      .kw-composer-picker{position:fixed;inset:auto;min-width:min(280px,calc(100vw - 24px));max-width:min(410px,calc(100vw - 24px));max-height:min(56vh,420px);margin:0;padding:12px;border:1px solid var(--dsw-alias-border-l1,#e5e9e5);border-radius:9px;background:var(--dsw-alias-bg-l1,Canvas);color:var(--dsw-alias-text-l1,CanvasText);box-shadow:0 6px 20px #0002;font:13px/1.5 system-ui,sans-serif}
      .kw-composer-picker::backdrop{background:transparent}.kw-composer-picker button{display:block;width:100%;border:0;border-radius:6px;padding:6px 8px;text-align:left;font:inherit;color:inherit;background:transparent;cursor:pointer}.kw-composer-picker button:hover:not(:disabled),.kw-composer-picker button:focus-visible{background:var(--dsw-alias-bg-l2,#e7f2ed)}.kw-composer-picker button:disabled{opacity:.55;cursor:default}
      .kw-composer-picker small{display:block;color:var(--dsw-alias-text-l2,#596761)}.kw-composer-picker p{margin:6px 0}.kw-picker-header{display:flex;align-items:center;justify-content:space-between;gap:12px}.kw-picker-header button{width:auto}.kw-picker-list{margin-top:6px;border-top:1px solid var(--dsw-alias-border-l1,#e5e9e5);padding-top:4px}
    `;
    function ComposerLibrary({sessionId,keyboard,inputActions,useInput}) {
      const runtime=React.useSyncExternalStore(subscribeRuntime,()=>panelRuntime,()=>null);
      const projection=React.useSyncExternalStore(libraryProjections.subscribe,()=>libraryProjections.snapshot(sessionId),()=>null);
      const trees=runtime?.trees||EMPTY_STORE;
      const receipt=React.useSyncExternalStore(trees.subscribe,()=>trees.snapshot(sessionId)?.scopeReceipt||null,()=>null);
      const draft=useInput?.(state=>state?.draft)||'';
      const button=React.useRef(null),dialog=React.useRef(null),heading=React.useRef(null),beforeFocus=React.useRef(null);
      const busy=React.useRef(false),load=React.useRef(null),generation=React.useRef(0),seen=React.useRef(null);
      const [open,setOpen]=React.useState(false),[working,setWorking]=React.useState(false),[loading,setLoading]=React.useState(false);
      const [error,setError]=React.useState(''),[intent,setIntent]=React.useState(null);
      const libraries=projection?.libraries;
      const selected=libraries?.find(lib=>lib.id===projection.selectedLibraryId);
      const pickerId=React.useId();
      const focusEditor=()=>{
        if(typeof keyboard?.focus==='function')keyboard.focus();
        else if(beforeFocus.current?.isConnected)beforeFocus.current.focus({preventScroll:true});
      };
      const refresh=async()=>{
        load.current?.abort();const controller=new AbortController();load.current=controller;
        setLoading(true);setError('');
        try{await libraryRequest(sessionId,{libraryAction:'refresh'},controller.signal);}
        catch(e){if(!controller.signal.aborted)setError(LIBRARY_ERRORS[e.message]||'无法读取知识库列表，请检查服务后重试。');}
        finally{if(!controller.signal.aborted)setLoading(false);}
      };
      const getIntent=async signal=>{
        try {
          const value=await libraryRequest(sessionId,{libraryAction:'composerIntent'},signal);
          return signal?.aborted?null:value.intent;
        } catch {return null;}
      };
      React.useEffect(()=>{refresh();return()=>{generation.current++;load.current?.abort();};},[sessionId]);
      React.useEffect(()=>{
        if(!receipt||seen.current===receipt.id)return;
        seen.current=receipt.id;
        const controller=new AbortController();
        if(receipt.open)getIntent(controller.signal).then(value=>{
          if(value&&!controller.signal.aborted){beforeFocus.current=document.activeElement;setIntent(value);setOpen(true);refresh();}
        });
        else refresh();
        return()=>controller.abort();
      },[receipt?.id,sessionId]);
      React.useEffect(()=>{
        if(!open||!dialog.current)return;
        const panel=dialog.current,anchor=button.current?.getBoundingClientRect();
        if(anchor){panel.style.left=Math.max(8,Math.min(anchor.left,innerWidth-290))+'px';panel.style.bottom=Math.max(8,innerHeight-anchor.top+7)+'px';}
        if(!panel.open)panel.showModal();
        heading.current?.focus();
        return()=>{if(panel.open)panel.close();};
      },[open,sessionId]);
      const dismissIntent=()=>{
        if(intent?.id)libraryRequest(sessionId,{libraryAction:'dismissComposerIntent',intentId:intent.id}).catch(()=>{});
        setIntent(null);
      };
      const close=({forget=false}={})=>{
        if(forget||!intent?.question)dismissIntent();
        dialog.current?.close();setOpen(false);focusEditor();
      };
      const launch=()=>{
        beforeFocus.current=document.activeElement;setOpen(true);refresh();
        const own=generation.current;
        void getIntent().then(value=>{if(generation.current===own)setIntent(value);});
      };
      const choose=async id=>{
        if(busy.current)return;
        busy.current=true;setWorking(true);setError('');const own=generation.current;
        try{
          await libraryRequest(sessionId,{libraryAction:'select',libraryId:id});
          if(own===generation.current){
            if(intent?.question){setIntent({...intent,matches:[]});setError('选库已保存，可将问题放回输入框。');}
            else close({forget:true});
          }
        }catch(e){if(own===generation.current)setError(LIBRARY_ERRORS[e.message]||'选库未完成，请重试。');}
        finally{if(own===generation.current){busy.current=false;setWorking(false);}}
      };
      const restoreQuestion=()=>{
        if(!intent?.question)return;
        if(draft){setError('输入框已有草稿。可先保留它，再放回这条问题。');return;}
        const span=inputActions?.captureInsertion?.();
        if(!span||span.start!==span.end||inputActions.insertText?.(intent.question,span)!==true){setError('暂不能放回问题。请关闭选择器，确认输入框未被占用后重试。');return;}
        close({forget:true});
      };
      const navigate=event=>{
        if(!['ArrowDown','ArrowUp','Home','End'].includes(event.key))return;
        const rows=[...event.currentTarget.querySelectorAll('button[data-library-option]:not(:disabled)')];
        if(!rows.length)return;
        const i=rows.indexOf(document.activeElement);
        const next=event.key==='Home'?0:event.key==='End'?rows.length-1:event.key==='ArrowDown'?(i+1)%rows.length:(i<=0?rows.length-1:i-1);
        event.preventDefault();rows[next].focus();
      };
      if(!sessionId)return null;
      const shown=libraries?.filter(lib=>!intent?.matches?.length||intent.matches.includes(lib.id))||[];
      return h(React.Fragment,null,h('style',null,COMPOSER_CSS),
        h('button',{className:'kw-composer-button',type:'button',ref:button,'aria-haspopup':'dialog','aria-expanded':open,'aria-controls':pickerId,title:selected?.name,onPointerDown:event=>event.preventDefault(),onClick:launch},
          h(LibraryIcon,{size:14}),h('span',{className:'kw-composer-label'},selected?.name||'使用知识库'),
          h('svg',{className:'kw-composer-chevron','aria-hidden':true,width:16,height:16,viewBox:'0 0 16 16',fill:'none',stroke:'currentColor',strokeWidth:1.25},
            h('path',{d:'m4.5 6.5 3.5 3.5 3.5-3.5',strokeLinecap:'round',strokeLinejoin:'round'}))),
        open?h('dialog',{id:pickerId,ref:dialog,className:'kw-composer-picker','aria-label':'选择本会话使用的知识库','aria-busy':working,onKeyDown:navigate,onCancel:event=>{event.preventDefault();if(!busy.current)close();}},
          h('div',{className:'kw-picker-header'},h('strong',{ref:heading,tabIndex:-1},'选择本会话使用的知识库'),h('button',{type:'button',disabled:working,'aria-label':'关闭知识库选择器',onClick:()=>close()},'×')),
          loading?h('p',{role:'status'},'正在读取可见知识库…'):null,
          error?h('p',{role:'status'},error):null,
          intent?.question?h('button',{type:'button',disabled:working,onClick:restoreQuestion},'放回输入框作为问题'):null,
          h('div',{className:'kw-picker-list'},...shown.map(lib=>h('button',{type:'button',key:lib.id,'data-library-option':true,disabled:working||loading,onClick:()=>choose(lib.id)},lib.name,
            h('small',null,[projection.selectedLibraryId===lib.id?(projection.selectionOrigin==='workspace-default'?'来自工作区默认':'本会话已选'):null,
              projection.workspaceDefault===lib.id&&projection.selectionOrigin!=='workspace-default'?'工作区默认':null,
              libraries.filter(row=>row.name===lib.name).length>1?lib.id:null].filter(Boolean).join(' · ')))),
            projection?.selectedLibraryId?h('button',{type:'button','data-library-option':true,disabled:working||loading,onClick:()=>choose(null)},'清除本会话选库'):null),
          !loading&&!error&&libraries?.length===0?h('p',null,'当前工作区没有可见知识库。'):null,
          !loading&&error?h('button',{type:'button',disabled:working,onClick:refresh},'重试读取'):null,
          !loading&&libraries?.length===0?h('button',{type:'button',onClick:()=>{close();managementRuntime?.open();}},'添加知识库'):null):null);
    }

    const MINERU_STATUS={
      'not-started':'待解析',allocating:'正在申请上传',uploading:'正在上传',processing:'正在解析',
      cancelled:'已取消',paused:'已暂停，可继续检查原任务',retryable:'提交失败，可重试',
      'provider-failed':'MinerU 报告解析失败，可重新确认上传或导入已有结果',succeeded:'结果已就绪',
    };
    const MINERU_ERRORS={MINERU_TOKEN_REQUIRED:'请先在本机配置 MinerU Token。',
      MINERU_ARCHIVE_UNSAFE:'压缩包含不安全路径或条目。',MINERU_ARCHIVE_INVALID:'无法读取压缩包。',
      MINERU_MULTIPLE_DOCUMENTS:'请选择单份 PDF 的解析结果。',MINERU_RESULT_TOO_LARGE:'解析结果超出大小限制。',
      MINERU_RESULT_FORMAT:'请选择 MinerU ZIP 或 Markdown。',MINERU_RESULT_EMPTY:'结果没有可检索文字。',
      MINERU_IMPORT_PATH:'结果文件须在当前工作区内。',PDF_ORIGINAL_CHANGED:'原 PDF 已变化，请先检查更新。',
      MINERU_PLAN_INVALID:'上传清单已过期或已处理，请重新检查状态。'};
    function LegacyPdfEnhancement({sessionId,libraryId,onClose,onPreview,initialSelection=[],archiveOnly=false}) {
      const [files,setFiles]=React.useState([]),[ids,setIds]=React.useState(initialSelection),[ocr,setOcr]=React.useState(true),
        [archive,setArchive]=React.useState(''),[plan,setPlan]=React.useState(null),[job,setJob]=React.useState(null),
        [busy,setBusy]=React.useState(false),[notice,setNotice]=React.useState('');
      const refresh=React.useCallback(signal=>libraryRequest(sessionId,{libraryAction:'pdfFiles',libraryId,ocr},signal)
        .then(value=>{if(!signal?.aborted)setFiles(value.pdfs);})
        .catch(()=>{if(!signal?.aborted)setNotice('暂时无法读取解析状态。');}),[sessionId,libraryId,ocr]);
      React.useEffect(()=>{
        const controller=new AbortController(); refresh(controller.signal);
        const timer=setInterval(()=>refresh(controller.signal),4000);
        return ()=>{controller.abort();clearInterval(timer);};
      },[refresh]);
      const run=async (libraryAction,params={})=>{
        setBusy(true); setNotice('');
        try {return await libraryRequest(sessionId,{libraryAction,libraryId,...params});}
        catch(error){setNotice(MINERU_ERRORS[error.message]||'操作未完成，请检查原件、文件格式或任务状态。');return null;}
        finally{setBusy(false);}
      };
      const ready=ids.length>0&&ids.every(id=>files.some(v=>v.id===id&&v.state==='succeeded'));
      const heading=archiveOnly?'导入本地解析结果':'增强解析 PDF';
      return h('div',{role:'dialog','aria-label':heading,className:'kw-settings'},
        h('div',{className:'kw-heading'},h('strong',null,heading),h('button',{type:'button',disabled:busy,onClick:onClose},'返回')),
        archiveOnly?h('p',null,'请选择对应的一份 PDF，并填写工作区内的 MinerU ZIP 或 Markdown 文件。预览只读取本地结果。'):null,
        h('label',null,h('input',{type:'checkbox',checked:ocr,disabled:busy||!!plan,onChange:e=>setOcr(e.target.checked)}),'对扫描页使用 OCR；导入时标记带 OCR 的结果'),
        h('ul',null,...files.map(file=>h('li',{key:file.id},h('label',null,h('input',{type:'checkbox',checked:ids.includes(file.id),disabled:busy||!!plan||file.bytes===null||(!ids.includes(file.id)&&ids.length>=8),
          onChange:e=>setIds(v=>e.target.checked?(archiveOnly?[file.id]:[...v,file.id]):v.filter(id=>id!==file.id))}),file.name+' · '+(file.bytes===null?'文件不可用':file.bytes+' 字节')+' · '+(file.enhancementApplied||file.applied?'当前库已有增强结果':file.state==='succeeded'?'解析完成 · 待入库':MINERU_STATUS[file.state]||'状态未知'))))),
        !files.length?h('p',null,'此库没有已登记的 PDF。'):null,
        h('label',null,'本地 MinerU 结果路径（ZIP 或 Markdown）',h('input',{value:archive,maxLength:512,disabled:busy||!!plan,onChange:e=>setArchive(e.target.value)})),
        h('button',{type:'button',disabled:busy||!!plan||ids.length!==1||!archive.trim(),onClick:async()=>{const value=await run('mineruImport',{documentIds:ids,ocr,archivePath:archive.trim()});if(value)onPreview(value);}},'导入已有 MinerU 结果'),
        archiveOnly?null:h('button',{type:'button',disabled:busy||!!plan||!ids.length,onClick:async()=>{const value=await run('mineruPlan',{documentIds:ids,ocr});if(value)setPlan(value);}},'使用 MinerU 云端精准解析'),
        archiveOnly?null:h('button',{type:'button',disabled:busy||!!plan||!ready,onClick:async()=>{const value=await run('mineruApply',{documentIds:ids,ocr});if(value)onPreview(value);}},'检查增强结果并更新知识库'),
        plan?h('section',{'aria-label':'确认 MinerU 上传'},h('p',null,plan.uploadCount?'这些 PDF 将整份发送给 MinerU。共 '+plan.uploadCount+' 份，'+plan.uploadBytes+' 字节。':'所选文件已有缓存或已有上传任务，本次只读取缓存或检查原任务。'),
          h('ul',null,...plan.files.map(file=>h('li',{key:file.name},file.name+' · '+file.bytes+' 字节 · '+({upload:'整份上传',resume:'检查原任务',cached:'复用缓存'})[file.action]))),
          !plan.tokenConfigured&&plan.files.some(file=>file.action!=='cached')?h('p',null,'请先把个人 Token 写入本机实例 data/mineru-token.txt。'):null,
          h('button',{type:'button',disabled:busy||!plan.tokenConfigured,onClick:async()=>{const value=await run('mineruStart',{planId:plan.planId,uploadConsent:true});if(value){setJob(plan.planId);setPlan(null);refresh();}}},plan.uploadCount?'确认整份上传':'继续检查任务'),
          h('button',{type:'button',disabled:busy,onClick:async()=>{const value=await run('mineruCancel',{planId:plan.planId});if(value){setPlan(null);setNotice('已取消，保留本地知识库。');}}},'取消上传')):null,
        job?h('button',{type:'button',disabled:busy,onClick:async()=>{const value=await run('mineruCancel',{planId:job});if(value){setJob(null);setNotice('已停止后续上传和查询。已发送的文件由 MinerU 处理，本地知识库保留。');}}},'停止后续上传'):null,
        h('p',{role:'status'},notice));
    }

    const PDF_PROVIDERS={
      'mineru-cloud':'MinerU 云端精准解析','dsh-pdf-mineru':'导入 MinerU PDF 阅读的结果',
      'official-mineru-mcp':'官方 MinerU MCP','local-mineru':'本地 MinerU',
    };
    const PROVIDER_ERRORS={...MINERU_ERRORS,
      MINERU_PROVIDER_NOT_CONFIGURED:'尚未配置此解析方式。请按使用指南设置本机 mineru-providers.json。',
      MINERU_PROVIDER_CONFIG_INVALID:'本机解析配置无效。请检查服务地址和选项。',
      MINERU_PROVIDER_UNAVAILABLE:'解析服务未就绪。启动服务后可重新检查。',
      MINERU_PROVIDER_INCOMPATIBLE:'解析服务版本或接口与当前适配器不兼容。',
      MINERU_LOCAL_MODEL_UNAVAILABLE:'服务尚未提供选定档位。请确认模型已准备好。',
      MINERU_DSH_PLUGIN_UNAVAILABLE:'找不到已配置的「MinerU PDF 阅读」。请检查该插件是否已安装。',
      MINERU_DSH_RESULT_REQUIRED:'使用手工缓存键时，请只选一份 PDF，并填写完整的 64 位缓存键。',
      MINERU_DSH_RESULT_UNAVAILABLE:'未找到该缓存结果。请在「MinerU PDF 阅读」中核对解析记录和缓存键。',
      MINERU_DSH_ORIGINAL_MISMATCH:'缓存记录的原件与所选 PDF 不一致。请核对版本。',
      MINERU_DSH_SESSION_RESULT_MISSING:'尚未找到与所选 PDF 版本匹配的结构化解析结果。',
      MINERU_MCP_TOOL_MISSING:'官方 MCP 没有公开 parse_documents 工具。',
      MINERU_MCP_SCHEMA_INCOMPATIBLE:'MCP 工具的输入格式不兼容。',
      MINERU_MCP_INPUT_LIMIT:'文件超出当前 MCP 模式的大小或页数上限。',
      MINERU_MCP_PROTOCOL:'MCP 响应未能核验。请检查服务版本及原任务。',
      MINERU_PROVIDER_REFUSED:'解析器拒绝或报告任务失败。请检查所选档位和服务状态。',
      MINERU_AUTHENTICATION_FAILED:'MinerU 拒绝了当前 Token。请更新凭据后查看原任务或重新预览。',
      MINERU_ARCHIVE_DOWNLOAD_FAILED:'结果包未能下载。可继续取回原任务的结果。',
      MINERU_CREDENTIAL_UNAVAILABLE:'当前宿主无法访问凭据设置。',
      MINERU_CREDENTIAL_INVALID:'请粘贴完整的 MinerU Token。',
      MINERU_CREDENTIAL_NOT_SAVED:'Token 未保存，请检查 DSH 凭据设置。',
      MINERU_PROVIDER_CHANGED:'服务配置、接口或已选结果发生变化。请重新预览。',
      MINERU_RESULT_INVALID:'结果无法核验。现有知识库保留。',
      MINERU_RESULT_ORIGINAL_MISMATCH:'归档所附 PDF 的页面与本地原件不一致，本次结果未纳入知识库。',
      MINERU_DESTINATION_INVALID:'服务返回了计划之外的传输地址。请检查本机服务配置。',
      MINERU_SUBMISSION_UNKNOWN:'服务是否受理尚未确认。本插件不会自动重传。',
      MINERU_JOB_INVALID:'任务不在本会话范围内。',
      MINERU_RESULT_NOT_READY:'所选任务尚无可应用的完整结果。',
    };
    const PROVIDER_STATES={queued:'排队中',submitting:'提交中',uploading:'传输中',processing:'解析中',downloading:'下载结果包',validating:'校验中',
      succeeded:'已校验',waiting:'等待结果',failed:'失败','verification-failed':'结果校验未通过',interrupted:'本地等待已中断',cancelled:'已取消（尚未提交）',
      'cancelled-remote':'解析端已确认取消','stopped-local':'已停止本地等待，解析端状态未知','submission-unknown':'解析端是否受理尚未确认'};
    const PLAN_ACTIONS={cached:'复用已校验结果',import:'导入已有结果',submit:'提交整份 PDF',resume:'查看原任务',unknown:'受理状态未知'};
    const pdfResultStatus=row=>row.applied?'已入库':row.state==='succeeded'?'解析完成 · 待入库':PROVIDER_STATES[row.state]||'状态未确认';
    const PDF_ACTIVITY={
      'token-expired':'本对话上次解析返回 Token 过期。凭据可在「插件 → MinerU PDF 阅读 → 服务与解析」更新。更新后可重新解析所需 PDF。',
      'auth-failed':'本对话的 MinerU 解析认证失败。请到「插件 → MinerU PDF 阅读 → 服务与解析」检查当前服务的凭据。',
      'archive-download-failed':'本对话的 MinerU 任务在下载结果包时失败。知识库尚未收到这次解析的结果。已下载的 ZIP 可以从下面的入口导入。',
      failed:'本对话最近一次结构化解析失败。请查看「MinerU PDF 阅读」的工具或后台任务记录。',
      running:'本对话已有 MinerU 后台任务在运行。请等任务完成。',
      'collect-result':'本对话的 MinerU 后台任务已完成。请在本对话用「MinerU PDF 阅读」读取同一份 PDF 的解析结果，再预览导入。',
      ready:'本对话有结构化读取记录。预览时将逐份核对所选 PDF。',
      none:'本对话暂无结构化解析记录。请在本对话用「MinerU PDF 阅读」解析所需 PDF。',
    };

    function PdfEnhancement({sessionId,libraryId,onClose,onPreview,initialDocument}) {
      const [legacy,setLegacy]=React.useState(false),[provider,setProvider]=React.useState('mineru-cloud');
      const [probe,setProbe]=React.useState(null),[files,setFiles]=React.useState([]),[selected,setSelected]=React.useState(initialDocument?[initialDocument]:[]);
      const [options,setOptions]=React.useState({ocr:true,resultKey:''}),[plan,setPlan]=React.useState(null);
      const [jobs,setJobs]=React.useState([]),[busy,setBusy]=React.useState(false),[notice,setNotice]=React.useState('');
      const [unmatched,setUnmatched]=React.useState(null);
      const [token,setToken]=React.useState('');
      const mounted=React.useRef(false);
      React.useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;};},[]);
      const dsh=provider==='dsh-pdf-mineru',manualKey=dsh?options.resultKey.trim():'';
      const cloud=provider==='mineru-cloud';
      const alreadyApplied=plan?.files.length>0&&plan.files.every(file=>file.applied);
      const appliedInPlan=plan?.files.filter(file=>file.applied).length||0;
      const needsToken=plan?.providerId==='mineru-cloud'&&plan.files.some(file=>file.action!=='cached');
      const validKey=!manualKey||(/^[a-f0-9]{64}$/.test(manualKey)&&selected.length===1);
      const jobFiles=jobs.flatMap(job=>job.files);
      const appliedNames=new Set(jobFiles.filter(row=>row.applied).map(row=>row.name));
      const parsedNames=new Set(jobFiles.filter(row=>row.currentOriginal&&row.state==='succeeded').map(row=>row.name));
      const selectionState=file=>file.enhancementApplied||appliedNames.has(file.name)?'applied':
        file.state==='succeeded'||parsedNames.has(file.name)?'parsed':null;
      const selectedFiles=files.filter(file=>selected.includes(file.id));
      const selectedApplied=selectedFiles.filter(file=>selectionState(file)==='applied').length;
      const selectedParsed=selectedFiles.filter(file=>selectionState(file)==='parsed').length;
      const call=(action,fields={},signal)=>libraryRequest(sessionId,{libraryAction:action,libraryId,...fields},signal);
      const showError=error=>setNotice(PROVIDER_ERRORS[error?.message]||'操作未完成。请检查服务状态后重试。');
      React.useEffect(()=>{
        const controller=new AbortController();
        call('pdfFiles',{ocr:options.ocr},controller.signal).then(v=>{if(!controller.signal.aborted){
          setFiles(v.pdfs);setSelected(ids=>ids.filter(id=>v.pdfs.some(file=>file.id===id&&file.bytes!==null)));
        }})
          .catch(error=>{if(!controller.signal.aborted)showError(error);});
        return ()=>controller.abort();
      },[sessionId,libraryId,options.ocr]);
      React.useEffect(()=>{
        const controller=new AbortController();let timer;
        const refresh=async()=>{
          try{const value=await call('providerStatus',{},controller.signal);if(!controller.signal.aborted)setJobs(value.jobs);}catch{}
          if(!controller.signal.aborted)timer=setTimeout(refresh,1100);
        };
        if(!legacy)refresh();
        return ()=>{controller.abort();clearTimeout(timer);};
      },[sessionId,libraryId,legacy]);
      React.useEffect(()=>{
        const controller=new AbortController();
        if(!legacy)call('providerProbe',{providerId:provider},controller.signal).then(v=>{if(!controller.signal.aborted)setProbe(v);})
          .catch(error=>{if(!controller.signal.aborted)showError(error);});
        return ()=>controller.abort();
      },[sessionId,libraryId,provider,legacy]);
      const run=async(action,fields,onSuccess)=>{
        setBusy(true);setNotice('正在处理…');
        try{const value=await call(action,fields);if(mounted.current){setNotice('');onSuccess(value);}}
        catch(error){if(mounted.current)showError(error);}finally{if(mounted.current)setBusy(false);}
      };
      const dropPlan=()=>{
        if(plan)call('providerCancel',{planId:plan.planId}).catch(()=>{});
        setPlan(null);
      };
      const prepared=()=>{
        setUnmatched(null);
        return run('providerPlan',{providerId:provider,documentIds:selected,ocr:options.ocr,
          ...(manualKey?{resultKey:manualKey}: {})},value=>{
            if(value.sessionActivity)setProbe(v=>({...v,sessionActivity:value.sessionActivity}));
            setUnmatched(value.missingFiles?.length?value:null);
            if(value.planId)setPlan(value);
          });
      };
      const localInference=probe?.inference==='local-reported'?'本机服务报告使用本地推理。':probe?.inference==='remote'?'本机服务配置了远端推理。':'本机服务是否转发推理尚未确认。';
      const chooseProvider=id=>{
        dropPlan();setProbe(null);setUnmatched(null);setNotice('');setToken('');setProvider(id);setOptions(v=>({...v,resultKey:''}));
      };
      if(legacy)return h(LegacyPdfEnhancement,{sessionId,libraryId,onClose:()=>setLegacy(false),onPreview,
        archiveOnly:legacy==='archive',initialSelection:selected.length===1?selected:[]});
      return h('div',{role:'dialog','aria-label':'增强解析 PDF',className:'kw-settings'},
        h('div',{className:'kw-heading'},h('strong',null,'增强解析 PDF'),h('button',{type:'button',disabled:busy,onClick:()=>{dropPlan();onClose();}},'关闭')),
        h('fieldset',{className:'kw-provider-choices',disabled:busy},h('legend',null,'解析方式'),
          ...Object.entries(PDF_PROVIDERS).map(([id,label])=>h('label',{key:id,className:id===provider?'kw-provider-selected':undefined},
            h('input',{type:'radio',name:'kw-provider-'+sessionId+'-'+libraryId,checked:id===provider,onChange:()=>chooseProvider(id)}),label))),
        !probe?h('p',{className:'kw-pdf-meta'},dsh?'从已解析的结果中匹配原件，导入时无需上传。':
          provider==='local-mineru'?'检查本机服务和推理去向后，再查看提交清单。':'确认清单后才会向 MinerU 提交整份 PDF。'):null,
        h('button',{type:'button',disabled:busy,onClick:()=>run('providerProbe',{providerId:provider},setProbe)},cloud?'检查配置':'检查可用性'),
        probe&&!probe.available?h('p',{role:'status'},PROVIDER_ERRORS[probe.code]||'当前不可用。'):null,
        probe?.available?h('p',null,dsh?'已识别「MinerU PDF 阅读」。这里从本对话导入已有解析结果。':
          cloud?'勾选 PDF 后查看处理清单。需要上传时，确认后才会发送给 MinerU。':
            provider==='official-mineru-mcp'?'将通过本机 MCP 服务发送整份 PDF 至 MinerU（mineru.net）。':`文件将提交到 ${probe.destination}。${localInference}`):null,
        cloud&&probe?.available?h('details',{open:!probe.tokenConfigured},h('summary',null,probe.tokenConfigured?'MinerU Token 已配置':'配置 MinerU Token'),
          probe.canSaveToken?h('div',null,
            h('label',null,'知识库 MinerU Token',h('input',{type:'password','aria-label':'知识库 MinerU Token',autoComplete:'off',
              maxLength:2048,value:token,disabled:busy,onChange:e=>setToken(e.target.value)})),
            h('button',{type:'button',disabled:busy||!token.trim(),onClick:()=>{
              const value=token.trim();
              setToken('');
              run('providerCloudCredential',{token:value},updated=>{setProbe(updated);setNotice('Token 已保存。');});
            }},'保存 Token')):h('p',null,'此宿主的凭据存储不可写，可通过本机知识库服务配置 Token。')):null,
        probe?.available?h('details',null,h('summary',null,'接口与产物'),h('p',null,'适配器 '+probe.adapterVersion+
          (probe.serviceVersion?' · 服务接口 '+probe.serviceVersion:'')+(probe.parserVersion?' · 解析器版本 '+probe.parserVersion:'')),
          h('p',null,Object.entries({text:'正文',pages:'页码',images:'图片',regions:'区域坐标'}).map(([k,label])=>label+' '+({supported:'支持',conditional:'以校验结果为准',unavailable:'不支持'})[probe.capabilities[k]]).join(' · '))):null,
        dsh&&probe?.available&&probe.sessionActivity?h('div',{role:'status'},
          h('p',null,PDF_ACTIVITY[probe.sessionActivity.state]),
          probe.sessionActivity.localPages>0?h('p',null,`本对话查看原页 ${probe.sessionActivity.localPages} 次。原页查看不会生成增强解析结果。`):null):null,
        dsh?null:h('label',null,
          h('input',{type:'checkbox',checked:options.ocr,disabled:busy||!!plan,onChange:e=>setOptions(v=>({...v,ocr:e.target.checked}))}),'尝试识别扫描页'),
        h('p',{role:'status'},`已选 ${selected.length} 份，每批最多 8 份。`),
        h('div',{'aria-live':'polite'},!plan&&(selectedApplied||selectedParsed)?h('p',{className:'kw-pdf-success'},
          [selectedApplied?`${selectedApplied} 份已入库，遇到相同结果会跳过。`:null,
           selectedParsed?`${selectedParsed} 份已解析、待入库。匹配当前设置时可复用结果。`:null].filter(Boolean).join(' ')):null),
        h('button',{type:'button',disabled:busy||!!plan||!probe?.available||!selected.length||!validKey,onClick:prepared},dsh?'预览导入':cloud?'查看处理清单':'预览解析计划'),
        dsh?h('details',null,h('summary',null,'高级 · 手工导入单份结果'),
          h('label',null,'结果缓存键（64 位，可留空）',h('input',{'aria-label':'结果缓存键',maxLength:64,value:options.resultKey,disabled:busy||!!plan,
            onChange:e=>{setUnmatched(null);setOptions(v=>({...v,resultKey:e.target.value}));}})),
          !validKey?h('p',null,PROVIDER_ERRORS.MINERU_DSH_RESULT_REQUIRED):null):null,
        h('button',{type:'button',disabled:busy||!!plan,onClick:()=>setLegacy('archive')},'导入本地结果包'),
        h('details',null,h('summary',null,'兼容入口'),
          h('button',{type:'button',disabled:busy||!!plan,onClick:()=>setLegacy('cloud')},'查看旧版云端任务')),
        plan?h('section',{'aria-label':'解析计划',className:'kw-pdf-plan'},h('p',{role:'status',className:alreadyApplied?'kw-pdf-success':undefined},
          alreadyApplied?`所选 ${plan.files.length} 份 PDF 的增强结果已在当前知识库中，可直接查询。无需上传或再次入库。`:plan.uploadCount?
            `提交 ${plan.uploadCount} 份整份 PDF（${plan.uploadBytes} 字节）至 ${plan.provider.destination}。`:'复用现有资料或查看原任务，上传 0 份。'),
          !alreadyApplied&&appliedInPlan?h('p',null,`其中 ${appliedInPlan} 份的相同结果已入库，将沿用现有结果。`):null,
          h('ul',null,...plan.files.map(f=>h('li',{key:f.name},f.name+' · '+f.pages+' 页 · '+f.bytes+' 字节 · '+
            (f.applied?'已入库':f.action==='cached'?'已解析 · 复用结果，待入库':PLAN_ACTIONS[f.action])))),
          !plan.startAvailable?h('p',null,'已有提交的受理状态不明，请核对原任务。本插件不会自动重传。'):null,
          needsToken&&!probe?.tokenConfigured?h('p',null,'请先配置 MinerU Token。'):null,
          alreadyApplied?h('button',{type:'button',className:'kw-primary',disabled:busy,onClick:dropPlan},'完成'):
          h('button',{type:'button',className:'kw-primary',disabled:busy||!plan.startAvailable||(needsToken&&!probe?.tokenConfigured),
            onClick:()=>run('providerStart',{planId:plan.planId,providerId:plan.providerId,uploadConsent:true},()=>{
              setPlan(null);setNotice('任务已登记。可以关闭面板，之后回到本会话查看结果。');
            })},plan.uploadCount?(cloud?'确认上传并解析':'确认提交整份 PDF'):'确认开始处理'),
          !alreadyApplied?h('button',{type:'button',disabled:busy,onClick:dropPlan},'取消预览'):null):null,
        h('p',{role:'status'},notice),
        unmatched?h('section',{'aria-label':'解析结果匹配'},
          h('p',{role:'status'},unmatched.matchedFiles.length?
            `已匹配 ${unmatched.matchedFiles.length} 份，以下 ${unmatched.missingFiles.length} 份暂无结果。`:
            `所选 ${unmatched.missingFiles.length} 份 PDF 暂无可导入结果。预览只查找已有结果。`),
          unmatched.matchedFiles.length?h('button',{type:'button',disabled:busy,onClick:()=>{
            setSelected(files.filter(file=>unmatched.matchedFiles.includes(file.name)).map(file=>file.id));setUnmatched(null);
          }},'只保留已匹配的 PDF'):null,
          h('ul',null,...unmatched.missingFiles.map(name=>h('li',{key:name},name)))):null,
        !plan&&files.length?h('section',{className:'kw-pdf-selection','aria-label':'选择 PDF'},h('strong',null,'选择 PDF'),
          h('ul',{className:'kw-pdf-files'},...files.map(file=>{
            const state=selectionState(file);
            return h('li',{key:file.id},h('label',{className:'kw-pdf-file'},
              h('span',null,h('input',{type:'checkbox',disabled:busy||file.bytes===null||selected.length>=8&&!selected.includes(file.id),
                checked:selected.includes(file.id),onChange:e=>{setUnmatched(null);setSelected(prev=>e.target.checked?[...prev,file.id].slice(0,8):prev.filter(id=>id!==file.id));}}),file.name),
              file.bytes===null?h('span',{className:'kw-pdf-state'},'文件不可用'):
                state?h('span',{className:state==='applied'?'kw-pdf-badge':'kw-pdf-state'},state==='applied'?'已入库':'已解析 · 待入库'):null));
          }))):null,
        ...jobs.map(job=>{
          const applied=job.files.filter(row=>row.applied).length;
          const reused=job.files.filter(row=>row.reusedResult).length;
          const allApplied=applied===job.files.length&&applied>0;
          return h('section',{key:job.jobId,'aria-label':'解析任务',className:'kw-pdf-task'},
            h('div',{className:'kw-heading'},h('strong',null,PDF_PROVIDERS[job.providerId]),
              h('small',{className:allApplied?'kw-pdf-badge':undefined},allApplied?`${applied}/${job.files.length} 份已入库`:
                job.running?'处理中':job.ready?'解析完成 · 待入库':applied?`${applied}/${job.files.length} 份已入库`:'查看各文件状态')),
            reused?h('p',{className:'kw-pdf-meta'},`本批复用 ${reused} 份已校验结果。`):null,
            h('ul',{className:'kw-pdf-files'},...job.files.map(row=>h('li',{key:row.name},
              h('div',{className:'kw-pdf-file'},h('span',null,row.name),h('span',{className:row.applied?'kw-pdf-badge':'kw-pdf-state'},pdfResultStatus(row))),
              row.resumeAvailable||(!row.applied&&row.code)?h('small',null,
                row.resumeAvailable?'可用相同方式重新预览并查看原任务。':null,
                !row.applied&&row.code?PROVIDER_ERRORS[row.code]||'请检查任务详情。':null):null))),
            h('div',{className:'kw-actions'},
              job.running?h('button',{type:'button',disabled:busy||job.cancelRequested,onClick:()=>run('providerCancel',{jobId:job.jobId},()=>setNotice('已请求停止等待。'))},job.cancelRequested?'已请求停止':'停止任务'):null,
              job.ready&&!allApplied?h('button',{type:'button',className:'kw-primary',disabled:busy,onClick:()=>run('providerPreview',{jobId:job.jobId},onPreview)},'查看结果并入库'):null),
            h('details',{className:'kw-pdf-details'},h('summary',null,'任务详情'),
              allApplied?h('p',{className:'kw-pdf-success'},`${applied} 份 PDF 的增强结果已入库，可直接查询。`):null,
              reused?h('p',null,reused===job.files.length?'本批全部复用已有结果，未上传 PDF。':`其中 ${reused} 份复用已有结果，无需上传。`):null,
              ...job.files.filter(row=>row.applied&&row.code).map(row=>h('p',{key:row.name,className:'kw-pdf-meta'},row.name+' · 早期尝试：'+(PROVIDER_ERRORS[row.code]||row.code))),
              h('details',{className:'kw-pdf-details'},h('summary',null,'技术记录'),h('p',null,'本地任务编号 ',h('code',null,job.jobId)),
                ...job.files.map(row=>h('div',{key:row.name},h('p',null,row.name),
                  row.taskId?h('small',null,'解析服务任务编号 ',h('code',null,row.taskId)):null,
                  row.parserVersion?h('small',null,'解析器版本 '+row.parserVersion):null)),
                job.files.every(row=>!row.parserVersion)?h('small',null,'服务未报告解析器版本。'):null)));
        }));
    }

    function LibraryControls(props) {
      const [wizard,setWizard]=React.useState(false),[folder,setFolder]=React.useState(''),[name,setName]=React.useState(''),
        [preview,setPreview]=React.useState(null),[consent,setConsent]=React.useState(false),[working,setWorking]=React.useState(false),
        [notice,setNotice]=React.useState(''),[remove,setRemove]=React.useState(false),[errorCode,setErrorCode]=React.useState(''),
        [browser,setBrowser]=React.useState(null),[enhance,setEnhance]=React.useState(!!props.target?.documentId),[receipt,setReceipt]=React.useState(null);
      const [managedLibrary,setManagedLibrary]=React.useState(props.target?.libraryId||''),[enhanceDocument,setEnhanceDocument]=React.useState(props.target?.documentId||null);
      const [inventory,setInventory]=React.useState(null),[documentFilter,setDocumentFilter]=React.useState(''),[inventoryRevision,setInventoryRevision]=React.useState(0);
      const epoch=React.useRef(0), opener=React.useRef(null), receiptHeading=React.useRef(null);
      React.useEffect(()=>()=>{epoch.current++;},[props.sessionId]);
      React.useEffect(()=>{if(receipt)receiptHeading.current?.focus();},[receipt?.libraryId]);
      const action=async value=>{
        const own=epoch.current;setWorking(true);setErrorCode('');setNotice('正在处理…');
        try {
          const v=await libraryRequest(props.sessionId,value);if(own!==epoch.current)return null;
          if(Array.isArray(v.libraries))props.onProjection(v);
          setNotice(v.code==='WORKSPACE_DEFAULT_CHANGED'?(v.selectionPersisted===false?'默认仅在本次宿主运行中保留，未写入磁盘。':'默认已保存，仅影响之后新建的会话；当前会话不变。'):v.code==='SESSION_LIBRARY_CHANGED'?'已切换，仅影响后续调用；在途查询和历史来源保持原库。':'');
          return v;
        } catch(error) {if(own===epoch.current){const code=Object.hasOwn(LIBRARY_ERRORS,error.message)?error.message:'LIBRARY_ACTION_FAILED';setErrorCode(code);setNotice(LIBRARY_ERRORS[code]||'操作未完成，请检查服务状态和预检结果。');}return null;}
        finally{if(own===epoch.current)setWorking(false);}
      };
      const close=async()=>{
        if(working)return;
        const own=epoch.current;
        if(preview)await action({libraryAction:'cancel',previewId:preview.previewId});
        if(own!==epoch.current)return;
        setWizard(false);setPreview(null);setConsent(false);setBrowser(null);opener.current?.focus();
      };
      const browse=async root=>{const result=await action({libraryAction:'folders',...(root?{root}:{})});if(result)setBrowser(result);};
      const begin=()=>{setWizard(true);setPreview(null);setConsent(false);setNotice('');browse();};
      const refreshPublished=async published=>{
        const own=epoch.current;
        let refreshFailed=false;
        try{
          const value=await libraryRequest(props.sessionId,{libraryAction:'refresh'});
          if(!Array.isArray(value.libraries))throw Error('LIBRARY_ACTION_FAILED');
          if(own===epoch.current)props.onProjection(value);
        }catch{refreshFailed=true;}
        if(own===epoch.current)setReceipt(current=>current===published&&refreshFailed!==!!published.refreshFailed?{...current,refreshFailed}:current);
      };
      const publish=async()=>{
        const value=await action({libraryAction:'publish',previewId:preview.previewId,consent:true});
        if(!value)return;
        const unchanged=value.code==='LIBRARY_ENHANCEMENTS_UNCHANGED';
        if(!unchanged&&value.code!=='LIBRARY_PUBLISHED'){setNotice('尚未收到入库确认，请检查知识库状态。');return;}
        const published={...value,name:preview.name,enhancedFiles:value.enhancedFiles||[],alreadyEnhancedFiles:value.alreadyEnhancedFiles||[],unchanged};
        setWizard(false);setPreview(null);setConsent(false);setReceipt(published);
        if(props.management)setManagedLibrary(value.libraryId);
        setInventoryRevision(v=>v+1);
        await refreshPublished(published);
      };
      const selected=(props.management?managedLibrary:props.state?.selectedLibraryId)||'';
      const available=Array.isArray(props.state?.libraries)?props.state.libraries:[];
      const library=available.find(v=>v.id===selected);
      React.useEffect(()=>{
        if(!props.management||!selected||props.state?.service!=='ready')return;
        const controller=new AbortController();setInventory(null);setDocumentFilter('');
        libraryRequest(props.sessionId,{libraryAction:'inventory',libraryId:selected},controller.signal).then(value=>{
          if(!controller.signal.aborted)setInventory({libraryId:selected,documents:value.documents});
        }).catch(()=>{if(!controller.signal.aborted)setInventory({libraryId:selected,documents:null});});
        return()=>controller.abort();
      },[props.management,props.sessionId,selected,props.state?.service,inventoryRevision]);
      const openEnhance=documentId=>{setEnhanceDocument(documentId||null);setEnhance(true);};
      const alreadyEnhanced=preview?.alreadyEnhancedFiles||[];
      const enhancementPreview=!!(preview?.enhancedFiles?.length||alreadyEnhanced.length);
      const unchanged=preview?.unchangedEnhancements===true;
      const receiptFiles=receipt?.unchanged?receipt.alreadyEnhancedFiles:receipt?.enhancedFiles||[];
      const feedback=h(React.Fragment,null,h('p',{role:'status'},notice),errorCode?h('details',null,h('summary',null,'技术详情'),h('code',null,errorCode)):null);
      const openLibrary=id=>{setManagedLibrary(id);setNotice('');};
      const updateLibrary=async entry=>{
        const v=await action({libraryAction:'preview',libraryId:entry.id});
        if(v){openLibrary(entry.id);setWizard(true);setPreview(v);setConsent(false);}
      };
      const menu=entry=>h('details',{className:'kw-library-menu'},h('summary',{'aria-label':entry.name+'的管理操作'},'···'),
        h('div',null,
          h('button',{type:'button',disabled:working,onClick:()=>action({libraryAction:'default',libraryId:entry.id})},'设为工作区默认'),
          entry.id===props.state?.workspaceDefault?h('button',{type:'button',disabled:working,onClick:()=>action({libraryAction:'default',libraryId:null})},'清除默认'):null,
          h('button',{type:'button',disabled:working||!entry.updateAvailable,onClick:()=>updateLibrary(entry)},'检查更新'),
          h('button',{type:'button',disabled:working,onClick:()=>{openLibrary(entry.id);setRemove(true);}},'移除登记')));
      return h('section',{className:'kw-library'},
        props.management?h(React.Fragment,null,
          h('div',{className:'kw-directory-head kw-heading'},h('h3',null,'当前工作区的知识库'),
            h('button',{type:'button',className:'kw-primary',ref:opener,disabled:working||!Array.isArray(props.state?.libraries)||props.state?.libraryControlUnavailable,onClick:begin},'＋ 添加文件夹')),
          available.length?h('div',{className:'kw-library-directory'},
            h('div',{className:'kw-library-labels'},h('span',null,'知识库名称'),h('span',null,'可检索'),h('span',null,'目录更新'),h('span',null)),
            h('ul',null,...available.map(v=>h('li',{key:v.id,className:v.id===selected?'kw-library-selected':undefined},
              h('button',{type:'button',disabled:working,'aria-pressed':v.id===selected,onClick:()=>{openLibrary(v.id);setRemove(false);}},
                h('strong',null,v.name),v.id===props.state?.workspaceDefault?h('small',null,'工作区默认'):null),
              h('span',null,Number.isSafeInteger(v.documents)?v.documents+' 篇':'—'),
              h('span',null,typeof v.catalogueUpdated==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(v.catalogueUpdated)?v.catalogueUpdated:'—'),menu(v))))):null,
          library?h('div',{className:'kw-heading kw-directory-detail'},h('h3',null,library.name),h('button',{type:'button',disabled:working||!library.updateAvailable,onClick:()=>updateLibrary(library)},'检查更新')):null):
        h('label',null,'当前会话知识库',h('select',{'aria-label':'当前会话知识库',value:selected,disabled:working||!props.state||props.state.libraryControlUnavailable,
          onChange:e=>action({libraryAction:'select',libraryId:e.target.value||null})},
          h('option',{value:''},'未限定 · 按工作区可见范围'),
          selected&&!available.some(v=>v.id===selected)?h('option',{value:selected},'所选库不可用，请检查工作区或配置'):null,
          ...available.map(v=>h('option',{key:v.id,value:v.id},v.name+' · '+(v.documents===null?'数量未知':v.documents+' 篇')+(v.state==='ready'?'':' · 待检查'))))),
        props.state?.selectionUnavailable?h('p',{role:'alert'},'所选库目前不可见，未自动选择其他库。'):null,
        props.state?.selectionPersisted===false?h('p',null,'选择仅在本次宿主运行中保留；配置 tokenFile 后才能持久化。'):null,
        !props.management?h('small',null,'工作区默认：'+(available.find(v=>v.id===props.state?.workspaceDefault)?.name || (props.state?.workspaceDefault?'当前不可用':'未设置'))):null,
        Array.isArray(props.state?.libraries)&&!available.length&&!props.state?.libraryControlUnavailable?h('p',null,'尚无可见知识库。添加文件夹不会改动原件；选择工作区并不等于已建库。'):null,
        props.management?library?.updateAvailable?h('div',{className:'kw-actions'},h('button',{type:'button',disabled:working||wizard,onClick:()=>openEnhance(null)},'批量增强解析')):null:
        h('div',{className:'kw-actions'},h('button',{type:'button',className:'kw-primary',ref:opener,disabled:working||!Array.isArray(props.state?.libraries)||props.state?.libraryControlUnavailable,onClick:begin},'添加知识库'),
          h(React.Fragment,null,
          h('button',{type:'button',disabled:working||!selected,onClick:()=>action({libraryAction:'default',libraryId:selected})},'设为工作区默认'),
          props.state?.workspaceDefault&&(!props.management||props.state.workspaceDefault===selected)?h('button',{type:'button',disabled:working,onClick:()=>action({libraryAction:'default',libraryId:null})},'清除默认'):null,
          h('button',{type:'button',disabled:working||!library?.updateAvailable,onClick:async()=>{const v=await action({libraryAction:'preview',libraryId:selected});if(v){setWizard(true);setPreview(v);setConsent(false);}}},props.management?'添加或更新文档':'检查更新'),h('button',{type:'button',disabled:working||!selected,onClick:()=>setRemove(true)},'移除登记'),
          h('button',{type:'button',disabled:working||wizard||!library?.updateAvailable,onClick:()=>openEnhance(null)},'增强解析 PDF'))),
        remove?h('div',{role:'alert'},'将注销「'+(library?.name||'所选知识库')+'」。保留原件与衍生版本，其他会话的所选库将显示不可用。',h('button',{type:'button',disabled:working,onClick:async()=>{const v=await action({libraryAction:'remove',libraryId:selected,consent:true});if(v){setRemove(false);setManagedLibrary('');}}},'确认注销'),h('button',{type:'button',disabled:working,onClick:()=>setRemove(false)},'取消')):null,
        props.management&&library&&props.state?.service==='ready'?h(LibraryInventory,{key:selected,inventory:inventory?.libraryId===selected?inventory:null,filter:documentFilter,onFilter:setDocumentFilter,onEnhance:openEnhance}):null,
        receipt?h('div',{role:'dialog','aria-label':'知识库入库结果',className:'kw-settings kw-pdf-review',onKeyDown:e=>{if(e.key==='Escape')setReceipt(null);}},
          h('div',{className:'kw-pdf-success',role:'status'},
            h('h3',{tabIndex:-1,ref:receiptHeading},receipt.unchanged?'无需再次入库':receipt.enhancedFiles.length?'增强结果已入库':'知识库已就绪'),
            h('p',null,receipt.unchanged?`${receiptFiles.length} 份 PDF 的相同结果已在「${receipt.name}」中。`:
              receipt.enhancedFiles.length?`${receipt.enhancedFiles.length} 份 PDF 的增强结果已写入「${receipt.name}」，现在可以发起查询。`:
              `「${receipt.name}」已发布，共 ${receipt.documents} 篇。可在右栏顶部选择用于本会话。`)),
          receiptFiles.length?h('ul',{className:'kw-pdf-files'},...receiptFiles.map(path=>h('li',{key:path},path))):null,
          !receipt.unchanged&&receipt.alreadyEnhancedFiles.length?h('p',null,`另有 ${receipt.alreadyEnhancedFiles.length} 份沿用已入库结果。`):null,
          receipt.refreshFailed?h('p',{role:'status'},'知识库列表暂未刷新。',
            h('button',{type:'button',onClick:()=>refreshPublished(receipt)},'刷新列表')):null,
          h('div',{className:'kw-actions'},receiptFiles.length&&receipt.libraryId===selected?
            h('button',{type:'button',onClick:()=>{setReceipt(null);setEnhance(true);}},'返回解析任务'):null,
            h('button',{type:'button',className:'kw-primary',onClick:()=>setReceipt(null)},'完成'))):null,
        enhance&&library?.updateAvailable?h(PdfEnhancement,{key:props.sessionId+':'+selected,sessionId:props.sessionId,libraryId:selected,initialDocument:enhanceDocument,
          onClose:()=>setEnhance(false),onPreview:value=>{setEnhance(false);setWizard(true);setPreview(value);setConsent(false);}}):null,
        props.state?.libraryControlUnavailable?h('p',null,'建库与切库接口不可用；可继续用 /knowledge-use，或检查服务及宿主版本。'):null,
        wizard?h('div',{role:'dialog','aria-label':enhancementPreview?'增强结果入库预览':'添加或更新知识库',className:'kw-settings kw-pdf-review',onKeyDown:e=>{if(e.key==='Escape')close();}},
          h('div',{className:'kw-heading'},h('strong',null,enhancementPreview?'增强结果入库预览':preview?'确认本地预检':'添加知识库'),h('button',{type:'button','aria-label':'关闭建库向导',disabled:working,onClick:close},'×')),
          !preview?[browser?h('section',{key:'picker','aria-label':'选择资料文件夹'},h('p',null,browser.root),
            h('button',{type:'button',disabled:working||!browser.parent,onClick:()=>browse(browser.parent)},'上一级'),
            h('button',{type:'button',disabled:working,onClick:()=>setFolder(browser.root)},'选择此文件夹'),
            h('ul',null,...browser.folders.map(item=>h('li',{key:item.path},h('button',{type:'button',disabled:working,onClick:()=>browse(item.path)},item.name)))),
            browser.moreFolders?h('small',null,'只显示前 200 个文件夹，可在下方输入路径。'):null):null,
            h('label',{key:'folder'},'文件夹路径',h('input',{type:'text',maxLength:512,value:folder,'aria-label':'知识库文件夹路径',onChange:e=>setFolder(e.target.value)})),
            h('label',{key:'name'},'知识库名称',h('input',{type:'text',maxLength:120,value:name,'aria-label':'知识库名称',onChange:e=>setName(e.target.value)})),
            h('p',{key:'scope'},'可见工作区：'+(props.state?.workspace||'未确认')+'。文件夹须在此工作区内；不扩大到整盘。'),
            h('p',{key:'privacy'},'先在本地提取 Markdown、PDF 正文和可识别图注。扫描件可在建库后补充 MinerU 结果。'),
            h('button',{key:'preview',type:'button',className:'kw-primary',disabled:working||!folder.trim(),onClick:async()=>{const v=await action({libraryAction:'preview',root:folder.trim(),name:name.trim()||undefined});if(v)setPreview(v);}},working?'正在本地预检…':'本地预检')]:
          unchanged?h('div',null,h('p',{className:'kw-pdf-success',role:'status'},`这 ${alreadyEnhanced.length} 份 PDF 的相同结果已在「${preview.name}」中，无需再次入库。`),
            h('ul',{className:'kw-pdf-files'},...alreadyEnhanced.map(path=>h('li',{key:path},path)))):
          h('div',null,preview.enhancedFiles?.length?h('p',{className:'kw-pdf-meta'},`确认后将 ${preview.enhancedFiles.length} 份 PDF 的增强结果写入「${preview.name}」。`):null,
            alreadyEnhanced.length?h('p',{className:'kw-pdf-meta'},`另有 ${alreadyEnhanced.length} 份的相同结果已入库，将沿用现有结果。`):null,
            h('p',null,preview.name+' · '+preview.documents+' 篇可读取；Markdown '+preview.markdown+'，PDF '+preview.pdf+'；文本 '+preview.totalBytes+' 字节'),
            h('p',null,'可见工作区：'+preview.workspace),h('p',null,'原件目录：'+preview.root),
            h('p',null,'差异：新增 '+preview.diff.added.length+'，修改 '+preview.diff.changed.length+'，删除 '+preview.diff.removed.length),
            preview.enhancement?h('section',{'aria-label':'增强结果预览'},h('strong',null,PDF_PROVIDERS[preview.enhancement.providerId]),
              ...preview.enhancement.files.map(v=>h('div',{key:v.name},h('p',null,v.name+' · 已核验 '+v.verifiedPages+' 页 · '+v.images+' 张已校验图片 · '+v.regions+' 处可用图框'),
                v.returnedPdfPageCheck==='matched'?h('p',null,'云端附带的 PDF 字节与本地不同，逐页比对通过。原页仍打开本地原件。'):null,
                v.returnedPdfPageCheck==='unverified'?h('p',null,'未能核验云端副本的页码，增强内容仅按抽取文本行号定位。'):null,
                v.unmappedBlocks||v.unmappedMarkdown?h('p',null,'部分增强内容仅能按抽取文本行号定位。'):null,
                h('div',{className:'kw-excerpt-body'},v.textExcerpt),v.taskId||v.parserVersion?h('details',null,h('summary',null,'技术记录'),
                  v.taskId?h('p',null,'解析服务任务编号 '+v.taskId):null,
                  v.parserVersion?h('p',null,'解析器版本 '+v.parserVersion):null):null))):null,
            h('details',{open:!preview.enhancedFiles?.length},h('summary',null,'文件结果'),
              ...preview.quality.map((v,i)=>h('p',{key:i},v.path+' · '+(v.searchable?'正文可检索':'无可检索正文')+
                (v.emptyPages?.length?' · 第 '+v.emptyPages.join('、')+' 页缺少可提取文字':'')+
                (v.layoutPages?.length?' · 第 '+v.layoutPages.join('、')+' 页阅读顺序待复核':'')+
                (v.characterPages?.length?' · 第 '+v.characterPages.join('、')+' 页文字抽取待复核':'')+
                (v.captions?' · 检出 '+v.captions+' 条图表题注':'')+
                (v.enhanced?' · '+(v.ocr?'含 OCR':'MinerU 增强')+(v.mapped?'，部分记录有原页映射':'，增强文字仅可按行定位'):''))),
              ...[...preview.problems,...preview.excluded].map((v,i)=>h('p',{key:'issue-'+i},(v.path||'')+' · '+(v.reason==='SCANNED_PDF_NO_OCR'?'可按需增强解析':v.reason)+(v.limit?' · 上限 '+v.limit:'')))),
            !preview.canPublish?h('p',{role:'alert'},'预检未通过，不能发布；不会跳过坏文件、提高上限或覆盖旧库。'):null,
            h('p',null,'确认后允许此库相关片段发送给引擎提供方 '+(props.state?.engineProvider||'未配置')+'，读取内容进入当前 DSH 对话模型上下文。预检和发布本身仍不外发。'),
            h('label',null,h('input',{type:'checkbox',checked:consent,disabled:working,onChange:e=>setConsent(e.target.checked)}),'我确认目录、可见范围与上述数据使用授权（包含预检所示新增/修改文件）'),
            h('button',{type:'button',className:'kw-primary',disabled:working||!consent||!preview.canPublish,onClick:publish},
              preview.enhancedFiles?.length?(working?'正在写入知识库…':'确认入库'):(working?'正在建立…':'建立并校验知识库'))),
          h('button',{type:'button',className:unchanged?'kw-primary':undefined,disabled:working,onClick:close},unchanged?'完成':'取消'),feedback):feedback);
    }
    function LibraryInventory({inventory,filter,onFilter,onEnhance}) {
      if(!inventory)return h('p',{role:'status'},'正在读取文档目录…');
      if(!Array.isArray(inventory.documents))return h('p',{role:'status'},'此库的目录暂不可用。');
      const query=filter.trim().toLowerCase();
      const rows=inventory.documents.filter(doc=>!query||[doc.title,doc.name].some(value=>value.toLowerCase().includes(query)));
      return h('section',{'aria-label':'知识库文档',className:'kw-inventory'},
        h('div',{className:'kw-heading'},h('h3',null,'文档'),h('small',null,'全库 '+inventory.documents.length+' 份登记资料')),
        h('input',{className:'kw-search',type:'search',placeholder:'按标题或文件名查找…','aria-label':'在库内查找文档',value:filter,onChange:e=>onFilter(e.target.value)}),
        rows.length?h('ul',{className:'kw-inventory-rows'},...rows.map(doc=>h('li',{key:doc.id},h('details',null,
          h('summary',null,h('strong',null,doc.title),
            h('small',null,doc.format+' · '+(doc.enhanced?'增强结果已入库':doc.searchable?'正文可检索':'暂无可检索正文'),
              doc.reviewPages?.length?h('span',{className:'kw-attention'},' · 待复核页 '+doc.reviewPages.join('、')):null)),
          h('p',null,doc.name),doc.enhanceId?h('button',{type:'button',onClick:()=>onEnhance(doc.enhanceId)},'增强解析这份 PDF'):null)))):
          h('p',{className:'kw-empty'},query?'没有匹配的文档。':'此库暂无登记资料。'));
    }
    function LibraryIcon({size=18}={}) {
      return h('svg',{'aria-hidden':true,width:size,height:size,viewBox:'0 0 24 24',fill:'none',stroke:'currentColor',strokeWidth:1.5},
        h('path',{d:'M12 5c-3-2-6-2-9-1v15c3-1 6-1 9 1 3-2 6-2 9-1V4c-3-1-6-1-9 1zm0 0v15'}));
    }
    function ManagementPage() {
      const runtime=React.useSyncExternalStore(subscribeRuntime,()=>managementRuntime,()=>null);
      const current=runtime?.current;
      const id=React.useSyncExternalStore(current?.subscribe||EMPTY_STORE.subscribe,()=>current?.getSnapshot().key||null,()=>null);
      const [target]=React.useState(()=>runtime?.target);
      React.useEffect(()=>{if(runtime&&runtime.target===target)runtime.target=null;},[runtime,target]);
      return h('section',{className:'kw kw-management','aria-label':'知识库管理'},h('style',null,WORKBENCH_CSS),
        h('div',{className:'kw-management-top kw-heading'},h('h3',null,'知识库'),h('button',{type:'button',onClick:()=>runtime?.close()},'返回会话')),
        id?h(PanelControls,{key:id,sessionId:id,active:true,management:true,target:target?.sessionId===id?target:null}):
          h('p',{className:'kw-empty'},'请先选择一个工作区并打开会话，再添加 PDF 或 Markdown 文件夹。'));
    }
    function SourceLibraryControls({sessionId,active,projection,onProjection,onManage}) {
      const [error,setError]=React.useState(''),[working,setWorking]=React.useState(false);
      const epoch=React.useRef(0);
      const confirmed=React.useSyncExternalStore(libraryProjections.subscribe,()=>libraryProjections.snapshot(sessionId),()=>null);
      React.useEffect(()=>{if(active&&confirmed?.libraries){onProjection(confirmed);setError('');}},[active,confirmed]);
      React.useEffect(()=>{
        epoch.current++;setWorking(false);setError('');
        const controller=new AbortController();
        if(active)libraryRequest(sessionId,{libraryAction:'refresh'},controller.signal).then(value=>{
          if(!controller.signal.aborted)onProjection(value);
        }).catch(()=>{if(!controller.signal.aborted)setError('知识库列表暂不可用，已加载的摘录仍可阅读。');});
        return()=>{epoch.current++;controller.abort();};
      },[sessionId,active]);
      const select=async id=>{
        const own=epoch.current;setWorking(true);setError('');
        try{
          const value=await libraryRequest(sessionId,{libraryAction:'select',libraryId:id||null});
          if(own===epoch.current)onProjection(value);
        }catch{if(own===epoch.current)setError('切换未完成，请在知识库管理页检查服务。');}
        finally{if(own===epoch.current)setWorking(false);}
      };
      const selected=projection?.selectedLibraryId||'';
      const libraries=projection?.libraries||[];
      return h('header',{className:'kw-source-scope'},h('div',{className:'kw-heading'},
        h('h3',null,'来源'),h('details',{className:'kw-source-menu'},h('summary',{'aria-label':'来源操作'},'···'),h('div',null,
        h('select',{'aria-label':'当前会话知识库',title:'切库只影响此会话后续调用',value:selected,disabled:!active||!projection||working,onChange:e=>select(e.target.value)},
          h('option',{value:''},'本会话未限定'),
          selected&&!libraries.some(v=>v.id===selected)?h('option',{value:selected},'所选知识库暂不可用'):null,
          ...libraries.map(lib=>h('option',{key:lib.id,value:lib.id},lib.name))),
        h('button',{type:'button',disabled:!active,onClick:onManage},'管理知识库')))),
        error?h('small',{role:'status'},error):null);
    }
    function PanelControls(props) {
      const [state, setState] = React.useState(null), [limit, setLimit] = React.useState(''), [notice, setNotice] = React.useState('');
      const [busy,setBusy]=React.useState(false), [confirmStop,setConfirmStop]=React.useState(false), [settingsOpen,setSettingsOpen]=React.useState(false);
      const settingsButton=React.useRef(null);
      const generation=React.useRef(0);
      React.useEffect(()=>{generation.current++;return ()=>{generation.current++;};},[props.sessionId]);
      React.useEffect(() => {
        if (props.active === false) return;
        let alive = true, timer, controller;
        const refresh = async () => {
          controller = new AbortController();
          try {
            const response = await fetch('/knowledge-panel?sessionId=' + encodeURIComponent(props.sessionId), { credentials: 'same-origin', signal: controller.signal });
            if (!response.ok) throw new Error();
            const value = await response.json(); if (alive) setState(value);
          } catch { if (alive) setState({ service: 'unknown', unavailable: true }); }
          if (alive) timer = setTimeout(refresh, 10000);
        };
        setState(null); setLimit(''); setNotice(''); refresh();
        return () => { alive = false; clearTimeout(timer); controller?.abort(); };
      }, [props.sessionId, props.active]);
      const save = async () => {
        const value = Number(limit || state?.maxCalls);
        if (!Number.isInteger(value) || value < 1 || value > 30) { setNotice('请输入 1–30 的整数。'); return; }
        const own=generation.current; setNotice('正在保存…');
        try {
          const response = await fetch('/knowledge-panel?sessionId=' + encodeURIComponent(props.sessionId), { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ maxCalls: value }) });
          if (!response.ok) throw new Error();
          const saved = await response.json(); if(own!==generation.current)return; setState(previous => ({ ...previous, ...saved })); setLimit('');
          setNotice('已保存：仅本会话，下一轮生效。当前轮计数不重置。');
        } catch { if(own!==generation.current)return; setNotice('未保存。请确认宿主已加载新插件后重试。'); }
      };
      const action = async kind => {
        if(busy || props.active===false) return;
        const own=generation.current;setBusy(true);setConfirmStop(false);
        setNotice(kind==='start'?'正在启动服务…':kind==='stop'?'正在停止服务…':'正在重新检查…');
        try {
          const response=await fetch('/knowledge-panel?sessionId='+encodeURIComponent(props.sessionId),{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:kind})});
          if(!response.ok) throw Error();const value=await response.json();
          if(own!==generation.current)return;
          setState(previous=>({...previous,...value}));
          setNotice(value.code==='ACTION_FAILED'?'操作失败 ACTION_FAILED；请使用备用命令检查。':value.code==='CONTROL_UNAVAILABLE'?'当前不是可受控安装实例。':value.code==='ACTION_BUSY'?'另一项操作正在进行。':value.service==='ready'?'服务可用，隔离已核验。':kind==='stop'?'停止操作已结束；以健康状态和端口核验为准。':'健康状态已更新；不可达不等于进程已停止。');
        } catch {if(own===generation.current)setNotice('控制接口不可用；未确认操作完成。');}
        finally{if(own===generation.current)setBusy(false);}
      };
      /**
       * Ask **this session's** query to stop.
       *
       * It is a separate action from the service stop on purpose: this one cancels the query this session
       * started and nothing else, while `stop` shuts the shared backend down for every session and keeps its
       * confirmation step. The request itself does no work in the service beyond aborting the local call; the
       * plugin then asks the service to end the job and reports whether that was confirmed.
       */
      const cancelQuery = async (requestId = null) => {
        if (busy || props.active === false) return;
        const own = generation.current; setBusy(true);
        setNotice('正在取消本次查询…');
        try {
          const response = await fetch('/knowledge-panel?sessionId=' + encodeURIComponent(props.sessionId),
            { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ cancelQuery: true, ...(requestId ? {requestId} : {}) }) });
          if (!response.ok) throw Error();
          const value = await response.json();
          if (own !== generation.current) return;
          setState(previous => ({ ...previous, query: value.query, queries: value.queries }));
          setNotice(value.code === 'NO_ACTIVE_QUERY'
            ? '当前未跟踪到本会话作业；历史未收口状态未知。'
            : '已请求取消；若下方仍显示在途或“取消未确认”，说明作业可能仍在结束过程中。');
        } catch { if (own === generation.current) setNotice('取消失败：未能联系插件接口，未确认本次查询已停止。'); }
        finally { if (own === generation.current) setBusy(false); }
      };
      const commands = state?.commands;
      // The second axis. "The service is up" and "a query can be admitted right now" are different facts, and
      // a panel that showed only the first is what let a healthy 200 read as "search will work" while every
      // submission was being refused. The live view is this session's own job: a phase, a mode and a clock.
      const query = state?.query || null;
      const QUERY_PHASES = { submitting: '正在提交', accepted: '已接纳', polling: '正在检索', cancelling: '正在停止并清理',
        completed: '已完成', failed: '失败', cancelled: '已取消', unknown: '状态未知' };
      const serviceBusy = state?.serviceQuery?.busy === true;
      return h('header', { className: 'kw-controls' },
        h('div',{className:'kw-heading kw-service-heading'},
          h('span',{role:'status',className:state?.service==='ready'?'kw-service-ready':undefined},state?(SERVICE_LABELS[state.service]||SERVICE_LABELS.unknown):'正在检查服务…'),
          h('button',{type:'button',ref:settingsButton,'aria-label':'知识库设置',onClick:()=>setSettingsOpen(true)},props.management?'服务详情':'⚙')),

        ...(Array.isArray(state?.queries) ? state.queries : (query ? [query] : [])).filter(record=>record===query || record.requestId===query?.requestId || record.cancellable).map(record =>
          h('div', {key: record.requestId || record.phase},
            h('p', {role:'status'}, (QUERY_PHASES[record.phase] || '状态未知') + ' · ' + record.elapsedSeconds + ' 秒'),
            h('small',null,record.mode),
            h('details',null,h('summary',null,'查询详情'),h('small',null,'服务状态 '+(record.jobState || '未知')+' · 请求 ID '+(record.requestId || '未知'))),
            record.cancellable ? h('button',{type:'button',style:S.button,disabled:busy || props.active===false || record.phase==='cancelling',
              onClick:()=>cancelQuery(record.requestId)}, record.live ? '取消本次查询' : '继续取消') : null,
            record.cancellationConfirmed === false && !['completed','failed','cancelled'].includes(record.phase) ? h('p',{role:'alert'},'尚未确认停止：作业可能仍在收口，请检查状态或继续取消。') : null)),
        !query&&serviceBusy ? h('p',{role:'status'},'服务正在处理其他查询；归属未确认，不能取消别人的任务。') : null,
        state?.unavailable ? h('p', null, '状态接口不可用：请重启 DSH 加载新插件；不能据此判断后端已关闭。') : null,
        state && state.service!=='ready' ? h('button',{type:'button',className:'kw-primary',disabled:busy || !state?.controlAvailable,onClick:()=>action('start')},'启动服务') : null,

        confirmStop ? h('div',{role:'alert'},'停止共享后端会影响所有知识库会话；在途查询会被取消，未完成模型用量可能未知。', h('button',{type:'button',disabled:busy,onClick:()=>action('stop')},'确认停止共享后端'),h('button',{type:'button',onClick:()=>setConfirmStop(false)},'取消')):null,
        h(LibraryControls,{key:props.sessionId,sessionId:props.sessionId,state,management:props.management,target:props.target,onProjection:value=>setState(previous=>({...previous,...value}))}),
        !props.management?h('button',{type:'button',className:'kw-budget',onClick:()=>setSettingsOpen(true)},props.budget ? '工具调用 '+props.budget.used+' / '+props.budget.max : '工具调用 — / '+(state?.maxCalls || 6)):null,
        settingsOpen ? h('div',{role:'dialog','aria-modal':false,'aria-label':'知识库设置',className:'kw-settings',onKeyDown:e=>{if(e.key==='Escape'){setSettingsOpen(false);settingsButton.current?.focus();}}},
          h('div',{className:'kw-heading'},h('strong',null,'知识库设置'),h('button',{type:'button','aria-label':'关闭设置',onClick:()=>{setSettingsOpen(false);settingsButton.current?.focus();}},'×')),
          h('details',{className:'kw-menu'},h('summary',{'aria-label':'服务管理'},'服务管理 ⋯'),h('button',{type:'button',disabled:busy,onClick:()=>action('status')},'检查状态'),h('button',{type:'button',disabled:busy || !state?.controlAvailable,onClick:()=>{setSettingsOpen(false);setConfirmStop(true);}},'停止共享服务')),
          h('label',null,'每轮知识工具调用上限（本会话）'),
          h('div',{className:'kw-stepper'},h('button',{type:'button','aria-label':'减少调用上限',onClick:()=>setLimit(String(Math.max(1,Number(limit || state?.maxCalls || 6)-1)))},'−'),
            h('input',{type:'number',min:1,max:30,step:1,value:limit || state?.maxCalls || 6,'aria-label':'每轮知识工具调用上限',autoFocus:true,onChange:e=>setLimit(e.target.value)}),
            h('button',{type:'button','aria-label':'增加调用上限',onClick:()=>setLimit(String(Math.min(30,Number(limit || state?.maxCalls || 6)+1)))},'+')),
          h('p',null,'搜索、定位、列库和读取合计；失败尝试也计数，不是模型调用额度。仅本会话，下一轮生效，当前轮保持原上限。'),
          h('button',{type:'button',onClick:()=>setLimit('6')},'恢复默认'),
          h('button',{type:'button',className:'kw-primary',disabled:!state || state.unavailable || state.settingsReadable===false,onClick:save},'保存上限'),
          state?.settingsReadable===false ? h('p',null,'设置文件无法读取，未覆盖原文件。') : null,
          state?.persisted===false ? h('p',null,'仅在本次宿主运行期间保留。') : null,
        h('details', null, h('summary', null, '备用启动 / 关闭命令'),
          h('p', null, '在 PowerShell 执行下面命令；状态刷新为“服务已启动”后再提问。关闭会影响使用该后端的所有会话。'),
          commands ? [h('div', { key: 'start' }, '启动后端（不启动另一个 DSH）：', h('pre', { style: S.pre }, commands.start)),
            h('div', { key: 'stop' }, '关闭后端：', h('pre', { style: S.pre }, commands.stop))]
            : h('p', null, '未识别安装实例，无法安全生成启动命令。请使用该实例的 trial/start.mjs --service-only 和 service-task.mjs stop。')),
        ) : null,
        h('p', { role: 'status' }, notice));
    }
    const EMPTY_STORE=createPanelStore();
    function reloadPanel(sessionId){return panelRuntime?.reload?.(sessionId)===true;}
    const PanelErrorBoundary=typeof React.Component==='function'?class extends React.Component{
      constructor(props){super(props);this.state={error:null,attempts:0};}
      static getDerivedStateFromError(){return {error:true};}
      componentDidCatch(){this.setState({error:panelDiagnostic('PANEL_RENDER_FAILED','render')});}
      render(){if(this.state.error)return h('section',{role:'alert'},h('p',null,'面板渲染失败，已有来源未删除。'),h('small',null,this.state.error.correlationId||''),h('button',{type:'button',disabled:this.state.attempts>=3,onClick:()=>{reloadPanel(this.props.sessionId);this.setState({error:null,attempts:this.state.attempts+1});}},'重新加载面板'));return this.props.children;}
    }:props=>props.children;
    function SourcePanelBody(props){
      const runtime=React.useSyncExternalStore(subscribeRuntime,()=>panelRuntime,()=>null);
      const store=runtime?.store||EMPTY_STORE,trees=runtime?.trees||EMPTY_STORE;
      const value=React.useSyncExternalStore(store.subscribe,()=>store.snapshot(props.sessionId),()=>store.snapshot(props.sessionId));
      const active=React.useSyncExternalStore(runtime?.sidebar.mounted.subscribe||EMPTY_STORE.subscribe,()=>runtime?.sidebar.mounted.getSnapshot()===props.sessionId,()=>false);
      const tree=React.useSyncExternalStore(trees.subscribe,()=>trees.snapshot(props.sessionId),()=>trees.snapshot(props.sessionId));
      if(!runtime)return h('p',{role:'status'},'知识库面板不可用。');
      return h(Workbench,{key:props.sessionId,sessionId:props.sessionId,active,runtime,tree,value});
    }
    function SourcePanel(props){return typeof React.Component==='function'?h(PanelErrorBoundary,{key:props.sessionId,sessionId:props.sessionId},h(SourcePanelBody,props)):h(SourcePanelBody,props);}
    function readableLocation(card){const l=card.location;if(!l)return '尚未读取正文，无摘录位置';return l.pageSource==='page-map'&&l.pdfPage?'PDF 第 '+l.pdfPage+(l.pdfPageEnd&&l.pdfPageEnd!==l.pdfPage?'–'+l.pdfPageEnd:'')+' 页 · L'+l.startLine+'–'+l.endLine:'L'+l.startLine+'–'+l.endLine;}
    function shortLocation(card) {
      const l=card.location;
      if(l?.pageSource==='page-map'&&l.pdfPage)return 'PDF 第 '+l.pdfPage+(l.pdfPageEnd&&l.pdfPageEnd!==l.pdfPage?'–'+l.pdfPageEnd:'')+' 页';
      return readableLocation(card);
    }
    const CITATION_REASON={NUMBER_NOT_ISSUED:'编号未签发',SOURCE_FIELDS_INVALID:'来源关键字段无效',VERSION_MISMATCH:'来源版本不符',HISTORY_NOT_LOADED:'相关历史尚未加载',NUMBER_CONFLICT:'编号冲突',TURN_MISMATCH:'引用轮次不符',SESSION_MISMATCH:'引用会话不符',SOURCE_MISSING:'来源记录缺失'};
    function citationFailure(c){return '引用无法匹配：'+(CITATION_REASON[c.reason]||'来源不可用');}
    function readableAnswer(answer){return answer.prose+'\n\n参考来源\n'+answer.citations.map(c=>'['+c.number+'] '+(c.card?(c.card.title||c.card.fileName||'未命名来源')+' · '+readableLocation(c.card):citationFailure(c))).join('\n');}
    const ANSWER_BUTTON_CSS = `.kw-answer-entry{--kw-entry-accent:var(--dsw-alias-text-success,#236B59);display:inline-flex;flex:none;align-items:center;white-space:nowrap;gap:5px;height:30px;padding:3px 8px;border:0;border-radius:6px;background:transparent;color:var(--dsw-alias-text-l2,#727B76);font:inherit;font-size:12px;cursor:pointer}.kw-answer-entry:hover,.kw-answer-entry[aria-pressed=true]{background:color-mix(in srgb,var(--kw-entry-accent) 12%,transparent);color:var(--kw-entry-accent)}.kw-answer-entry:focus-visible{outline:2px solid var(--kw-entry-accent);outline-offset:2px}.kw-answer-count{font-size:11px;font-variant-numeric:tabular-nums}`;
    function AnswerActions(props){
      const runtime=React.useSyncExternalStore(subscribeRuntime,()=>panelRuntime,()=>null);
      const mounted=runtime?.sidebar.mounted,trees=runtime?.trees||EMPTY_STORE;
      const mountedId=React.useSyncExternalStore(mounted?.subscribe||EMPTY_STORE.subscribe,()=>mounted?.getSnapshot()||null,()=>null);const id=props.sessionId||mountedId;
      const tree=React.useSyncExternalStore(trees.subscribe,()=>trees.snapshot(id),()=>trees.snapshot(id));
      const selection=React.useSyncExternalStore((runtime?.store||EMPTY_STORE).subscribe,()=>runtime?.store.snapshot(id),()=>null);
      const answer=(tree.answers||[]).find(row=>row.assistantMessageId===props.messageId);
      if(!runtime||mountedId!==id||!answer||!answer.citations.length)return null;
      const chosen=selection?.assistantMessageId===answer.assistantMessageId||selection?.answerCitation?.assistantMessageId===answer.assistantMessageId;
      return h(React.Fragment,null,h('style',null,ANSWER_BUTTON_CSS),h('button',{type:'button',className:'kw-answer-entry','aria-label':'查看本回答的 '+answer.citations.length+' 条引用','aria-pressed':chosen,onClick:()=>{if(panelRuntime!==runtime||mounted.getSnapshot()!==id)return;runtime.store.select(id,{kind:'answer',assistantMessageId:answer.assistantMessageId});runtime.sidebar.openTab(PANEL_KIND);}},h('svg',{'aria-hidden':true,width:16,height:16,viewBox:'0 0 24 24',fill:'none',stroke:'currentColor',strokeWidth:1.5},h('path',{d:'M12 5c-3-2-6-2-9-1v15c3-1 6-1 9 1 3-2 6-2 9-1V4c-3-1-6-1-9 1zm0 0v15'})),h('span',null,'来源'),h('span',{className:'kw-answer-count'},answer.citations.length)));
    }
    function excerptKey(card) { return JSON.stringify([card.libraryId,card.relativePath || card.fileName,card.sourceVersion,card.location?.startLine,card.location?.endLine,card.excerpt,card.citationOrigin]); }
    function OriginalPage({card,sessionId,active}) {
      const [chosen,setChosen]=React.useState(null),[full,setFull]=React.useState(false),[result,setResult]=React.useState(null);
      const first=card.location?.pdfPage, last=card.location?.pdfPageEnd||first, page=chosen||first;
      React.useEffect(()=>{
        if(!active||!card.originalPageRef||!page)return;
        const controller=new AbortController();
        setResult(null);
        libraryRequest(sessionId,{libraryAction:'pdfPage',reference:card.originalPageRef,page,fullPage:full},controller.signal)
          .then(value=>{if(!controller.signal.aborted)setResult(value);})
          .catch(error=>{if(!controller.signal.aborted)setResult({error:error.message});});
        return ()=>controller.abort();
      },[active,sessionId,card.originalPageRef,page,full]);
      if(!card.originalPageRef)return /\.pdf$/i.test(card.fileName||'')||first
        ? h('p',null,'此引用没有可核验的 PDF 原页凭据。已返回的摘录仍可查看。'):null;
      const error=result?.error;
      const image=typeof result?.image==='string'&&result.image.length<=14_000_000&&/^[A-Za-z0-9+/]+=*$/.test(result.image);
      return h('section',{'aria-label':'PDF 原页'},
        h('h4',null,'PDF 第 '+page+' 页'),
        h('small',null,'原页仅供查看，模型读到的是抽取文字。'),
        last>first?h('div',null,h('button',{type:'button',disabled:page<=first,onClick:()=>setChosen(page-1)},'上一引用页'),h('button',{type:'button',disabled:page>=last,onClick:()=>setChosen(page+1)},'下一引用页')):null,
        error?h('p',{role:'alert'},error==='PDF_ORIGINAL_CHANGED'?'原 PDF 或索引版本已变化。请检查更新、重新建库并重新引用。':error==='PDF_RENDERER_UNAVAILABLE'?'本机缺少 PDF 预览组件，请按安装说明补齐。':'原页暂不可用，请检查资料库授权和文件状态。'):
          image?h('img',{src:'data:image/png;base64,'+result.image,alt:'PDF 第 '+page+' 页'+(result.cropped?'图框':'整页'),style:{width:'100%',height:'auto',display:'block'}}):h('p',{role:'status'},'正在读取本地原页…'),
        result?.cropped?h('button',{type:'button',onClick:()=>setFull(true)},'查看整页'):
          full&&image?h('button',{type:'button',onClick:()=>setFull(false)},'返回图框'):null);
    }
    function sourcePreview(card) { return (text(card.excerpt)||'尚未读取正文').slice(0,70).replace(/\s+/g,' ').trim(); }
    function filterSources(groups,query) {
      const needle=query.trim().toLocaleLowerCase();
      return groups.map(group=>({...group,documents:group.documents.filter(doc=>[group.name,doc.title,...doc.cards.map(card=>sourcePreview(card))].join(' ').toLocaleLowerCase().includes(needle))})).filter(group=>group.documents.length);
    }
    // Preserve every character; classify display blocks only, never interpret HTML or load resources.
    function readerSegments(content) {
      const parts=[];let offset=0;
      const blocks=/```[\s\S]*?(?:```|(?![\s\S]))|\$\$[\s\S]*?(?:\$\$|(?![\s\S]))|(?:^[^\n]*\|[^\n]*(?:\n|$)){2,}/gm;
      for(const match of content.matchAll(blocks)){
        if(match.index>offset)parts.push({block:false,text:content.slice(offset,match.index)});
        parts.push({block:true,text:match[0]});offset=match.index+match[0].length;
      }
      if(offset<content.length)parts.push({block:false,text:content.slice(offset)});
      return parts;
    }
    const WORKBENCH_CSS = `
      .kw{--kw-bg:var(--dsw-alias-bg-l1,#FAFAF8);--kw-text:var(--dsw-alias-text-l1,#202624);--kw-muted:var(--dsw-alias-text-l2,#727B76);--kw-border:var(--dsw-alias-border-l1,#E5E9E5);--kw-accent:var(--dsw-alias-text-success,#287E68);background:var(--kw-bg);color:var(--kw-text);font:14px/1.6 system-ui,sans-serif;height:100%;min-height:360px;display:flex;flex-direction:column;overflow:hidden;position:relative;width:100%;min-width:0}
      .kw *{box-sizing:border-box}.kw h3{font-size:16px;margin:0}.kw p{margin:4px 0}.kw small{font-size:12px;color:var(--kw-muted)}.kw button,.kw input{font:inherit;color:inherit;border:1px solid var(--kw-border);border-radius:6px;background:transparent;padding:4px 8px}.kw button{cursor:pointer}.kw button:disabled{opacity:.5;cursor:not-allowed}.kw button:focus-visible,.kw summary:focus-visible,.kw input:focus-visible,.kw [role=separator]:focus-visible{outline:2px solid var(--kw-accent);outline-offset:2px}.kw .kw-primary{background:var(--kw-accent);color:var(--dsw-alias-bg-l1,#fff)}
      .kw-tabs{display:flex;gap:8px;padding:8px 16px;border-bottom:1px solid var(--kw-border)}.kw-tabs [role=tab]{flex:1;border:0}.kw-tabs [aria-selected=true]{background:color-mix(in srgb,var(--kw-accent) 10%,transparent);color:var(--kw-accent)}.kw-citation{display:grid;width:100%;grid-template-columns:28px minmax(0,1fr);gap:4px 8px;text-align:left;margin:4px 0;border:0!important}.kw-citation small{grid-column:2}.kw-number{color:var(--kw-accent)}.kw-citation-label{display:block;margin:8px 0;padding:4px 0}.kw select{max-width:100%;width:100%;font:inherit;background:var(--kw-bg);color:var(--kw-text)}.kw-heading{display:flex;align-items:center;gap:8px}.kw-heading h3,.kw-heading strong{flex:1}.kw-controls,.kw-library{padding:12px 16px;border-bottom:1px solid var(--kw-border);flex:none}.kw-controls{max-height:38%;overflow:auto;font-size:12px}.kw-menu button{margin:4px}.kw-budget{font-size:12px!important;border:0!important}.kw-notice{font-size:12px;padding:8px;border-radius:8px;background:var(--dsw-alias-bg-warning,#fff4d8)}.kw-settings{position:absolute;inset:8px;background:var(--kw-bg);border:1px solid var(--kw-border);border-radius:8px;padding:16px;z-index:3;overflow:auto;box-shadow:0 8px 24px #0002}.kw-stepper{display:flex;gap:8px;margin:16px 0}.kw-stepper input{width:72px;text-align:center}
      .kw-split{flex:1;min-height:0;display:flex;flex-direction:column;overflow:hidden}.kw-sources{overflow:auto;padding:12px 16px;min-height:80px;flex:none;scrollbar-gutter:stable}.kw-search{width:100%;margin:8px 0}.kw-sources summary{cursor:pointer}.kw-document{margin:8px 0 8px 8px}.kw-document>summary{display:block;position:relative;padding-left:16px}.kw-document>summary::before{content:'▸';position:absolute;left:0}.kw-document[open]>summary::before{content:'▾'}.kw-doc-title{display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}.kw-excerpt{display:block;width:100%;text-align:left;margin:4px 0;border:0!important;border-left:2px solid transparent!important}.kw-excerpt[aria-pressed=true]{border-left-color:var(--kw-accent)!important;background:color-mix(in srgb,var(--kw-accent) 10%,transparent)}.kw-preview{display:block;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;color:var(--kw-muted);font-size:12px}.kw-divider{height:8px;flex:none;cursor:row-resize;background:var(--kw-border);touch-action:none}.kw-reader{flex:1;min-height:80px;overflow:auto;padding:16px;background:var(--kw-reader-bg,#fff);scrollbar-gutter:stable}.kw-text{font:inherit;line-height:1.8;white-space:pre-wrap;overflow-wrap:anywhere;overflow:auto;max-width:100%;tab-size:4}.kw-code{white-space:pre;overflow:auto;max-width:100%;font:13px/1.7 ui-monospace,monospace;padding:8px;background:var(--kw-bg);border:1px solid var(--kw-border);border-radius:6px}.kw-reader details{margin-top:8px}.kw-actions{display:flex;flex-wrap:wrap;gap:8px;margin:8px 0}.kw-empty{color:var(--kw-muted);padding:16px 0}.kw pre{max-width:100%;overflow:auto}.kw details{transition:background 150ms}[data-ds-dark-theme] .kw{--kw-bg:#1D2420;--kw-reader-bg:#202923;--kw-text:#E6ECE8;--kw-muted:#A3B0A8;--kw-border:#38463D;--kw-accent:#71B8A1}[data-ds-dark-theme] .kw .kw-primary{color:#15221C}[data-ds-dark-theme] .kw .kw-notice{background:#493E22;color:#F2D48A}[data-ds-dark-theme] .kw .kw-failure{background:#352422!important;color:#F2DDD8;border-color:#744A45!important}@media(prefers-reduced-motion:reduce){.kw *{transition:none!important}}
      .kw-pdf-task,.kw-pdf-plan{margin:14px 0;padding:12px;border:1px solid var(--kw-border);border-radius:8px;overflow-wrap:anywhere}
      .kw-pdf-task .kw-heading{align-items:baseline;flex-wrap:wrap}.kw-pdf-task .kw-actions:empty{display:none}
      .kw-pdf-files{list-style:none;margin:8px 0;padding:0}.kw-pdf-files>li{padding:7px 0;border-top:1px solid var(--kw-border);overflow-wrap:anywhere}
      .kw-pdf-selection{margin:14px 0}.kw-pdf-selection .kw-pdf-files{max-height:225px;overflow:auto;scrollbar-gutter:stable}.kw-pdf-selection input{margin-right:6px}
      .kw-pdf-file{display:flex;align-items:baseline;justify-content:space-between;gap:8px}.kw-pdf-file>span:first-child{min-width:0;flex:1}
      .kw .kw-pdf-badge,.kw-pdf-state{font-size:12px;text-align:right}.kw .kw-pdf-badge{color:var(--kw-accent);white-space:nowrap}
      .kw-pdf-state,.kw-pdf-meta,.kw-pdf-details{color:var(--kw-muted)}.kw-pdf-details{margin-top:8px}.kw-pdf-details summary{cursor:pointer}
      .kw-pdf-details code{overflow-wrap:anywhere}.kw-pdf-review{overflow-wrap:anywhere}
      .kw .kw-pdf-success{border:1px solid color-mix(in srgb,var(--kw-accent) 28%,var(--kw-border));border-radius:8px;padding:10px 12px;background:color-mix(in srgb,var(--kw-accent) 9%,var(--kw-bg))}.kw-pdf-success h3{color:var(--kw-accent)}
      .kw-source-scope,.kw-management-top{padding:12px 16px;border-bottom:1px solid var(--kw-border)}
      .kw-source-scope select{min-width:0}.kw-source-scope button{flex:none;white-space:nowrap}
      .kw .kw-sources[hidden]{display:none}.kw-sources.kw-list-only{flex:1;min-height:0}.kw-citation .kw-preview{grid-column:2}
      .kw-history-id{color:var(--kw-muted);overflow-wrap:anywhere}.kw-reader-title{font-size:16px;overflow-wrap:anywhere}
      .kw-management{overflow:auto}.kw-management .kw-controls{max-height:none;overflow:visible;padding:20px clamp(16px,4%,36px)}
      .kw-management .kw-library{padding:20px 0;border-bottom:0}.kw-management .kw-settings{max-width:900px;margin:0 auto}
      .kw{--kw-reader-bg:#fffefa;--kw-accent:var(--dsw-alias-text-success,#236B59);--kw-selected:color-mix(in srgb,var(--kw-accent) 11%,var(--kw-bg));font-family:inherit}
      .kw [hidden]{display:none!important}
      .kw .kw-source-scope{padding:9px 16px;position:relative;z-index:2}
      .kw-source-menu,.kw-library-menu{position:relative}
      .kw-source-menu>summary,.kw-library-menu>summary{list-style:none;cursor:pointer;border-radius:6px;padding:2px 8px}
      .kw-source-menu>summary::-webkit-details-marker,.kw-library-menu>summary::-webkit-details-marker{display:none}
      .kw-source-menu>div,.kw-library-menu>div{position:absolute;right:0;top:100%;width:max-content;max-width:min(300px,75vw);z-index:3;display:grid;gap:6px;padding:8px;border:1px solid var(--kw-border);border-radius:8px;background:var(--kw-bg);box-shadow:0 4px 12px #0002}
      .kw-source-menu select{max-width:220px}.kw-library-menu button{text-align:left}
      .kw-tabs{padding:0 16px;gap:16px}.kw-tabs [role=tab]{flex:none;padding:6px 1px;border-radius:0;border-bottom:2px solid transparent}
      .kw-tabs [aria-selected=true]{background:none;border-bottom-color:var(--kw-accent);color:var(--kw-accent)}
      .kw .kw-paper-heading{font-size:14px;margin:0 0 6px}
      .kw .kw-citation{grid-template-columns:30px minmax(0,1fr) max-content;gap:2px 8px;border-left:2px solid transparent!important;border-radius:0;margin:0;padding:10px 6px;align-items:start}
      .kw .kw-citation+.kw-citation{border-top:1px solid var(--kw-border)!important}
      .kw .kw-citation:hover:not(:disabled),.kw .kw-citation[aria-current=true],.kw .kw-library-selected{background:var(--kw-selected);border-left-color:var(--kw-accent)!important}
      .kw-citation small{grid-column:3;white-space:nowrap}.kw-citation .kw-preview{grid-column:2/-1}
      .kw-citation .kw-doc-title{line-height:1.45;overflow-wrap:anywhere}.kw-number{font-variant-numeric:tabular-nums;font-weight:600}
      .kw-list-details,.kw-source-details{padding-top:10px;margin-top:12px;border-top:1px solid var(--kw-border);color:var(--kw-muted)}
      .kw-source-details summary{cursor:pointer}.kw-reader{padding:16px 20px}
      .kw .kw-reader-back{border:0;padding:3px 0;margin-bottom:10px;color:var(--kw-accent);text-align:left}
      .kw-paper-meta{display:flex;align-items:baseline;gap:8px;justify-content:flex-start;margin-bottom:4px}.kw-paper-meta small{margin-left:auto;white-space:nowrap}
      .kw .kw-reader-title{font-size:16px;line-height:1.45;padding-bottom:12px;border-bottom:1px solid var(--kw-border)}
      .kw-quote{margin:16px 0;padding-left:12px;border-left:2px solid var(--kw-accent);font-size:15px}
      .kw-quote .kw-text{line-height:1.7}.kw-reader>.kw-actions{justify-content:space-between}
      .kw-reader>.kw-actions button{border:0;color:var(--kw-accent);padding-inline:0}
      .kw-reader>.kw-actions button:hover,.kw-reader-back:hover{text-decoration:underline}
      .kw-management-top h3{font-size:20px}.kw-service-heading{font-size:13px;color:var(--kw-muted)}
      .kw-service-ready::before{content:'';display:inline-block;width:7px;height:7px;border-radius:50%;background:var(--kw-accent);margin-right:7px}
      .kw-library-directory{margin:12px 0 20px}.kw-library-directory ul,.kw-inventory-rows{list-style:none;margin:0;padding:0}
      .kw-library-labels,.kw-library-directory li{display:grid;grid-template-columns:minmax(0,1fr) 55px 90px 32px;align-items:center;gap:8px;padding:6px 8px;border-left:2px solid transparent}
      .kw-library-directory li,.kw-inventory-rows li{border-top:1px solid var(--kw-border)}
      .kw-library-labels,.kw-library-directory li>span{font-size:12px;color:var(--kw-muted)}
      .kw-library-directory li>button{border:0;text-align:left;overflow-wrap:anywhere;padding-left:0}.kw-library-directory li>button small{display:block}
      .kw-directory-detail{flex-wrap:wrap}.kw-directory-detail h3{overflow-wrap:anywhere;flex:1}
      .kw-inventory{margin-top:20px}.kw-inventory summary{overflow-wrap:anywhere;cursor:pointer;padding:8px 0}
      .kw-inventory summary small{display:block;padding-left:12px}.kw-attention{color:var(--dsw-alias-text-warning,#855b14)}
      .kw-provider-choices{border:0;padding:0;margin:12px 0}.kw-provider-choices legend{margin-bottom:4px}
      .kw-provider-choices label{display:flex;gap:6px;align-items:center;padding:7px 4px;border-bottom:1px solid var(--kw-border);cursor:pointer}
      .kw-provider-choices input{accent-color:var(--kw-accent)}
      [data-ds-dark-theme] .kw{--kw-reader-bg:#202923;--kw-accent:#71B8A1}
      [data-ds-dark-theme] .kw .kw-attention{color:#F2D48A}
    `;
    function Workbench(props) {
      const {runtime,tree,value}=props;
      const [filter,setFilter]=React.useState(''),[height,setHeight]=React.useState(35),[expanded,setExpanded]=React.useState(false),[notice,setNotice]=React.useState('');
      const [view,setView]=React.useState(value?.kind==='answer'||value?.answerCitation?'answers':'materials');
      const [wide,setWide]=React.useState(false),[projection,setProjection]=React.useState(null),[manageHere,setManageHere]=React.useState(false);
      const [originalKey,setOriginalKey]=React.useState(null),[openingPdf,setOpeningPdf]=React.useState(false);
      const split=React.useRef(null),reader=React.useRef(null),list=React.useRef(null),listPosition=React.useRef(null);
      const pdfRequest=React.useRef(null);
      const candidate=value?.kind==='source'?sourceCard(value.card):null;
      const selected=candidate?.excerpt?.trim()&&candidate.location&&candidate.citationOrigin!=='catalogue'?candidate:null;
      const key=selected?excerptKey(selected):null;
      const showList=!selected||wide&&!expanded;
      React.useEffect(()=>{
        if(value?.kind==='answer'||value?.answerCitation)setView('answers');
        else if(value?.kind==='source'||value?.kind==='materials'||value?.kind==='libraries')setView('materials');
        setExpanded(false);
      },[value]);
      React.useEffect(()=>{
        const node=split.current;if(!node)return;
        const update=()=>setWide(node.clientWidth>=600);update();
        if(typeof ResizeObserver!=='function')return;
        const observer=new ResizeObserver(update);observer.observe(node);return()=>observer.disconnect();
      },[manageHere]);
      React.useEffect(()=>{
        if(reader.current){
          reader.current.scrollTop=0;
          if(listPosition.current?.focusReader){listPosition.current.focusReader=false;reader.current.focus({preventScroll:true});}
        }
        setNotice('');
      },[key]);
      React.useEffect(()=>{setOriginalKey(null);setOpeningPdf(false);return()=>pdfRequest.current?.abort();},[key,props.active]);
      React.useEffect(()=>{
        if(!showList||!listPosition.current?.restore||!list.current)return;
        const saved=listPosition.current;saved.restore=false;list.current.scrollTop=saved.top;
        if(saved.trigger?.isConnected)saved.trigger.focus({preventScroll:true});else list.current.focus({preventScroll:true});
      },[showList,key]);
      const copy=async content=>{try{await navigator.clipboard.writeText(content);setNotice('已复制。');}catch{setNotice('复制失败，请手动选择原文复制。');}};
      const focusAnswer=value?.assistantMessageId||value?.answerCitation?.assistantMessageId||(tree.answers||[]).at(-1)?.assistantMessageId;
      const displayedAnswers=(tree.answers||[]).filter(row=>row.assistantMessageId===focusAnswer);
      const citationCount=displayedAnswers[0]?.citations.length||0;
      const answerHeading='本回答的 '+citationCount+' 条引用';
      const names=new Map((projection?.libraries||[]).map(lib=>[lib.id,lib.name]));
      const libraryName=group=>names.get(group.library)||group.name||'历史知识库';
      const groups=filterSources((tree.groups||[]).map(group=>({...group,name:libraryName(group)})),filter), count=(tree.groups || []).reduce((n,g)=>n+g.documents.length,0);
      const openSource=(event,card,answerCitation)=>{
        if(!props.active)return;
        listPosition.current={trigger:event?.currentTarget,top:list.current?.scrollTop||0,restore:false,focusReader:!wide};
        runtime.store.select(props.sessionId,{kind:'source',card,answerCitation});
      };
      const back=()=>{
        if(listPosition.current)listPosition.current.restore=true;
        else listPosition.current={top:0,restore:true};
        if(!wide)runtime.store.select(props.sessionId,view==='answers'?{kind:'answer',assistantMessageId:focusAnswer}:{kind:'materials'});
        setExpanded(false);
      };
      const selectView=next=>{
        if(value?.kind==='source')runtime.store.select(props.sessionId,next==='answers'?{kind:'answer',assistantMessageId:focusAnswer}:{kind:'materials'});
        setView(next);
      };
      const openManagement=()=>{if(!managementRuntime?.open())setManageHere(true);};
      const pdfEnhance=async()=>{
        if(!props.active||!selected?.originalPageRef||!selected.location.pdfPage||pdfRequest.current)return;
        const controller=new AbortController();pdfRequest.current=controller;setOpeningPdf(true);setNotice('正在核对原 PDF…');
        try{
          const target=await libraryRequest(props.sessionId,{libraryAction:'pdfTarget',reference:selected.originalPageRef,page:selected.location.pdfPage},controller.signal);
          if(!controller.signal.aborted){
            if(target.libraryId!==selected.libraryId||!target.documentId||!managementRuntime?.open({...target,sessionId:props.sessionId}))throw Error();
            setNotice('');
          }
        }catch(error){if(!controller.signal.aborted)setNotice(error.message==='PDF_ORIGINAL_CHANGED'?'原件版本已变化，请在知识库管理页核对更新。':'暂时无法核对原件，请在知识库管理页检查服务与库授权。');}
        finally{if(pdfRequest.current===controller){pdfRequest.current=null;if(!controller.signal.aborted)setOpeningPdf(false);}}
      };
      if(manageHere)return h('section',{className:'kw kw-management','aria-label':'知识库管理'},h('style',null,WORKBENCH_CSS),
        h('div',{className:'kw-management-top'},h('button',{type:'button',onClick:()=>setManageHere(false)},'返回来源')),
        h(PanelControls,{key:props.sessionId,sessionId:props.sessionId,active:props.active,management:true}));
      return h('section',{'aria-label':'知识库来源面板',className:'kw'},h('style',null,WORKBENCH_CSS),
        h(SourceLibraryControls,{sessionId:props.sessionId,active:props.active,projection,onProjection:setProjection,onManage:openManagement}),
        h('div',{role:'tablist','aria-label':'来源视图',className:'kw-tabs',hidden:!showList},...['answers','materials'].map((v,i)=>h('button',{key:v,id:'kw-tab-'+props.sessionId+'-'+v,role:'tab',type:'button','aria-selected':view===v,'aria-controls':'kw-list-'+props.sessionId,tabIndex:view===v?0:-1,onClick:()=>selectView(v),onKeyDown:e=>{if(['ArrowLeft','ArrowRight','Home','End'].includes(e.key)){e.preventDefault();const next=e.key==='Home'?'answers':e.key==='End'?'materials':v==='answers'?'materials':'answers';selectView(next);e.currentTarget.parentElement?.querySelector('[id$="-'+next+'"]')?.focus();}}},i?'会话资料':'回答引用'))),
        h('div',{className:'kw-split',ref:split},
          h('section',{ref:list,tabIndex:-1,hidden:!showList,className:selected?'kw-sources':'kw-sources kw-list-only',style:showList&&selected?{height:height+'%'}:undefined,'aria-label':'本会话来源树',id:'kw-list-'+props.sessionId,role:'tabpanel','aria-labelledby':'kw-tab-'+props.sessionId+'-'+view},
            view==='materials'?h('div',{className:'kw-heading'},h('strong',null,'会话资料'),h('small',null,'本会话涉及 '+count+' 份文档')):null,
            value.kind==='libraries'?h('details',null,h('summary',null,'历史列库'),h('small',null,value.ids.join('、'))):null,
            candidate&&!selected?h('p',{role:'status'},'此文档仅有目录信息，暂无原文摘录。'):null,
            view==='materials'?h('input',{className:'kw-search',type:'search',placeholder:'搜索本会话来源……','aria-label':'搜索本会话来源',value:filter,onChange:e=>setFilter(e.target.value)}):null,
            tree.pending ? h('small',{role:'status'},'正在取得资料…') : null,
            tree.kind==='loading'?h('p',{role:'status'},'正在加载会话来源…'):null,
            tree.kind==='unavailable'?h('p',{role:'alert'},'会话历史未加载。已有来源仍可查看。'):null,
            tree.updateFailed?h('p',{role:'alert'},'日志重建失败；保留上次有效资料，不保证为最新状态。'):null,
            tree.qualityDegraded?h('p',{role:'status'},'解析质量字段降级为未知：'+tree.qualityDegraded+' 项；已核验来源保留。'):null,
            tree.sourceRejected?h('p',{role:'alert'},'来源关键字段无效：拒绝 '+tree.sourceRejected+' 项。'):null,
            tree.recordFailures?h('p',{role:'alert'},'日志记录重建失败：'+tree.recordFailures+' 项。'):null,
            view==='answers'?h('section',{'aria-label':'本回答引用',className:'kw-answer-list'},h('h3',{className:'kw-paper-heading'},answerHeading),
              ...displayedAnswers.map(answer=>h(React.Fragment,{key:answer.assistantMessageId},
                ...answer.citations.map(citation=>{
                  const card=citation.unmatched?null:citation.card;
                  const current=value.answerCitation?.assistantMessageId===answer.assistantMessageId&&value.answerCitation.number===citation.number;
                  return h('button',{type:'button',key:citation.number,disabled:!props.active||!card,className:'kw-citation','aria-current':current?'true':undefined,onClick:e=>openSource(e,card,{number:citation.number,assistantMessageId:answer.assistantMessageId})},
                    h('span',{className:'kw-number'},'['+citation.number+']'),h('span',{className:'kw-doc-title'},card?.title||card?.fileName||citationFailure(citation)),
                    card?h('small',null,shortLocation(card)):null,card?h('span',{className:'kw-preview'},sourcePreview(card)):null);
                }))),
              !citationCount?h('p',{className:'kw-empty'},'此回答暂无可匹配的引用编号。'):null):null,

            ...(view==='materials'?groups:[]).map(group=>h('details',{key:group.library,open:true},h('summary',null,libraryName(group)),
              h('details',{className:'kw-history-id'},h('summary',null,'知识库详情'),h('small',null,'库 ID '+group.library)),
              ...group.documents.map(doc=>{
                const excerpts=doc.cards.filter(card=>card.location&&card.excerpt?.trim()&&card.citationOrigin!=='catalogue');
                if(!excerpts.length)return h('div',{key:doc.key,className:'kw-document'},h('span',{className:'kw-doc-title'},doc.title),h('small',null,'仅目录信息'));
                const name=doc.cards[0]?.fileName||'';
                return h('details',{key:doc.key,open:true,className:'kw-document'},
                  h('summary',null,h('span',{className:'kw-doc-title'},doc.title),h('small',null,(/\.md$/i.test(name)?'Markdown':/\.pdf$/i.test(name)?'PDF':'文档')+' · '+excerpts.length+' 条摘录')),
                  ...excerpts.map(card=>h('button',{key:excerptKey(card),type:'button',className:'kw-excerpt','aria-pressed':key===excerptKey(card),onClick:e=>openSource(e,card)},readableLocation(card),h('span',{className:'kw-preview'},sourcePreview(card)))));
              }))),
            view==='materials'&&!groups.length ? h('p',{className:'kw-empty'},filter?'没有匹配的已返回来源。':'尚无返回来源。工具返回后自动显示在这里。') : null,
            tree.hasMore ? h('small',null,'仅显示已加载的会话历史。') : null,
            ...(tree.failures || []).map((failure,index)=>h('details',{key:index},h('summary',null,'查询未完成 · '+failure.advice.category),h(FailureCard,{failure}))),
            h('details',{className:'kw-list-details'},h('summary',null,'资料操作'),
              view==='answers'&&(tree.answers||[]).length>1?h('select',{'aria-label':'选择回答来源',value:focusAnswer||'',onChange:e=>{if(props.active)runtime.store.select(props.sessionId,{kind:'answer',assistantMessageId:e.target.value});}},...(tree.answers||[]).slice(-32).map((answer,index)=>h('option',{key:answer.assistantMessageId,value:answer.assistantMessageId},'回答 '+(index+1)+(answer.questionTitle?' · '+answer.questionTitle:'')))):null,
              h('div',{className:'kw-actions'},h('button',{type:'button',disabled:!props.active||!runtime.reload,onClick:()=>setNotice(runtime.reload?.(props.sessionId)?'正在重绑会话数据；不会搜索或读取。':'重载次数已达上限或当前不可用，请刷新页面。')},'重新加载面板'),
                ...(view==='answers'?displayedAnswers:[]).flatMap(answer=>[h('button',{key:'answer',type:'button',onClick:()=>copy(readableAnswer(answer))},'复制答案'),h('button',{key:'audit',type:'button',onClick:()=>copy(JSON.stringify({sessionId:props.sessionId,...answer},null,2))},'复制审计记录')]))),
            notice&&showList&&!selected?h('p',{role:'status'},notice):null),
          showList&&selected ? h('div',{role:'separator','aria-label':'调整来源与阅读区高度','aria-orientation':'horizontal','aria-valuemin':20,'aria-valuemax':75,'aria-valuenow':height,tabIndex:0,className:'kw-divider',onKeyDown:e=>{if(['ArrowUp','ArrowDown','Home','End'].includes(e.key)){e.preventDefault();setHeight(v=>e.key==='Home'?20:e.key==='End'?75:Math.max(20,Math.min(75,v+(e.key==='ArrowUp'?-5:5))));}},onPointerDown:e=>e.currentTarget.setPointerCapture(e.pointerId),onPointerMove:e=>{if(e.currentTarget.hasPointerCapture(e.pointerId)&&split.current){const r=split.current.getBoundingClientRect();setHeight(Math.max(20,Math.min(75,(e.clientY-r.top)/r.height*100)));}},onPointerUp:e=>{if(e.currentTarget.hasPointerCapture(e.pointerId))e.currentTarget.releasePointerCapture(e.pointerId);}}) : null,
          selected?h('section',{className:'kw-reader',ref:reader,tabIndex:-1,'aria-label':'摘录阅读区'},
            !showList?h('button',{className:'kw-reader-back',type:'button',onClick:back},value.answerCitation&&citationCount?'‹ '+answerHeading:'返回列表'):null,
            h('div',{className:'kw-paper-meta'},value.answerCitation?h('span',{className:'kw-number','aria-label':'引用 ['+value.answerCitation.number+']'},'['+value.answerCitation.number+']'):null,h('small',null,shortLocation(selected))),
            h('h3',{key:'title',className:'kw-reader-title'},selected.title || selected.fileName || '原文摘录'),
            h('blockquote',{key:'text',className:'kw-quote'},readerSegments(text(selected.excerpt) || '本次调用没有返回摘录。').map((part,index)=>h(part.block?'pre':'div',{key:index,className:part.block?'kw-code':'kw-text'},part.text))),
            h('div',{className:'kw-actions'},selected.originalPageRef&&selected.location.pdfPage?h('button',{type:'button',disabled:!props.active,onClick:()=>setOriginalKey(v=>v===key?null:key)},originalKey===key?'收起原页':'查看原页'):null,
              h('button',{type:'button',onClick:()=>copy(text(selected.excerpt))},'复制摘录'),showList?h('button',{type:'button',onClick:()=>setExpanded(true)},'展开阅读'):null),
            originalKey===key?h(OriginalPage,{key:'pdf:'+key+':'+(selected.originalPageRef||''),card:selected,sessionId:props.sessionId,active:props.active}):null,
            h('details',{className:'kw-source-details'},h('summary',null,'来源详情'),h('small',null,readableLocation(selected)),statusRow({...selected,citationId:null,status:{...selected.status,identityDetail:null}}),
              h('button',{type:'button',onClick:()=>copy((selected.title||selected.fileName||'未命名来源')+' · '+readableLocation(selected))},'复制出处'),
              selected.contentSources.length?h('p',null,'摘录内容：'+selected.contentSources.map(kind=>({'native-text':'原生文字',caption:'图表题注',ocr:'OCR', 'mineru-text':'MinerU 抽取文字'})[kind]).join('、')):null,
              (selected.truncationNotices || []).includes('EXCERPT_INCOMPLETE_AT_EOF') ? h('p',{className:'kw-notice'},'已到文件末尾；文本末句可能不完整。') : (selected.truncationNotices || []).some(n=>n.startsWith('EXCERPT_TRUNCATED')) ? h('p',{className:'kw-notice'},'摘录尚未到句末，可能缺少条件或单位。') : null,
              selected.status.identityDetail?h('p',null,'身份详情：'+selected.status.identityDetail):null,h('p',null,'文件：'+(selected.relativePath || selected.fileName || '未知')),h('p',null,'版本：'+(selected.sourceVersion || '未知')),h('p',null,'引用标识：'+(selected.citationId||'未签发')),notices(selected),
              selected.originalPageRef&&selected.location.pdfPage&&managementRuntime?h('button',{type:'button',disabled:!props.active||openingPdf,onClick:pdfEnhance},'增强解析这份 PDF'):null),
            notice ? h('p',{role:'status'},notice) : null):null));
    }


    /** The tools whose results carry a source-card payload. */
    const TOOL_NAMES = ['knowledge_search', 'knowledge_find_documents', 'knowledge_list_documents', 'knowledge_read', 'knowledge_list_libraries'];

    /**
     * The failure display table. This is a deliberate **copy** of `FAILURE_ADVICE` in `src/failures.ts`:
     * this bundle can only resolve the shell's module table, so the two halves cannot import from each
     * other, and `tests/failure-cards.test.mjs` extracts both copies and asserts they agree.
     *
     * The copy is the point, not an accident: the card resolves every displayed word from **this** table by
     * code, so no text that travelled through the session log can reach the screen. A record can contribute
     * only a code (must be in this table), a `detail` (must match a strict token shape) and a `reference`
     * (must match the id shape).
     */
    const FAILURE_ADVICE = {
      KNOWLEDGE_LIBRARY_NOT_SELECTED: {
        category: '库范围不匹配',
        reason: '这次调用请求的知识库与当前会话选定的知识库不一致，插件在发出请求前就拒绝了它。',
        action: '用 /knowledge-use <库 ID> 把会话切到该库，或让调用改用当前会话已选定的库。',
      },
      KNOWLEDGE_REPEAT_REFUSED: {
        category: '重复失败已熔断',
        reason: '同一调用在连续失败后被插件停止，插件不再为它做任何工作。',
        action: '结束本轮并说明已知与未知，不要重复同一调用；换参数或换库都不会让同一个失败变成成功。',
      },
      KNOWLEDGE_TURN_LIMIT_REACHED: {
        category: '本轮工具调用已达上限',
        reason: '本轮对知识库工具的调用次数达到了插件设定的上限，后续调用不再发出请求、也不启动容器。',
        action: '用现有结果作答并说明缺口；需要继续检索时，在**新的一轮**里再发起。',
      },
      KNOWLEDGE_NOT_CONFIGURED: {
        category: '知识库服务未配置',
        reason: '插件没有拿到可用的服务地址或访问令牌，因此无法发起调用。',
        action: '按部署说明设置回环服务地址与访问令牌（两者都由部署侧的环境提供，面板不持有它们），然后重启宿主。',
      },
      KNOWLEDGE_SERVICE_UNREACHABLE: {
        category: '知识库服务不可达',
        reason: '插件无法连接到知识库服务，请求没有送达。',
        action: '请在知识库面板启动服务，确认可用后继续。',
      },
      KNOWLEDGE_SERVICE_TIMEOUT: {
        category: '知识库服务超时',
        reason: '知识库服务在超时时间内没有返回结果，插件已放弃这次调用。',
        action: '稍后重试；若反复超时，检查服务负载或改用更小的检索范围。',
      },
      KNOWLEDGE_SERVICE_UNAUTHORIZED: {
        category: '知识库服务拒绝鉴权',
        reason: '知识库服务拒绝了随请求发送的凭据。',
        action: '核对部署侧配置的访问令牌与服务端配置是否一致，然后重启宿主。',
      },
      KNOWLEDGE_BUILD_MISMATCH: {
    category: '知识库组件版本不一致',
    reason: '页面、插件、后端或隔离运行时未加载同一构建，本次知识操作已被拒绝。',
    action: '完成整套更新并重启后端与宿主，刷新页面后再试；已有任务仍可取消。',
  },
      KNOWLEDGE_SERVICE_UNAVAILABLE: {
        category: '知识库服务内部错误',
        reason: '知识库服务返回了服务端错误，这次调用没有结果。',
        action: '查看服务端日志后重试；这不代表库中没有相关资料。',
      },
      KNOWLEDGE_REQUEST_CANCELLED: {
        category: '调用已取消',
        reason: '调用在完成前被取消（通常是本轮被停止）。',
        action: '需要该结果时重新发起调用。',
      },
      KNOWLEDGE_SOURCE_CHANGED: {
        category: '原文已变更',
        reason: '这个文件自标识签发之后已经改变，插件不会用旧标识读取新内容。',
        action: '重新检索以获得新的标识，再读取；不要沿用旧标识。',
      },
      KNOWLEDGE_SOURCE_UNAVAILABLE: {
        category: '原文不可用',
        reason: '标识本身有效，但它指向的原文文件当前不可读（已移出库、被替换为链接、超过大小上限或不可访问）。',
        action: '确认该文件仍在库内且未被移动；需要时重建目录后再定位。',
      },
      KNOWLEDGE_QUOTA_EXHAUSTED: {
        category: '额度已用尽',
        reason: '这次调用被额度限制拒绝：服务报告的额度已经用尽（读取会话额度、提供方预算或结果保留容量），具体是其中哪一项由下方说明里的服务码指出。',
        action: '先看说明里的服务码：读取额度到顶时等到新会话或提高限额；提供方预算到顶时必须等配置或新窗口，短暂等待不会恢复。不要针对目录或读取的限额说"本轮其余调用都会失败"，那与搜索锁无关。',
      },
      KNOWLEDGE_RATE_LIMITED: {
        category: '请求被限流（原因未识别）',
        reason: '服务以 HTTP 429 拒绝了这次调用，但**没有**给出本插件能识别的机器码，因此具体原因未识别：既不确定是并发占用，也不确定是读取额度或提供方额度。',
        action: '如实报告"被限流且原因未识别"，等待状态变化后由用户决定是否重试；不要换 FAST/DEEP、不要用 shell 等待、不要据此断定库中没有资料。若服务是新版本，卡片上的服务码会指出具体类别。',
      },
      KNOWLEDGE_QUERY_NOT_TERMINAL: {
        category: '作业尚未收口', reason: '作业或本地写入者尚未结束，不能确认终态或释放占用。',
        action: '保留当前作业并查询状态；需要停止时使用取消入口，不要立即重送查询。',
      },
      KNOWLEDGE_QUERY_RESULT_RELEASED: {
        category: '结果已释放', reason: '这次逻辑提交已执行，结果已确认或租约到期释放；重送不会再次执行。',
        action: '查看已保存的结果；确需新查询时发起新的提交，不要重用旧 requestId。',
      },
      KNOWLEDGE_QUERY_BUSY: {
        category: '当前已有查询在运行',
        reason: '服务一次只允许一个查询在运行，因此这次提交没有被接纳；这是并发占用，不是额度耗尽，也不是库中没有资料。',
        action: '不要换模式（FAST/DEEP）重发，也不要靠 shell 等待：占用不会因此解除。按下方说明里的作业状态有界地再查一次，或等待正在运行的查询结束后再提交。',
      },
      KNOWLEDGE_REQUEST_REJECTED: {
        category: '请求被拒绝',
        reason: '知识库服务拒绝了这次请求的参数或目标（例如库不存在或请求不合法）。',
        action: '核对该调用的库 ID 与参数，然后重试。',
      },
      KNOWLEDGE_READ_RANGE_INVALID: {
        category: '读取范围超出文件',
        reason: '这次读取请求的起始行超出了该文件的实际行数，服务在读取内容前拒绝了它，没有返回任何正文。',
        action: '按下方给出的文件行数改小 startLine（1 基，且不超过该行数）后重试一次；也可以用上一条结果里的短引用续读，不必猜行号。',
      },
      KNOWLEDGE_READ_REQUEST_INVALID: {
        category: '读取请求参数不合法',
        reason: '这次读取请求的标识或参数不构成一次合法的读取，服务在打开文件前拒绝了它。',
        action: '按下方给出的固定原因修正参数：线号问题改 startLine；标识问题改用刚返回的短引用重新定位。',
      },
      KNOWLEDGE_REF_KIND_CONFLICT: {
        category: '引用类型与定位参数冲突',
        reason: '这次调用同时给了"续读引用"（nextRef，绑定到窗口结束位置）和 startLine（要求从另一行开始），两者是互相矛盾的指令，插件在发出请求前就拒绝了它。',
        action: '要接着上次的位置读，就去掉 startLine；要跳到某一行，就用同一文件的"文档引用"（readRef，卡片上会给出可用的那个）。',
      },
      KNOWLEDGE_PARAMETER_OUT_OF_RANGE: {
        category: '参数超出允许范围',
        reason: '这次调用的某个参数超出了插件声明的取值范围，插件在发出请求前就拒绝了它，服务没有收到任何内容。',
        action: '按工具说明中给出的整数范围修正该参数后重试；插件不会把越界值静默改成边界值。',
      },
      KNOWLEDGE_READ_REF_UNKNOWN: {
        category: '读取引用已失效',
        reason: '这个短引用在当前插件实例里找不到对应项——引用是进程内、有界的，宿主或插件重载、条目被淘汰、或者它本来就不是本插件签发的，都会是这个结果。',
        action: '重新用 knowledge_find_documents 或 knowledge_search 定位该文件以取得新引用；不要凭记忆改写引用，它不会解析成别的文件。',
      },
      KNOWLEDGE_READ_REF_FOREIGN: {
        category: '读取引用不属于本会话',
        reason: '这个短引用是为另一个会话、工作区或知识库签发的，插件不会把它重定向到当前库里的同名文件。',
        action: '在本次会话范围内重新定位该文件；跨会话共享引用是不被支持的。',
      },
      KNOWLEDGE_HANDLE_INVALID: {
        category: '文件标识无效',
        reason: '随调用提交的文件标识不是本服务为该工作区与该库签发过的标识（被改写、被截断，或属于另一个工作区/库）；服务按签名拒绝，因此没有读取任何内容。',
        action: '重新定位或检索该文件以取得新的标识/短引用；这次失败不代表文件已删除或库中没有该资料。',
      },
      KNOWLEDGE_UNKNOWN: {
        category: '未知错误',
        reason: '这次调用以插件没有归类的错误结束，因此不提供具体原因。',
        action: '把下面的关联 ID 提供给维护者，并附上复现步骤。',
      },
    };

    /**
     * The declared sets the host half uses. A rendered "说明" line is assembled from members of these sets and
     * from numbers; there is no free-text field and no pattern to pass, so a secret cannot be hidden in one.
     */
    const SAFE_REFERENCE = /^k-[0-9a-z]{8}$/;
    /** The short-reference shape, mirroring `src/refs.ts`; the only non-numeric field a detail may render. */
    const SAFE_SHORT_REF = /^kref-[A-Za-z0-9_-]{8,32}$/;
    const SAFE_HOST_CODE = /^[A-Za-z0-9._:-]{1,40}$/;

    /**
     * The declared sets the host half uses. Membership in one of these is the *only* way a value becomes part
     * of a rendered sentence - there is no free-text field and no pattern to pass.
     * `tests/failure-cards.test.mjs` asserts both halves declare the same members.
     */
    const FAILURE_LAYERS = ['plugin', 'transport', 'service', 'host'];
    const SERVICE_CODES = ['BUILD_MISMATCH', 'RUNTIME_BUILD_MISMATCH', 'SOURCE_VERSION_CHANGED', 'READ_SOURCE_VERSION_MISMATCH', 'READ_HANDLE_INVALID',
      'READ_HANDLE_FOREIGN', 'READ_FILE_UNAVAILABLE', 'READ_REQUEST_INVALID', 'READ_RANGE_INVALID',
      'READ_LIMIT_EXCEEDED', 'RESULT_CAPACITY', 'CATALOG_UNAVAILABLE', 'CATALOG_UNREADABLE',
      'CATALOGUE_REQUEST_INVALID', 'CATALOGUE_CHANGED', 'DOCUMENT_NOT_READABLE', 'DOCUMENT_CHANGED',
      'NO_CATALOG_MATCH', 'UNKNOWN_LIBRARY',
      // The query lifecycle's own codes. They exist because one HTTP 429 used to mean all of these at once:
      // a job already running, a full result store, a spent provider budget, and a spent read budget are
      // different facts with different next steps, and the client now reports which one it was told.
      'QUERY_BUSY', 'PROVIDER_QUOTA_EXHAUSTED', 'UNKNOWN_RATE_LIMIT',
      'WORKER_NO_RESULT', 'WORKER_EXITED', 'ISOLATION_UNAVAILABLE', 'QUERY_REQUEST_CONFLICT', 'QUERY_REQUEST_CAPACITY', 'QUERY_RESULT_RELEASED', 'QUERY_NOT_TERMINAL',
      'QUERY_REQUEST_INVALID', 'REAL_DATA_UNAUTHORIZED'];
    const FAILURE_TOOLS = ['knowledge_list_libraries', 'knowledge_search', 'knowledge_find_documents',
      'knowledge_list_documents', 'knowledge_read'];
    /**
     * The parameter names the host half may report. A closed set for the same reason as the tool set: a
     * refusal names the offending parameter, and it must have no way to name anything else.
     */
    const FAILURE_PARAMETERS = ['libraryId', 'query', 'mode', 'doi', 'title', 'authors', 'year', 'fileName',
      'limit', 'offset', 'catalogueVersion', 'ref', 'fileHandle', 'cursor', 'sourceVersion', 'startLine',
      'maxChars', 'maxLines', 'overlapLines'];
    /**
     * The recoverable-read facts, mirrored from `READ_REFUSAL_REASONS` / `READ_SUGGESTED_ACTIONS` in
     * `src/failures.ts` (and, on the service side, `engine/reader.py`). A member of one of these sets is the
     * only thing the corresponding line can render; anything else is dropped rather than displayed.
     *
     * The trailing members are the plugin's own (`PLUGIN_REF_REASONS` / `PLUGIN_REF_ACTIONS` there): facts the
     * plugin decides before any request, which the service can never send. They are declared in the same sets
     * here because a card renders by membership, and a refusal is a refusal wherever it was decided.
     */
    const READ_REFUSAL_REASONS = ['START_LINE_INVALID', 'START_LINE_PAST_END', 'START_OUTSIDE_FILE',
      'CURSOR_OUTSIDE_FILE', 'IDENTIFIER_MISSING', 'IDENTIFIER_CONFLICT', 'PARAMETER_TYPE_INVALID',
      'CONTINUATION_REF_WITH_START_LINE'];
    const READ_SUGGESTED_ACTIONS = ['CORRECT_START_LINE', 'LOCATE_AGAIN', 'CORRECT_PARAMETER',
      'USE_DOCUMENT_REF', 'DROP_START_LINE'];
    /**
     * The submission lifecycle, mirrored from `QUERY_PHASES` / `JOB_STATES` in `src/failures.ts`.
     *
     * `JOB_STATES` is what the **service** may answer with, so membership here is also the check that a state
     * this build does not know is dropped rather than rendered raw.
     */
    const QUERY_PHASES = ['submitting', 'accepted', 'polling', 'cancelling', 'completed', 'failed',
      'cancelled', 'unknown'];
    const JOB_STATES = ['received', 'accepted', 'running', 'cancelling', 'completed', 'failed',
      'cancelled', 'unknown'];
    /** The request id shape, mirroring `src/client.ts` / `SAFE_REQUEST_ID` in `src/failures.ts`. */
    const SAFE_REQUEST_ID = /^kq-[0-9a-z]{8,32}$/;

    /** A member of a declared set, a safe integer, or null. Nothing else can become a rendered value. */
    function member(value, set) {
      return typeof value === 'string' && set.indexOf(value) !== -1 ? value : null;
    }
    function count(value) {
      return typeof value === 'number' && Number.isSafeInteger(value) ? value : null;
    }
    /**
     * A line number or a line count: a non-negative integer, or null.
     *
     * Separate from `count` because a negative number is a valid integer and would otherwise render as if it
     * had been a real line - "请求起始行 -3" is not a statement about any file.
     */
    function line(value) {
      const number = count(value);
      return number !== null && number >= 0 ? number : null;
    }

    /**
     * The rendered context line, built by THIS half from typed fields.
     *
     * The host half sends `{layer, httpStatus, serviceCode, tool, parameter, chain, occurrences, used, max,
     * evidence, documents, reason, requestedStartLine, fileLines, suggestedAction}` and nothing else, so this
     * function has no text input to sanitise: every part of the sentence comes from a member of a set above or
     * from a number. A value that is not a member is dropped, not cleaned.
     */
    function describeDetail(raw) {
      const detail = raw && typeof raw === 'object' ? raw : {};
      const parts = [];
      const status = count(detail.httpStatus);
      if (status !== null) parts.push('HTTP ' + status);
      const serviceCode = member(detail.serviceCode, SERVICE_CODES);
      if (serviceCode) parts.push('服务码 ' + serviceCode);
      const layer = member(detail.layer, FAILURE_LAYERS);
      if (layer && layer !== 'plugin') parts.push('层 ' + layer);
      const tool = member(detail.tool, FAILURE_TOOLS);
      if (tool) parts.push('工具 ' + tool);
      const parameter = member(detail.parameter, FAILURE_PARAMETERS);
      if (parameter) parts.push('参数 ' + parameter);
      // The recoverable-read facts: the fixed reason, the file's own line count and the suggested action.
      // Each is a member of a set above or a non-negative integer, so this line is assembled rather than
      // sanitised - the same rule as every other part of this sentence.
      const reason = member(detail.reason, READ_REFUSAL_REASONS);
      if (reason) parts.push('原因 ' + reason);
      const requestedStartLine = line(detail.requestedStartLine);
      if (requestedStartLine !== null) parts.push('请求起始行 ' + requestedStartLine);
      const fileLines = line(detail.fileLines);
      if (fileLines !== null) parts.push('文件行数 ' + fileLines);
      const suggestedAction = member(detail.suggestedAction, READ_SUGGESTED_ACTIONS);
      if (suggestedAction) parts.push('建议动作 ' + suggestedAction);
      // The one rendered value that is not a number or a set member: a short reference, which must match the
      // reference shape to appear at all. It is what makes the conflict refusal actionable on the card too.
      const suggestedRef = typeof detail.suggestedRef === 'string' && SAFE_SHORT_REF.test(detail.suggestedRef)
        ? detail.suggestedRef : null;
      if (suggestedRef) parts.push('可改用引用 ' + suggestedRef);
      const chain = member(detail.chain, ['identical', 'consecutive']);
      const occurrences = count(detail.occurrences);
      if (chain && occurrences !== null) parts.push(chain + ' × ' + occurrences);
      const used = count(detail.used);
      const max = count(detail.max);
      if (used !== null && max !== null) parts.push('本轮已用 ' + used + ' / 上限 ' + max);
      // The deterministic half of the closing story: what the stopped turn had actually obtained.
      const evidence = count(detail.evidence);
      const documents = count(detail.documents);
      const reads = count(detail.reads);
      if (evidence !== null || documents !== null || reads !== null) {
        parts.push('本轮已取得 检索结果 ' + (evidence || 0) + ' 条 / 目录项 ' + (documents || 0)
          + ' 条 / 读取窗口 ' + (reads || 0) + ' 个');
      }
      // The submission's own lifecycle, when the failure happened around a query. Every field is a member of
      // a set above or the client's own request id, which must match the id shape to render at all - so this
      // line says which submission is unresolved without any text being able to travel through it.
      const query = detail.query && typeof detail.query === 'object' ? detail.query : null;
      if (query) {
        const facts = [];
        if (typeof query.requestId === 'string' && SAFE_REQUEST_ID.test(query.requestId)) {
          facts.push('请求 ID ' + query.requestId);
        }
        const phase = member(query.phase, QUERY_PHASES);
        if (phase) facts.push('阶段 ' + phase);
        const jobState = member(query.jobState, JOB_STATES);
        if (jobState) facts.push('作业状态 ' + jobState);
        if (typeof query.cancellationConfirmed === 'boolean') {
          facts.push(query.cancellationConfirmed ? '取消已确认' : '取消未确认');
        }
        if (facts.length) parts.push(facts.join('，'));
      }
      return parts.length ? parts.join('｜') : null;
    }

    /**
     * The failure a settled call should be shown as, or null when there is none.
     *
     * Two sources, checked in order:
     *
     * 1. `meta.failure` — written by this plugin when it **stopped** a call itself. A stop has to travel as a
     *    successful result to reach the host's `concludeTurn()`, so this is where its record lives.
     * 2. `block.error.code` — the host's structured `{name, code}` for a **thrown** failure. That is the
     *    standard path, and the reason every failure is thrown as a `HarnessError` rather than a plain
     *    `Error` (a plain error carries no code).
     *
     * A missing or unrecognised code still produces a card: an unknown failure must never be silently
     * rendered as an empty successful row.
     */
    function safeBudget(value) {
      if(!value || !Number.isSafeInteger(value.used) || value.used<0 || !Number.isSafeInteger(value.max) || value.max<1 || value.max>30)return null;
      const result={used:value.used,max:value.max};
      if(value.activity?.scope==='turn' && ['attempts','httpRequests','searches','reads'].every(k=>Number.isSafeInteger(value.activity[k]) && value.activity[k]>=0))
        result.activity={scope:'turn',attempts:value.activity.attempts,httpRequests:value.activity.httpRequests,searches:value.activity.searches,reads:value.activity.reads};
      return result;
    }
    function failureOf(block) {
      if (!block || block.kind !== 'tool-result' || block.parentCallId !== undefined) return null;
      const meta = block.meta && typeof block.meta === 'object' ? block.meta : null;
      let stored = meta && meta.failure && typeof meta.failure === 'object' ? meta.failure : null;
      if (!stored && (block.isError === true || block.error)) {
        const match=(toolText(block) || '').match(/KNOWLEDGE_FAILURE_FACTS=(\{[^\n]{1,8192}\})/);
        try {const value=JSON.parse(match?.[1] || 'null');if(value && Object.prototype.hasOwnProperty.call(FAILURE_ADVICE,value.code)
          && (!block.error?.code || value.code===block.error.code))stored=value;} catch {}
      }
      const storedCode = stored && typeof stored.code === 'string' ? stored.code : null;
      const hostCode = block.error && typeof block.error.code === 'string' ? block.error.code : null;
      const code = storedCode && Object.prototype.hasOwnProperty.call(FAILURE_ADVICE, storedCode) ? storedCode
        : hostCode && Object.prototype.hasOwnProperty.call(FAILURE_ADVICE, hostCode) ? hostCode : null;
      // The call id is a host-assigned handle for exactly this call and appears in the session log, so it is
      // a real correlation id when the plugin has none of its own to offer.
      const callId = typeof block.callId === 'string' && SAFE_HOST_CODE.test(block.callId) ? block.callId.slice(0, 40) : null;
      const reference = stored && typeof stored.reference === 'string' && SAFE_REFERENCE.test(stored.reference)
        ? stored.reference
        : callId;
      if (code) {
        return {
          code,
          advice: stored?.detail?.query?.cancellationConfirmed === false && !['completed','failed','cancelled'].includes(stored?.detail?.query?.phase)
            ? {...FAILURE_ADVICE[code],action:'先检查本会话作业状态并恢复取消确认；未确认收口前不要立即重发。'}
            : FAILURE_ADVICE[code],
          detail: describeDetail(stored && stored.detail),
          budget: safeBudget(stored?.budget) || safeBudget(stored?.detail),
          reference,
          // The host records `name`/`code` for a thrown failure; neither is a message, and both are bounded.
          hostCode: code === 'KNOWLEDGE_UNKNOWN' ? null : (hostCode || null),
        };
      }
      // `meta.failure` being present at all is the plugin saying "this call was stopped". An unrecognised
      // code inside it is still a failure, so it renders the generic statement rather than falling through to
      // the source path and being reported as an empty result.
      if (stored || block.isError || block.error) {
        return { code: 'KNOWLEDGE_UNKNOWN', advice: FAILURE_ADVICE.KNOWLEDGE_UNKNOWN, detail: null, reference, hostCode: null };
      }
      return null;
    }

    const IDENTITY_LABEL = {
      verified: '身份已核验',
      partial: '身份部分核验',
      conflict: '身份存在冲突',
      undetermined: '身份未确定',
      'not-assessed': '身份未核验',
    };

    const ORIGIN_LABEL = {
      engine: '引擎原文片段',
      'engine-fragment': '引擎片段',
      'source-window': '父进程窗口（非最小片段）',
      read: '本次读取',
      catalogue: '目录定位',
    };

    /**
     * The persisted `presentationMeta` payload of one settled call, or null.
     *
     * A card is only drawn for a settled, successful ROOT call: a running call has no result yet, a
     * failed one has no sources, and a nested dispatch (parentCallId set) is rendered by its own parent
     * row rather than as a duplicate card here.
     */
    function readPayload(block) {
      if (!block || block.kind !== 'tool-result' || block.isError || block.parentCallId !== undefined) return null;
      const meta = block.meta;
      if (!meta || typeof meta !== 'object' || !Array.isArray(meta.sources)) return null;
      const sources=[],rejectedSources=[];for(const raw of meta.sources){const card=sourceCard(raw);if(card)sources.push(card);else rejectedSources.push({citationId:/^ksrc-[a-f0-9]{16}$/.test(raw?.citationId||'')?raw.citationId:null});}return {...meta,sources,rejectedSources,invalidSources:rejectedSources.length};
    }

    /** Plain-text-safe string, or null. Never trusts a field to be the type it should be. */
    function text(value) {
      return typeof value === 'string' && value.trim() !== '' ? value : null;
    }

    /** One line of a card: label plus value, both plain text children. */
    function field(label, value, key) {
      return h('div', { key, style: S.field },
        h('span', { style: S.label }, label),
        h('span', { style: S.value }, value));
    }

    /** The status axes, rendered as three separate statements so they cannot be read as one verdict. */
    function statusRow(card) {
      const citation = /^ksrc-[a-f0-9]{16}$/.test(card.citationId || '') ? card.citationId : null;
      const status = card.status || {};
      const identity = IDENTITY_LABEL[status.identity] || String(status.identity || '未核验');
      const identityDetail = text(status.identityDetail);
      return h('div', { style: S.statusRow },
        citation ? h('span',null,'来源标识：'+citation) : null,
        h('span', { style: S.axisIdentity },
          identity, identityDetail ? '（' + identityDetail + '）' : ''),
        h('span', { style: status.locationVerified ? S.axisOk : S.axisUnknown },
          status.locationVerified ? '位置已核验' : '位置未核验'),
        h('span', { style: S.axisUnknown }, '支持：未评估'));
    }

    /**
     * Where the quote sits, and the reason when no page can be given.
     *
     * Only a map the record vouched for produces a page. A line of the document that looks like the
     * extraction's marker is shown at most as a diagnostic hint explicitly marked "未采信": it is never a
     * page and never a jump target, because any document can contain such a line.
     */
    function locationText(card) {
      const location = card.location;
      // Two different facts, two different sentences. "No location because this call did not read" is only
      // true when the call really returned no window; a call whose catalogue entry refused the read says so,
      // because the old wording covered a refusal with "not read yet".
      const notices = Array.isArray(card.truncationNotices) ? card.truncationNotices : [];
      if (!location) {
        if (notices.indexOf('DOCUMENT_NOT_READABLE') !== -1) {
          return '位置：本次未读取到正文（目录定位认为该文件当前不可读），因此没有位置信息';
        }
        return '位置：本次调用尚未读取，无位置信息';
      }
      const lines = '抽取文本第 ' + location.startLine + '–' + location.endLine + ' 行';
      let clause;
      if (location.kind === 'pdf-page' && location.pdfPage !== null && location.pdfPage !== undefined) {
        // One number would describe only the first line while reading as if it covered the range, so a
        // window that crosses a page boundary says so.
        const end = location.pdfPageEnd === null || location.pdfPageEnd === undefined ? location.pdfPage : location.pdfPageEnd;
        clause = end === location.pdfPage ? 'PDF 第 ' + location.pdfPage + ' 页'
                                         : 'PDF 第 ' + location.pdfPage + '–' + end + ' 页，跨页';
        clause += '，来自抽取映射';
      } else if (location.pageSource === 'map-gap') {
        clause = '抽取映射未覆盖该行（映射缺口）';
      } else if (location.pageSource === 'map-unusable') {
        clause = '页码映射不可用（与当前文本/PDF 版本不匹配或已损坏），不回退到正文标记';
      } else if (location.pageSource === 'unmapped') {
        clause = '页码映射未建立（该 PDF 尚无抽取映射）';
      } else if (location.pageSource === 'not-pdf') {
        clause = '非 PDF 来源，只给行号';
      } else {
        clause = '无页码';
      }
      const hint = location.pageHint === null || location.pageHint === undefined
        ? ''
        : '；正文另有一行疑似标记称第 ' + location.pageHint + ' 页，未采信';
      // Only say "text coordinates are all there is" when that is true: appending it to a mapped page would
      // contradict the page in the same breath.
      const coordinate = location.pdfPage === null || location.pdfPage === undefined
        ? '，只能给抽取文本坐标'
        : '，行号坐标空间为抽取文本';
      return '位置：' + lines + '（' + clause + coordinate + hint + '）';
    }

    /** The truncation and refusal notices, verbatim from the card. Absent means absent. */
    function notices(card) {
      const extra=[];
      if(card.contentWarnings?.includes('POSSIBLE_MATH_LOSS'))extra.push('疑似数学内容缺失；丢失层未知，不补造公式');
      if(['metadata','body','code','references','unknown'].includes(card.structureType))extra.push('窗口结构：'+card.structureType+'（不代表支持结论）');

      const list = Array.isArray(card.truncationNotices) ? card.truncationNotices.filter(t => typeof t === 'string') : [];
      if (!card.truncated && list.length === 0 && !extra.length) return null;
      return h('div', { style: S.warning },
        '截断/质量提示：' + [...list,...extra].join('、'),
        card.truncated && list.length === 0 ? '（结果被截断，以上不是全部）' : '');
    }

    /** One candidate row, for "查看候选差异": identity, why it matched, why it might not. */
    function candidateRow(card, index) {
      const matched = Array.isArray(card.matched) ? card.matched : [];
      const mismatched = Array.isArray(card.mismatched) ? card.mismatched : [];
      const conflicts = Array.isArray(card.conflicts) ? card.conflicts : [];
      return h('div', { key: 'candidate-' + index, style: S.candidate },
        h('div', { style: S.candidateHead },
          (card.title || card.fileName || card.documentId || '候选 ' + (index + 1))),
        h('div', { style: S.sub },
          '身份：' + (IDENTITY_LABEL[card.status && card.status.identity] || '未核验')
          + '｜匹配：' + (matched.length ? matched.join('、') : '无')
          + '｜不一致：' + (mismatched.length ? mismatched.join('、') : '无')
          + (conflicts.length ? '｜冲突记录 ' + conflicts.length + ' 条' : '')),
        h('div', { style: S.sub },
          '文件 ' + (card.fileName || '（未知）')
          + (card.sourceVersion ? '｜版本 ' + String(card.sourceVersion).slice(0, 12) : '｜未签发版本（本次不可读）')));
    }

    /**
     * The failure card.
     *
     * Deliberately unlike the source card: no excerpt, no location, no status axes, no "引用已核验" - a call
     * that returned no sources has nothing to verify, and borrowing the success vocabulary would be a lie.
     * Every word comes from the table above; the record supplied a code, at most a short detail, and a
     * reference id.
     */
    function FailureCard(props) {
      const failure = props.failure;
      const children = [
        h('div', { key: 'head', style: S.head },
          h('strong', { style: S.title }, '知识库调用失败：' + failure.advice.category),
          h('span', { style: S.failureBadge }, '失败')),
        // The machine-readable code, shown as itself. It is a member of the closed table above — a record whose
        // code is not in that table never reaches this component — so this line can carry no text that travelled
        // through the session log. It was missing until a real run: the ceiling card said "本轮已用 7 / 上限 6"
        // and nothing else, so a reader could not name the failure the plugin had already recorded.
        field('错误码', failure.code, 'code'),
        field('类别', failure.advice.category, 'category'),
        field('原因', failure.advice.reason, 'reason'),
        field('建议', failure.advice.action, 'action'),
      ];
      if (failure.detail) children.push(field('说明', failure.detail, 'detail'));
      if (failure.reference) children.push(field('关联 ID', failure.reference, 'reference'));
      if (failure.hostCode) children.push(field('宿主错误码', failure.hostCode, 'host-code'));
      children.push(h('div', { key: 'note', style: S.sub },
        '本次调用没有返回任何来源，也没有可核验的引用；上面的类别与建议不改变这一点。'));
      return h('div', { className:'kw-failure', style: S.cardFailure }, children);
    }

    /** One card body. All state is local and display-only; nothing here can reach the Agent. */
    function CardBody(props) {
      const card = props.card;
      const [openContext, setOpenContext] = React.useState(false);
      const [openCandidates, setOpenCandidates] = React.useState(false);
      const all = props.all;
      const origin = ORIGIN_LABEL[card.citationOrigin] || (card.citationOrigin ? String(card.citationOrigin) : '未标注');

      const children = [
        h('div', { key: 'head', style: S.head },
          h('strong', { style: S.title }, card.title || '（目录无标题）'),
          // The badge states what this call produced, from the notice list the service actually sent: the
          // previous test read a `readable` field that no card carries, so it always said "来源" - true by
          // luck for a read, wrong for a catalogue entry that could not be read.
          h('span', { style: S.badge },
            (Array.isArray(card.truncationNotices) && card.truncationNotices.indexOf('DOCUMENT_NOT_READABLE') !== -1)
              ? '目录命中｜不可读' : '来源')),
        h('details',{key:'audit'},h('summary',null,'定位与审计详情'),
          field('文件', (card.fileName || card.relativePath || '未知'), 'file'),
          field('知识库', String(card.libraryId || '未知'), 'library'),
          field('来源', origin + '｜版本 ' + (card.sourceVersion ? String(card.sourceVersion).slice(0, 12) : '（无）'), 'version'),
          field('引用标识',card.citationId||'未签发','citation'),
          field('解析质量', formatParseQuality(card.parseQuality), 'quality')),
        h('div', { key: 'location', style: S.field }, h('span', { style: S.label }, '位置'), h('span', { style: S.value }, locationText(card))),
        statusRow({...card,citationId:null}),
        h('blockquote', { key: 'excerpt', style: S.quote }, text(card.excerpt) || '（本次调用没有包含摘录）'),
      ];
      const notice = notices(card);
      if (notice) children.push(notice);

      if (props.openPanel) children.push(h('button', {
        key: 'open-source-panel', type: 'button', style: S.button,
        onClick: props.openPanel, 'aria-label': '在右栏查看来源',
      }, '在右栏查看来源'));
      const isRead = card.citationOrigin === 'read';
      children.push(h('div', { key: 'actions', style: S.actions },
        h('button', {
          type: 'button', style: S.button,
          onClick: () => setOpenContext(v => !v),
          // The label says what it does: it expands content this call ALREADY returned. It is not a read,
          // and calling it "context" invited exactly that misreading.
        }, openContext ? '收起已返回内容' : '展开已返回内容'),
        h('button', {
          type: 'button', style: S.button,
          onClick: () => setOpenCandidates(v => !v),
          disabled: all.length < 2,
        }, '查看候选差异（' + all.length + '）'),
        h('button', {
          type: 'button', style: S.buttonDisabled, disabled: true,
          title: '宿主没有“用默认程序打开某个文件”的能力：它的 open-in-app 只能把某个已存在的目录交给资源管理器/编辑器/终端，'
            + '对文件无效，交给它一个文件夹又会把整个目录暴露给读者，因此本轮保持禁用而不做不安全绕过。',
        }, '打开原件（宿主不支持，未接入）')));

      // The other concept, kept on its own line and never a button, so "读取" and "展开" cannot be confused:
      // only a real `knowledge_read` call is a read, and only the main Agent can make one.
      children.push(h('div', { key: 'read-note', style: S.sub },
        isRead
          ? '本次读取返回的窗口（knowledge_read 已由主 Agent 发起）。继续读取需主 Agent 再次调用 knowledge_read。'
          : '本次检索只返回上述摘录，未读取原文；读取原文需主 Agent 调用 knowledge_read。本面板不发起任何请求。'));

      if (openContext) {
        children.push(h('div', { key: 'context', style: S.panel },
          h('div', null, '以下内容就是这次调用的返回值，展开不向服务发起任何请求，也不会把原文送进对话。'),
          card.excerpt ? h('pre', { style: S.pre }, card.excerpt) : null,
          card.location && card.location.startChar !== undefined
            ? h('div', { style: S.sub }, '码点偏移：' + card.location.startChar + '–' + card.location.endChar + '（Unicode 码点，0 基半开）')
            : null));
      }
      if (openCandidates) {
        children.push(h('div', { key: 'candidates', style: S.panel },
          h('div', null, '本次调用返回的候选（不自动选取第一个）：'),
          all.map(candidateRow)));
      }
      return h('div', { style: S.card }, children);
    }

    /**
     * The tool text of one settled call, as plain text, or null.
     *
     * The library-list card needs the tool's own output to say which libraries it listed, and the host hands it
     * over as content parts. Only text parts are read, and nothing is executed or parsed as anything but JSON.
     */
    function toolText(block) {
      const content = block && block.content;
      if (typeof content === 'string') return content;
      if (Array.isArray(content)) {
        const parts = content.filter(part => part && part.type === 'text' && typeof part.text === 'string');
        return parts.length ? parts.map(part => part.text).join('') : null;
      }
      return null;
    }

    /** A library id, bounded and printable; anything else is dropped rather than shown. */
    function libraryId(value) {
      if (typeof value !== 'string') return null;
      const trimmed = value.trim();
      return trimmed !== '' && trimmed.length <= 64 ? trimmed : null;
    }

    /**
     * The card for a call that lists libraries.
     *
     * It is not a source card and it is not a zero-result card: listing the libraries this session may use
     * produces no sources and cannot "miss" a document, so the zero-result wording was wrong for it — a real run
     * showed three "零结果 / 定位未命中" cards for three successful list calls. Everything shown here comes from
     * the call's own output, and a list that cannot be read says so instead of guessing.
     */
    function LibraryListCard(props) {
      const block = props.block;
      let parsed = null;
      const raw = toolText(block);
      if (raw) { try { const value = JSON.parse(raw); if (value && typeof value === 'object') parsed = value; } catch { parsed = null; } }
      const ids = Array.isArray(parsed && parsed.libraries)
        ? parsed.libraries.map(entry => libraryId(entry && entry.id)).filter(Boolean) : [];
      const selected = libraryId(parsed && parsed.selectedLibraryId);
      const children = [
        h('div', { key: 'head', style: S.head },
          h('strong', { style: S.title }, '知识库：本次调用是列出知识库'),
          h('span', { style: S.badge }, '列表')),
        ids.length
          ? field('本次列出', ids.join('、'), 'libraries')
          : field('本次列出', '（输出中没有可识别的库列表）', 'libraries'),
        field('本会话范围', selected || '未设置', 'selected'),
        h('div', { key: 'note', style: S.sub },
          '列出知识库不产生来源，也谈不上"零命中"：这次调用不检索、不读取任何原文。引用与来源只会出现在检索或读取的卡片上。'),
      ];
      const open = panelOpener(props, { kind: 'libraries', ids, selected });
      if (open) children.push(h('button', { type: 'button', style: S.button,
        onClick: open, 'aria-label': '在右栏查看知识库状态' }, '在右栏查看知识库状态'));
      return h('div', { style: S.card }, children);
    }

    /** The registered toolview. Falls back to the shipped generic row when there is no payload. */
    function KnowledgeSourceCard(props) {
      // A failure is checked first and never depends on `meta.sources`: a stopped or refused call has no
      // sources and no citation, so a card keyed on them could not describe it.
      const failure = failureOf(props.block);
      if (failure) return h(FailureCard, { failure });
      const payload = readPayload(props.block);
      if (payload === null) return null;
      const toolName = props.block && props.block.call && typeof props.block.call.name === 'string'
        ? props.block.call.name : null;
      const all = payload.sources;
      if (all.length === 0) {
        // An empty source list means "no sources" for a call that looks for them. A call that lists libraries
        // never has sources, so it gets its own card instead of the zero-result sentence.
        if (toolName === 'knowledge_list_libraries') {
          return h(LibraryListCard, { block: props.block, sessionId: props.sessionId });
        }
        return h('div', { style: S.card },
          h('div', { style: S.head }, h('strong', { style: S.title }, '知识库：本次没有来源')),
          h('div', { style: S.sub }, '零结果 / 定位未命中。这不代表库中没有该资料，只是本次没有定位到。'));
      }
      return h('div', null, all.map((card, index) =>
        h(CardBody, { key: (props.callId || 'call') + '-' + index, card: card, all: all,
          openPanel: panelOpener(props, { kind: 'source', card: {
            libraryId: card.libraryId, title: card.title, fileName: card.fileName,
            relativePath: card.relativePath, excerpt: card.excerpt,
            location: card.location, status: card.status, sourceVersion: card.sourceVersion,citationId:card.citationId,
            citationOrigin: card.citationOrigin, parseQuality: card.parseQuality,
            truncated: card.truncated, truncationNotices: card.truncationNotices,
          } }),
        })));
    }

    const S = {
      card: { border: '1px solid var(--dsw-alias-border-l1, #dce2e9)', borderRadius: '10px', padding: '10px 12px', margin: '6px 0', background: 'var(--dsw-alias-bg-l1, #fff)', fontSize: '13px', lineHeight: '1.6' },
      // A failure card is visually distinct from a source card, so a glance cannot confuse "this call failed"
      // with "this call found a source".
      cardFailure: { border: '1px solid var(--dsw-alias-border-error, #e0b4b4)', borderRadius: '10px', padding: '10px 12px', margin: '6px 0', background: 'var(--dsw-alias-bg-error, #fdf3f3)', fontSize: '13px', lineHeight: '1.6' },
      failureBadge: { fontSize: '11px', border: '1px solid var(--dsw-alias-border-error, #e0b4b4)', borderRadius: '4px', padding: '0 6px', color: 'var(--dsw-alias-text-error, #8a2c2c)' },
      head: { display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '6px' },
      title: { fontSize: '13px' },
      badge: { fontSize: '11px', border: '1px solid var(--dsw-alias-border-l1, #dce2e9)', borderRadius: '4px', padding: '0 6px', opacity: 0.8 },
      field: { display: 'flex', gap: '6px', margin: '2px 0' },
      label: { minWidth: '64px', opacity: 0.65 },
      value: { flex: 1, wordBreak: 'break-word' },
      statusRow: { display: 'flex', flexWrap: 'wrap', gap: '10px', margin: '6px 0' },
      axisIdentity: { opacity: 0.85 },
      axisOk: { color: 'var(--dsw-alias-text-success, #245a4f)' },
      axisUnknown: { opacity: 0.7 },
      quote: { margin: '6px 0 6px 0', paddingLeft: '10px', borderLeft: '3px solid var(--dsw-alias-border-l2, #008c91)', whiteSpace: 'pre-wrap', wordBreak: 'break-word' },
      warning: { margin: '6px 0', padding: '6px 8px', borderRadius: '6px', background: 'var(--dsw-alias-bg-warning, #fff4d8)' },
      actions: { display: 'flex', flexWrap: 'wrap', gap: '8px', marginTop: '8px' },
      button: { font: 'inherit', cursor: 'pointer', border: '1px solid var(--dsw-alias-border-l1, #c9d3df)', borderRadius: '6px', background: 'transparent', color: 'inherit', padding: '3px 10px' },
      buttonDisabled: { font: 'inherit', cursor: 'not-allowed', border: '1px solid var(--dsw-alias-border-l1, #c9d3df)', borderRadius: '6px', background: 'transparent', color: 'inherit', padding: '3px 10px', opacity: 0.5 },
      panel: { marginTop: '8px', padding: '8px 10px', borderTop: '1px dashed var(--dsw-alias-border-l1, #dce2e9)' },
      pre: { whiteSpace: 'pre-wrap', wordBreak: 'break-word', fontSize: '12px', margin: '6px 0', padding: '6px', background: 'var(--dsw-alias-markdown-code-block, #f5f6f8)', borderRadius: '6px' },
      sub: { opacity: 0.72, margin: '2px 0' },
      candidate: { padding: '6px 0', borderBottom: '1px dashed var(--dsw-alias-border-l1, #dce2e9)' },
      candidateHead: { fontWeight: 600, wordBreak: 'break-word' },
    };

    /**
     * Register the card for each knowledge tool.
     *
     * `slots.inject(<slot>, cb)` (not a bare `register`) is the shipped idiom: it waits for the slot the
     * Tool layer declares, then registers this package's keyed entry into it. Keyed dispatch is by wire
     * tool name, so a name this build does not know simply falls through to the generic tool row.
     */
    function apply(ctx) {
      ctx.slots.inject('conversation.input.left',function*(){
        yield ctx.slots.register({name:'conversation.input.left',id:'knowledge-library-picker',order:45,inject:sessionId=>({sessionId})},
          props=>h(ComposerLibrary,{...props,key:props.sessionId}));
      });
      if (typeof ctx.inject === 'function') ctx.inject(['layout','uiSession'], child => {
        const current = child.uiSession.adapter.current;
        const runtime = {
          current, target:null,
          open(target=null) {
            if(managementRuntime!==runtime||target&&target.sessionId!==current.getSnapshot().key)return false;
            runtime.target=target;
            try{child.layout.selectPanel(MANAGEMENT_KIND);return true;}catch{runtime.target=null;return false;}
          },
          close(){child.layout.selectPanel(null);},
        };
        child.effect(()=>{managementRuntime=runtime;notifyRuntime();return()=>{
          runtime.target=null;if(managementRuntime===runtime){managementRuntime=null;notifyRuntime();}
        };});
        child.slots.inject('main',function*(){yield child.slots.register({name:'main',key:MANAGEMENT_KIND},ManagementPage);});
        child.slots.inject('sidebar.panellist',function*(){yield child.slots.register({name:'sidebar.panellist',id:MANAGEMENT_KIND,order:35,label:()=> '知识库'},LibraryIcon);});
      });
      if (typeof ctx.inject === 'function') ctx.inject(['sidebarRightTabs', 'sidebarRight'], child => {
        const store = createPanelStore();
        const runtime = { store, trees: createPanelStore(), sidebar: child.sidebarRight };
        child.effect(() => {
          const unregister = child.sidebarRightTabs.register({
            id: PANEL_KIND, kind: PANEL_KIND, title: () => '来源',
            guide: [{ id: 'sources', order: 80, title: () => '来源',
              description: () => '查看回答引用与本会话的文档摘录' }],
          });
          panelRuntime = runtime; notifyRuntime();
          return () => { unregister(); store.clear(); runtime.trees.clear(); if (panelRuntime === runtime) {panelRuntime = null;notifyRuntime();} };
        });
        if (typeof child.inject === 'function') child.inject(['sessions'], sessionCtx => {
          sessionCtx.effect(() => followSession(runtime, sessionCtx.sessions));
        });
        child.slots.inject('conversation.chat.assistant-actions', function*(){yield child.slots.register({name:'conversation.chat.assistant-actions',id:'knowledge-answer-sources',order:85,inject:sessionId=>({sessionId})},AnswerActions);});
        child.slots.inject('sidebar.right.pane.tab', function* () {
          yield child.slots.register({ name: 'sidebar.right.pane.tab', key: PANEL_KIND }, SourcePanel);
        });
      });
      ctx.slots.inject('tool.call.toolview', function* () {
        for (const name of TOOL_NAMES) {
          yield ctx.slots.register({ name: 'tool.call.toolview', key: name }, KnowledgeSourceCard);
        }
      });
    }

    // The one service this half needs. Declared so the entry activates only once the slot registry
    // exists rather than racing it at boot.
    const inject = ['slots'];

    exports.apply = apply;
    exports.inject = inject;
    return module.exports;
  },
});
