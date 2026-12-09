// Test-only sequence runner. No CDP, alternate Host, tool-order overrides or
// production recovery logic. The trusted plan supplies ordinary user actions.
class AssistantLiveSequenceBrowserTest : public AssistantSettingsBrowserTest {
 public:
  // Test-only timing control. Both replies contain actual Renderer APC; a
  // same-document commit reaches Native before the saved APC is delivered.
  class InitialReadInterrupt : public content::WebContentsObserver {
   public:
    explicit InitialReadInterrupt(content::WebContents* page);
    ~InitialReadInterrupt() override;
    base::TimeTicks deadline() const { return deadline_; }
    bool Poll() {
      if (!Unchanged()) valid_ = false;
      for (size_t i = 0; valid_ && i < held_.size(); ++i) {
        if (held_[i]->request_received() && !forwarded_[i] &&
            (i == 0 || held_[i - 1]->real_reply_returned())) {
          forwarded_[i] = held_[i]->Forward();
          if (!forwarded_[i]) valid_ = false;
        }
      }
      return !valid_ || (held_.size() == 2 && commits_ == 2 &&
          held_[0]->real_reply_returned() && held_[1]->real_reply_returned());
    }
    base::DictValue Facts() const {
      int requests = 0, returned = 0;
      for (const auto& holder : held_) {
        requests += holder->requests(); returned += holder->real_reply_returned();
      }
      return base::DictValue().Set("valid", valid_).Set("requests", requests)
          .Set("rendererCallbacks", callbacks_).Set("returned", returned)
          .Set("scripts", scripts_).Set("sameDocumentCommits", commits_)
          .Set("unexpectedCommits", unexpected_).Set("samePhysicalDocument", Unchanged());
    }
   private:
    bool PendingReply() const {
      return std::ranges::any_of(held_, [](const auto& holder) {
        return holder->request_received() && !holder->real_reply_returned();
      });
    }
    bool Unchanged() const {
      return web_contents() && document_.AsRenderFrameHostIfValid() &&
          web_contents()->GetPrimaryMainFrame() == document_.AsRenderFrameHostIfValid() &&
          web_contents()->GetLastCommittedURL() == url_;
    }
    void Arm() {
      if (!Unchanged()) { valid_ = false; return; }
      auto* frame = document_.AsRenderFrameHostIfValid();
      service_manager::InterfaceProvider::TestApi interfaces(frame->GetRemoteInterfaces());
      // Never overwrite an unrelated test binder or the preceding saved slot.
      if (interfaces.HasBinderForName(blink::mojom::AIPageContentAgent::Name_)) {
        valid_ = false; return;
      }
      auto holder = std::make_unique<HeldRealPageContentReply>(frame);
      holder->BeforeReply(base::BindOnce(&InitialReadInterrupt::BeforeForward,
                                       weak_factory_.GetWeakPtr()));
      held_.push_back(std::move(holder)); forwarded_.push_back(false);
    }
    void BeforeForward(base::OnceClosure forward) {
      // ScopedClosureRunner owns the genuine responder on every exit path.
      if (!valid_ || pending_ || !Unchanged()) {
        valid_ = false; std::move(forward).Run(); return;
      }
      pending_.ReplaceClosure(std::move(forward));
      ++callbacks_;
      if (callbacks_ == 1) Arm();
      if (!valid_ || callbacks_ > 2) { valid_ = false; pending_.RunAndReset(); return; }
      ++scripts_;
      // Keep the site's history state and body intact. No nested RunLoop in a
      // Renderer callback, no synthetic read error, and no input replay.
      content::ExecuteScriptAsyncWithoutUserGesture(web_contents(),
          "history.replaceState(history.state, '', location.href)");
    }
    void DidFinishNavigation(content::NavigationHandle* handle) override;
    void FinishForward() { if (!Unchanged()) valid_ = false; pending_.RunAndReset(); }
    const content::WeakDocumentPtr document_;
    const GURL url_;
    std::vector<std::unique_ptr<HeldRealPageContentReply>> held_;
    std::vector<bool> forwarded_;
    base::ScopedClosureRunner pending_;
    int callbacks_ = 0, scripts_ = 0, commits_ = 0, unexpected_ = 0;
    bool valid_ = true;
    const base::TimeTicks deadline_ = base::TimeTicks::Now() + base::Seconds(20);
    base::WeakPtrFactory<InitialReadInterrupt> weak_factory_{this};
  };
 protected:
  void SetUpOnMainThread() override;
  bool SendPointer(content::WebContents* app, const std::string& text) {
    base::test::ScopedRunLoopTimeout limit(FROM_HERE,base::Seconds(25));
    if (!content::ExecJs(app, content::JsReplace(
        "{const n=document.querySelector('#input');n.value=$1;n.dispatchEvent(new Event('input',{bubbles:true}));}", text))) return false;
    if (!base::test::RunUntil([&] {return content::EvalJs(app,
        "!document.querySelector('#send').disabled&&!document.querySelector('#send').hidden") == true;})) return false;
    content::SimulateMouseClickOrTapElementWithId(app, "send");
    return true;
  }
  base::ListValue DiagnosticFacts() {
    base::ScopedAllowBlockingForTesting allow;
    std::string text;
    const auto path=browser()->GetProfile()->GetPath().AppendASCII("AegisAssistant")
        .AppendASCII("runtime").AppendASCII("model-request-facts.jsonl");
    base::ListValue rows;
    if (!base::ReadFileToStringWithMaxSize(path,&text,512*1024)) return rows;
    for (auto line:base::SplitStringPiece(text,"\n",base::KEEP_WHITESPACE,base::SPLIT_WANT_NONEMPTY)) {
      auto row=base::JSONReader::ReadDict(line,base::JSON_PARSE_RFC);
      if(row)rows.Append(std::move(*row));
    }
    return rows;
  }
  std::string ImageDraftProof(content::WebContents* app,const std::string& sid) {
    const auto read=content::EvalJs(app,content::JsReplace(R"JS((async()=>{
      if(!(await indexedDB.databases()).some(d=>d.name==='aegis-assistant-image-drafts'))throw Error('Existing image draft database required');
      const db=await new Promise((ok,no)=>{const r=indexedDB.open('aegis-assistant-image-drafts');r.onupgradeneeded=()=>{r.transaction.abort();no(Error('Read must not create database'));};r.onerror=()=>no(r.error);r.onblocked=()=>no(Error('Read blocked'));r.onsuccess=()=>ok(r.result);});
      try{
        const rows=await new Promise((ok,no)=>{const tx=db.transaction('images','readonly');const r=tx.objectStore('images').index('session').getAll($1);tx.onerror=()=>no(tx.error);tx.onabort=()=>no(tx.error);tx.oncomplete=()=>ok(r.result);});
        const proofs=[];for(const row of rows){const digest=await crypto.subtle.digest('SHA-256',await row.blob.arrayBuffer());proofs.push({sessionId:row.sessionId,id:row.id,bytes:row.blob.size,width:row.width,height:row.height,sha256:[...new Uint8Array(digest)].map(n=>n.toString(16).padStart(2,'0')).join('')});}
        return JSON.stringify(proofs.sort((a,b)=>a.id.localeCompare(b.id)));
      }finally{db.close();}
    })())JS",sid));
    return read.is_string()?read.ExtractString():"read-failed";
  }
  base::ListValue Journal(const std::string& sid) {
    base::ScopedAllowBlockingForTesting allow;
    base::FileEnumerator files(browser()->GetProfile()->GetPath().AppendASCII(
        "AegisAssistant").AppendASCII("sessions"), true, base::FileEnumerator::FILES);
    for (auto path=files.Next(); !path.empty(); path=files.Next()) {
      if (path.BaseName().value()!=FILE_PATH_LITERAL("session.v4.jsonl") ||
          path.DirName().BaseName().AsUTF8Unsafe()!=sid) continue;
      std::string text;
      if (!base::ReadFileToStringWithMaxSize(path,&text,8*1024*1024)) return {};
      base::ListValue result;
      for (auto line:base::SplitStringPiece(text,"\n",base::KEEP_WHITESPACE,
                                           base::SPLIT_WANT_NONEMPTY)) {
        auto event=base::JSONReader::ReadDict(line,base::JSON_PARSE_RFC);
        if (event) result.Append(std::move(*event));
      }
      return result;
    }
    return {};
  }
  std::string DocumentDraftProof(content::WebContents* app,const std::string& sid) {
    const auto read=content::EvalJs(app,content::JsReplace(R"JS((async()=>{
      if(!(await indexedDB.databases()).some(d=>d.name==='aegis-assistant-documents'))throw Error('Existing document database required');
      const db=await new Promise((ok,no)=>{const r=indexedDB.open('aegis-assistant-documents');r.onupgradeneeded=()=>{r.transaction.abort();no(Error('Must not create database'));};r.onerror=()=>no(r.error);r.onblocked=()=>no(Error('Read blocked'));r.onsuccess=()=>ok(r.result);});
      try{
        const row=await new Promise((ok,no)=>{const tx=db.transaction('documents','readonly'),r=tx.objectStore('documents').get('documents:'+$1);tx.onerror=()=>no(tx.error);tx.onabort=()=>no(tx.error);tx.oncomplete=()=>ok(r.result);});
        const proofs=[];for(const file of row?.files??[]){const digest=await crypto.subtle.digest('SHA-256',await file.blob.arrayBuffer());proofs.push({id:file.id,name:file.name,bytes:file.blob.size,sha256:[...new Uint8Array(digest)].map(n=>n.toString(16).padStart(2,'0')).join('')});}
        return JSON.stringify(proofs);
      }finally{db.close();}
    })())JS",sid));
    return read.is_string()?read.ExtractString():"read-failed";
  }
  bool ClickFileControl(content::WebContents* app,const std::string& selector,const std::string& sid) {
    const auto weak=app->GetWeakPtr();const auto document=app->GetPrimaryMainFrame()->GetWeakDocumentPtr();
    const auto same_document=[&]{return weak&&document.AsRenderFrameHostIfValid()&&weak->GetPrimaryMainFrame()==document.AsRenderFrameHostIfValid();};
    const auto found=content::EvalJs(app,content::JsReplace(R"JS((()=>{
      if(document.querySelector('#messages').dataset.sessionId!==$2)return false;
      const n=document.querySelector($1);if(!n||n.disabled)return false;
      n.scrollIntoView({block:'center'});const r=n.getBoundingClientRect();
      if(!r.width||!r.height||!n.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)))return false;
      n.id='aegis-live-file-control';return true;
    })())JS",selector,sid));
    if(found!=true||!same_document())return false;
    if(content::EvalJs(app,content::JsReplace("document.querySelector('#messages').dataset.sessionId===$1",sid))!=true)return false;
    if(!same_document())return false;
    content::SimulateMouseClickOrTapElementWithId(app,"aegis-live-file-control");
    if(!same_document())return false;
    return content::ExecJs(app,content::JsReplace("if(document.querySelector('#messages').dataset.sessionId!==$1)throw Error('SID changed');document.getElementById('aegis-live-file-control')?.removeAttribute('id')",sid));
  }
  base::DictValue Snapshot(AssistantRuntime& runtime) {
    base::ListValue tabs;
    auto* strip=browser()->tab_strip_model();
    for (int i=0;i<strip->count();++i) {
      auto* page=strip->GetWebContentsAt(i);
      const auto* data=AssistantTabData::FromWebContents(page);
      tabs.Append(base::DictValue().Set("index",i)
          .Set("url",page->GetVisibleURL().spec())
          .Set("committed",page->GetLastCommittedURL().spec())
          .Set("active",i==strip->active_index())
          .Set("errorDocument",page->GetPrimaryMainFrame()->IsErrorDocument())
          .Set("sid",data?data->binding():"")
          .Set("shared",data&&data->shared().contains(data->binding())));
    }
    auto state=base::DictValue().Set("tabs",std::move(tabs))
        .Set("serviceInstance",runtime.service_instance_id());
    if (auto* app=ReadyApp(runtime,true)) {
      const auto value=content::EvalJs(app,R"JS(JSON.stringify({
        sid:document.querySelector('#messages').dataset.sessionId,
        status:document.querySelector('#status').textContent,
        model:document.querySelector('#model-toggle').textContent,
        draft:document.querySelector('#input').value,
        imageIds:[...document.querySelectorAll('#image-items .draft-image')].map(n=>n.dataset.imageId),
        imageSizes:[...document.querySelectorAll('#image-items img')].map(n=>[n.naturalWidth,n.naturalHeight]),
        documentDrafts:[...document.querySelectorAll('#document-preview .document-draft>span')].map(n=>n.textContent),
        running:!document.querySelector('#stop').hidden,
        shared:document.querySelector('#shared-summary').textContent,
        text:[...document.querySelectorAll('.message.assistant')].map(n=>n.textContent)
      }))JS");
      if (value.is_string()) {
        auto parsed=base::JSONReader::ReadDict(value.ExtractString(),base::JSON_PARSE_RFC);
        if(parsed)state.Set("ui",std::move(*parsed));
      }
    }
    return state;
  }
  bool Background(const base::FilePath& helper,const base::FilePath& marker,
                  base::DictValue& proof) {
    browser()->GetWindow()->Activate();
    if(!base::test::RunUntil([&]{return browser()->GetWindow()->IsActive();}))return false;
#if BUILDFLAG(IS_WIN)
    if(!base::test::RunUntil([&]{DWORD pid=0;::GetWindowThreadProcessId(::GetForegroundWindow(),&pid);return pid==::GetCurrentProcessId();}))return false;
    DWORD before_pid=0;::GetWindowThreadProcessId(::GetForegroundWindow(),&before_pid);
    proof.Set("foregroundPidBefore",static_cast<int>(before_pid));
    if(before_pid!=::GetCurrentProcessId())return false;
#endif
    base::CommandLine command(helper); command.AppendArgPath(marker);
    auto process=base::LaunchProcess(command,{});
    if(!process.IsValid())return false;
    base::ScopedClosureRunner cleanup(base::BindLambdaForTesting([&]{
      int exit_code=0;base::ScopedAllowBlockingForTesting allow;
      if(!process.WaitForExitWithTimeout(base::Milliseconds(0),&exit_code)) {
        proof.Set("forcedCleanup",true);EXPECT_TRUE(process.Terminate(1,true));
      }
    }));
    proof.Set("helperPid",static_cast<int>(process.Pid()));
    const auto deadline=base::TimeTicks::Now()+base::Seconds(5);
    base::RepeatingTimer tick; base::RunLoop waiting;
    tick.Start(FROM_HERE,base::Milliseconds(50),base::BindLambdaForTesting([&]{
      base::ScopedAllowBlockingForTesting allow;
      if(base::PathExists(marker)||base::TimeTicks::Now()>deadline)waiting.Quit();
    }));
    waiting.Run();tick.Stop();
    std::string ready;
    {base::ScopedAllowBlockingForTesting allow;
      if(!base::ReadFileToString(marker,&ready))return false;}
    const auto expected="foreground:"+std::to_string(process.Pid());
    proof.Set("helperForeground",ready==expected);
    proof.Set("browserInactive",!browser()->GetWindow()->IsActive());
    // The helper closes its own new window after eight seconds. No other app
    // or user's pre-existing window is targeted by this test.
    base::RunLoop exited;
    const auto exit_deadline=base::TimeTicks::Now()+base::Seconds(15);
    bool normal_exit=false;
    tick.Start(FROM_HERE,base::Milliseconds(100),base::BindLambdaForTesting([&]{
      int code=0; base::ScopedAllowBlockingForTesting allow;
      if(process.WaitForExitWithTimeout(base::Milliseconds(0),&code)) {
        proof.Set("exitCode",code);normal_exit=code==0;exited.Quit();
      }
      if(base::TimeTicks::Now()>exit_deadline)exited.Quit();
    }));
    exited.Run();tick.Stop();
    if(!normal_exit)return false;
    browser()->GetWindow()->Activate();
    const bool active=base::test::RunUntil([&]{return browser()->GetWindow()->IsActive();});
    proof.Set("browserReactivated",active);
#if BUILDFLAG(IS_WIN)
    DWORD after_pid=0;::GetWindowThreadProcessId(::GetForegroundWindow(),&after_pid);
    proof.Set("foregroundPidAfter",static_cast<int>(after_pid));
    if(after_pid!=::GetCurrentProcessId())return false;
#endif
    return ready==expected&&proof.FindBool("browserInactive").value_or(false)&&active;
  }
};

AssistantLiveSequenceBrowserTest::InitialReadInterrupt::InitialReadInterrupt(content::WebContents* page)
    : WebContentsObserver(page), document_(page->GetPrimaryMainFrame()->GetWeakDocumentPtr()),
      url_(page->GetLastCommittedURL()) { Arm(); }

AssistantLiveSequenceBrowserTest::InitialReadInterrupt::~InitialReadInterrupt() {
  weak_factory_.InvalidateWeakPtrs();
  Observe(nullptr);
  // Disable injection before any early-failure cleanup can forward APC.
  for (auto& holder : held_) holder->DisarmBeforeReply();
  pending_.RunAndReset();
  for (auto& holder : held_) holder->Forward();
  // The official helper owns the Mojo Remote. Retain every holder until
  // the real callback returns, within the SAME absolute control deadline.
  if (PendingReply()) {
    base::RunLoop drain;
    base::RepeatingTimer sample;
    base::OneShotTimer limit;
    sample.Start(FROM_HERE, base::Milliseconds(5), base::BindLambdaForTesting([&] {
      if (!PendingReply()) drain.Quit();
    }));
    limit.Start(FROM_HERE, std::max(base::Milliseconds(1), deadline_-base::TimeTicks::Now()),
                drain.QuitClosure());
    drain.Run(); sample.Stop(); limit.Stop();
    EXPECT_FALSE(PendingReply()) << "Actual APC cleanup exceeded the original control deadline";
  }
}

void AssistantLiveSequenceBrowserTest::InitialReadInterrupt::DidFinishNavigation(content::NavigationHandle* handle) {
  if (!handle->IsInPrimaryMainFrame()) return;
  if (!pending_ || !handle->HasCommitted() || handle->IsErrorPage() ||
      !handle->IsSameDocument() || !handle->IsRendererInitiated() ||
      handle->HasUserGesture() || handle->IsHistory() || handle->GetURL() != url_ || !Unchanged()) {
    ++unexpected_; valid_ = false; return;
  }
  ++commits_;
  // Let every Native observer process this commit before releasing APC.
  base::SequencedTaskRunner::GetCurrentDefault()->PostTask(FROM_HERE,
      base::BindOnce(&InitialReadInterrupt::FinishForward, weak_factory_.GetWeakPtr()));
}

void AssistantLiveSequenceBrowserTest::SetUpOnMainThread() {
  AssistantSettingsBrowserTest::SetUpOnMainThread();
  for (const auto* host : {"github.com", "www.github.com", "arxiv.org",
       "www.arxiv.org", "x.com", "www.x.com", "twitter.com",
       "www.bilibili.com", "bilibili.com", "www.dianping.com",
       "github.githubassets.com", "avatars.githubusercontent.com",
       "api.github.com", "objects.githubusercontent.com", "raw.githubusercontent.com",
       "assets.arxiv.org", "static.arxiv.org", "export.arxiv.org",
       "abs.twimg.com", "pbs.twimg.com", "api.x.com", "api.twitter.com",
       "static.hdslb.com", "i0.hdslb.com", "i1.hdslb.com", "i2.hdslb.com",
       "s1.hdslb.com", "api.bilibili.com", "passport.bilibili.com",
       "www.bing.com", "www.google.com", "duckduckgo.com"})
    host_resolver()->AllowDirectLookup(host);
}

IN_PROC_BROWSER_TEST_F(AssistantLiveSequenceBrowserTest, MANUAL_RealWebModelSequence) {
  const auto* command=base::CommandLine::ForCurrentProcess();
  const auto plan_path=command->GetSwitchValuePath("aegis-live-sequence-plan");
  const auto output=command->GetSwitchValuePath("aegis-settings-test-output");
  const auto helper=command->GetSwitchValuePath("aegis-live-background-helper");
  ASSERT_TRUE(plan_path.IsAbsolute()&&output.IsAbsolute());
  std::string input;
  {base::ScopedAllowBlockingForTesting allow;
    ASSERT_TRUE(base::ReadFileToStringWithMaxSize(plan_path,&input,32768));
    ASSERT_TRUE(base::CreateDirectory(output));}
  auto plan=base::JSONReader::ReadDict(input,base::JSON_PARSE_RFC);
  ASSERT_TRUE(plan);const auto* steps=plan->FindList("steps");
  const auto* provider=plan->FindString("provider");
  ASSERT_TRUE(steps&&provider&&steps->size()<=32);
  ASSERT_TRUE(ui_test_utils::NavigateToURL(browser(),GURL("chrome://newtab/")));
  browser()->GetWindow()->SetBounds(gfx::Rect(0,0,1440,1000));
  auto* runtime=AssistantRuntime::Get(browser()->GetProfile());ASSERT_TRUE(runtime);
  ASSERT_TRUE(aegis::agent::ShowAegisAgentSidePanel(browser()));
  ASSERT_TRUE(base::test::RunUntil([&]{return ReadyApp(*runtime,true)!=nullptr;}));
  const auto instance=runtime->service_instance_id();
  std::vector<base::WeakPtr<content::WebContents>> saved_tabs;
  saved_tabs.push_back(browser()->tab_strip_model()->GetActiveWebContents()->GetWeakPtr());
  std::map<int,std::string> tab_sessions;
  std::map<std::string,std::string> expected_drafts;
  tab_sessions.emplace(0,content::EvalJs(ReadyApp(*runtime,true),"document.querySelector('#messages').dataset.sessionId").ExtractString());
  base::ListValue results;
  int number=0;
  std::string selected_model,selected_effort;
  int stopped_input_seq=-1;
  std::string stopped_question;
  std::string stopped_sid;
  std::string stopped_blob_proof;
  base::ListValue stopped_images;
  const auto no_image_admission=[&](const std::string& sid,int after) {
    for(const auto& event:Journal(sid)) {
      const auto& row=event.GetDict();if(row.FindInt("seq").value_or(0)<=after)continue;
      const auto* type=row.FindString("type");if(!type)continue;
      if(*type=="request/header"||*type=="user/message")return false;
      if(*type=="agent/inbox/spliced")if(const auto* inserted=row.FindListByDottedPath("data.inserted");inserted&&!inserted->empty())return false;
    }
    return true;
  };
  auto publish=[&]{base::ScopedAllowBlockingForTesting allow;
    auto bytes=base::WriteJson(base::DictValue().Set("kind","real-native-web-model-sequence")
        .Set("steps",results.Clone()).Set("sameHost",runtime->service_instance_id()==instance));
    ASSERT_TRUE(bytes);ASSERT_TRUE(base::WriteFile(output.AppendASCII("sequence.json"),*bytes));};
  auto inspect_page_ui = [&](base::WeakPtr<content::WebContents> page,
                             const content::WeakDocumentPtr& document, const GURL& url) -> base::DictValue {
    if (!page || !document.AsRenderFrameHostIfValid() ||
        browser()->tab_strip_model()->GetActiveWebContents() != page.get() ||
        page->GetPrimaryMainFrame() != document.AsRenderFrameHostIfValid() ||
        page->GetLastCommittedURL() != url) return base::DictValue().Set("valid", false);
    base::DictValue witness;
    const auto read = content::EvalJs(page.get(), R"JS((() => {
      const visible=e=>{const r=e.getBoundingClientRect();
        return e.checkVisibility({checkOpacity:true,checkVisibilityCSS:true})&&r.width>0&&r.height>0&&r.bottom>0&&r.right>0&&r.top<innerHeight&&r.left<innerWidth;};
      const text=(value,limit)=>String(value??'').slice(0,limit);
      const describe=e=>{if(!e)return null;const shown=visible(e);
        return {id:text(e.id,128),role:text(e.getAttribute('role'),128),
          label:text(e.getAttribute('aria-label'),256),labelledBy:text(e.getAttribute('aria-labelledby'),128),
          visible:shown,text:shown?text(e.innerText,4096):''};};
      const controls=[...document.querySelectorAll('button,[role="button"]')].filter(visible).slice(0,128).map(e=>{
          const controls=e.getAttribute('aria-controls');
          return {id:text(e.id,128),text:text(e.innerText,128),ariaLabel:text(e.getAttribute('aria-label'),256),
            ariaExpanded:text(e.getAttribute('aria-expanded'),32),ariaHasPopup:text(e.getAttribute('aria-haspopup'),32),
            ariaControls:text(controls,128)};});
      const popups=new Set([...document.querySelectorAll('[role="dialog"],[role="menu"],[role="listbox"],[popover]')].filter(visible));
      for(const control of controls)for(const id of control.ariaControls.split(/\s+/)){
        const popup=document.getElementById(id);if(popup&&visible(popup))popups.add(popup);}
      return JSON.stringify({url:location.href,controls,popups:[...popups].slice(0,4).map(describe)});
    })())JS", content::EXECUTE_SCRIPT_NO_USER_GESTURE);
    if (read.is_string() && read.ExtractString().size() <= 64 * 1024) {
      auto value = base::JSONReader::ReadDict(read.ExtractString(), base::JSON_PARSE_RFC);
      if (value) witness = std::move(*value);
    }
    witness.Set("valid", page && document.AsRenderFrameHostIfValid() &&
        browser()->tab_strip_model()->GetActiveWebContents() == page.get() &&
        page->GetPrimaryMainFrame() == document.AsRenderFrameHostIfValid() &&
        page->GetLastCommittedURL() == url && witness.FindString("url") &&
        *witness.FindString("url") == url.spec());
    return witness;
  };
  for(const auto& value:*steps) {
    ASSERT_TRUE(value.is_dict());const auto& step=value.GetDict();
    const auto* kind=step.FindString("kind");ASSERT_TRUE(kind);
    SCOPED_TRACE(*kind+" #"+std::to_string(++number));
    const auto started=base::TimeTicks::Now();
    ASSERT_TRUE(base::test::RunUntil([&]{return ReadyApp(*runtime,true)!=nullptr;}));
    auto app=ReadyApp(*runtime,true)->GetWeakPtr();ASSERT_TRUE(app);
    const auto sid=content::EvalJs(app.get(),"document.querySelector('#messages').dataset.sessionId").ExtractString();
    base::DictValue result=step.Clone();result.Set("before",Snapshot(*runtime));
    bool ok=false;
    if(*kind=="model") {
      const auto* model=step.FindString("model");const auto* effort=step.FindString("effort");ASSERT_TRUE(model&&effort);
      const auto chosen=content::EvalJs(app.get(),content::JsReplace(R"JS((async()=>{
        const wait=async test=>{const end=performance.now()+15000;while(!test()&&performance.now()<end)await new Promise(r=>setTimeout(r,30));return !!test();};
        document.querySelector('#model-toggle').click();
        if(!document.querySelector('#model-details').hidden)document.querySelector('#model-select').click();
        const row=[...document.querySelectorAll('.model-choice')].find(n=>n.dataset.modelKey===$1);
        if(!row)return false;row.click();
        if(!await wait(()=>document.querySelector('#model-picker').hidden))return false;
        document.querySelector('#model-toggle').click();
        if(!await wait(()=>!document.querySelector('#model-details').hidden))return false;
        const level=document.querySelector('#model-details button[data-effort="'+$2+'"]');
        if(!level)return false;level.click();document.querySelector('#model-toggle').click();return true;
      })())JS",*provider+"/"+*model,*effort));
      ok=chosen==true;
      if(ok){selected_model=*model;selected_effort=*effort;}
    } else if(*kind=="drop-files") {
      base::test::ScopedRunLoopTimeout limit(FROM_HERE,base::Seconds(25));
      const auto* paths=step.FindList("paths");ASSERT_TRUE(paths&&paths->size()>0&&paths->size()<=4);
      ASSERT_EQ(true,content::EvalJs(app.get(),content::JsReplace("document.querySelector('#messages').dataset.sessionId===$1&&!document.querySelector('#upload-documents').disabled&&document.querySelectorAll('#document-preview .document-draft').length===0",sid)));
      const auto before=Journal(sid);const int seq=before.empty()?0:before.back().GetDict().FindInt("seq").value_or(0);
      base::ListValue payload;
      for(const auto& path:*paths){ASSERT_TRUE(path.is_string());const auto file=base::FilePath::FromUTF8Unsafe(path.GetString());ASSERT_TRUE(file.IsAbsolute());std::string bytes;
        {base::ScopedAllowBlockingForTesting allow;ASSERT_TRUE(base::ReadFileToStringWithMaxSize(file,&bytes,1024*1024));}
        ASSERT_FALSE(bytes.empty());payload.Append(base::DictValue().Set("name",file.BaseName().AsUTF8Unsafe()).Set("hex",base::HexEncode(bytes)));
      }
      ASSERT_EQ(true,content::EvalJs(app.get(),content::JsReplace(R"JS((()=>{
        if(document.querySelector('#messages').dataset.sessionId!==$2)throw Error('SID changed before file input');
        const transfer=new DataTransfer();for(const file of $1){const bytes=Uint8Array.from(file.hex.match(/../g),h=>parseInt(h,16));transfer.items.add(new File([bytes],file.name));}
        const target=document.querySelector('#messages');for(const type of ['dragenter','dragover','drop'])target.dispatchEvent(new DragEvent(type,{dataTransfer:transfer,bubbles:true,cancelable:true}));return true;
      })())JS",std::move(payload),sid)));
      ASSERT_TRUE(base::test::RunUntil([&]{return content::EvalJs(app.get(),content::JsReplace(
          "document.querySelector('#messages').dataset.sessionId===$1&&document.querySelectorAll('#document-preview .document-draft').length===$2&&!document.querySelector('#upload-documents').disabled",sid,static_cast<int>(paths->size())))==true;}));
      const auto proof=DocumentDraftProof(app.get(),sid);ASSERT_NE(proof,"read-failed");ASSERT_NE(proof,"[]");result.Set("draftBlobs",proof);
      base::RunLoop quiet; base::OneShotTimer timer;timer.Start(FROM_HERE,base::Milliseconds(500),quiet.QuitClosure());quiet.Run();
      ASSERT_TRUE(no_image_admission(sid,seq));
      ASSERT_EQ(proof,DocumentDraftProof(app.get(),sid));ok=true;
    } else if(*kind=="preview-file") {
      base::test::ScopedRunLoopTimeout limit(FROM_HERE,base::Seconds(25));
      const auto* name=step.FindString("name");ASSERT_TRUE(name);
      const auto count=content::EvalJs(app.get(),content::JsReplace(R"JS((()=>{
        const candidates=[...document.querySelectorAll('.file-attachment-open')].filter(n=>n.querySelector('span')?.textContent===$1);if(candidates.length!==1)return false;
        candidates[0].classList.add('aegis-live-preview-target');return true;
      })())JS",*name));ASSERT_EQ(true,count);
      const auto before=Journal(sid);const int seq=before.empty()?0:before.back().GetDict().FindInt("seq").value_or(0);
      ASSERT_TRUE(ClickFileControl(app.get(),".aegis-live-preview-target",sid));
      ASSERT_TRUE(content::ExecJs(app.get(),"document.querySelector('.aegis-live-preview-target')?.classList.remove('aegis-live-preview-target')"));
      ASSERT_TRUE(base::test::RunUntil([&]{return content::EvalJs(app.get(),"!!document.querySelector('dialog.file-preview-dialog[open]')&&!document.querySelector('.file-preview-status').textContent.includes('正在打开')")==true;}));
      const auto read=content::EvalJs(app.get(),R"JS(JSON.stringify({title:document.querySelector('.file-preview-dialog header strong').textContent,status:document.querySelector('.file-preview-status').textContent,text:document.querySelector('.file-preview-dialog pre').textContent,markdown:document.querySelector('.file-preview-markdown').innerText,rawVisible:!document.querySelector('.file-preview-dialog pre').hidden}))JS");ASSERT_TRUE(read.is_string());result.Set("preview",read.ExtractString());
      ASSERT_EQ(true,content::EvalJs(app.get(),content::JsReplace("document.querySelector('#messages').dataset.sessionId===$1",sid)));
      SaveSettingsScreenshot(app,("file-preview-"+std::to_string(number)+".png").c_str());
      ASSERT_TRUE(ClickFileControl(app.get(),".file-preview-dialog header button",sid));
      ASSERT_TRUE(base::test::RunUntil([&]{return content::EvalJs(app.get(),"!document.querySelector('dialog.file-preview-dialog')")==true;}));
      ASSERT_TRUE(no_image_admission(sid,seq));ok=true;
    } else if(*kind=="save-generated") {
      base::test::ScopedRunLoopTimeout limit(FROM_HERE,base::Seconds(35));
      const auto* format=step.FindString("format");ASSERT_TRUE(format);
      const auto journal=Journal(sid);int turn=0;for(const auto& event:journal)if(event.GetDict().FindString("type")&&*event.GetDict().FindString("type")=="turn/end"&&event.GetDict().FindStringByDottedPath("data.reason.kind")&&*event.GetDict().FindStringByDottedPath("data.reason.kind")=="completed")turn=event.GetDict().FindIntByDottedPath("data.turn").value_or(0);
      ASSERT_GT(turn,0);base::DictValue file;int source_seq=0;
      for(const auto& event:journal){const auto& row=event.GetDict();if(!row.FindString("type")||*row.FindString("type")!="tool/result"||row.FindIntByDottedPath("data.turn").value_or(0)!=turn||row.FindBoolByDottedPath("data.message.isError").value_or(false))continue;
        const auto* kind_meta=row.FindStringByDottedPath("data.meta.kind");const auto* actual_format=row.FindStringByDottedPath("data.meta.format");if(!kind_meta||*kind_meta!="aegis-generated-file.v1"||!actual_format||*actual_format!=*format)continue;
        const auto* call=row.FindStringByDottedPath("data.message.toolCallId");bool paired=false;
        for(const auto& candidate:journal){const auto& call_row=candidate.GetDict();paired|=call&&call_row.FindString("type")&&*call_row.FindString("type")=="tool/call"&&call_row.FindIntByDottedPath("data.turn")==row.FindIntByDottedPath("data.turn")&&call_row.FindIntByDottedPath("data.step")==row.FindIntByDottedPath("data.step")&&call_row.FindStringByDottedPath("data.callId")&&*call_row.FindStringByDottedPath("data.callId")==*call&&call_row.FindStringByDottedPath("data.name")&&*call_row.FindStringByDottedPath("data.name")=="create_file";}
        if(paired)if(const auto* ref=row.FindDictByDottedPath("data.meta.file")){file=ref->Clone();source_seq=row.FindInt("seq").value_or(0);}
      }
      ASSERT_FALSE(file.empty());const auto* name=file.FindString("name");ASSERT_TRUE(name);result.Set("formalAttachment",file.Clone());result.Set("sourceTurn",turn);result.Set("sourceEventSeq",source_seq);
      const auto matched=content::EvalJs(app.get(),content::JsReplace(R"JS((()=>{
        const rows=[...document.querySelectorAll('.assistant-turn[data-turn="'+$1+'"] .generated-files .file-card')].filter(n=>n.querySelector('strong')?.textContent===$2);
        if(rows.length!==1)return false;rows[0].classList.add('aegis-live-download-target');return true;
      })())JS",turn,*name));ASSERT_EQ(true,matched);
      const auto downloads=output.AppendASCII("downloads");{base::ScopedAllowBlockingForTesting allow;ASSERT_TRUE(base::CreateDirectory(downloads));}
      DownloadPrefs prefs(browser()->GetProfile());prefs.SetDownloadPath(downloads);
      std::vector<raw_ptr<download::DownloadItem,VectorExperimental>> before;browser()->GetProfile()->GetDownloadManager()->GetAllDownloads(&before);std::set<std::string> known;for(const auto& item:before)known.insert(item->GetGuid());
      ASSERT_TRUE(ClickFileControl(app.get(),".aegis-live-download-target button",sid));
      ASSERT_TRUE(base::test::RunUntil([&]{return content::EvalJs(app.get(),"!document.querySelector('.aegis-live-download-target button').disabled&&document.querySelector('.aegis-live-download-target .file-download-status').textContent.includes('点击保存')")==true;}));
      std::vector<raw_ptr<download::DownloadItem,VectorExperimental>> prepared;browser()->GetProfile()->GetDownloadManager()->GetAllDownloads(&prepared);ASSERT_EQ(prepared.size(),known.size());for(const auto& item:prepared)ASSERT_TRUE(known.contains(item->GetGuid()));
      ASSERT_TRUE(ClickFileControl(app.get(),".aegis-live-download-target button",sid));
      std::string guid;
      auto* manager=browser()->GetProfile()->GetDownloadManager();
      ASSERT_TRUE(base::test::RunUntil([&]{std::vector<raw_ptr<download::DownloadItem,VectorExperimental>> all;manager->GetAllDownloads(&all);int count=0;std::string current;for(const auto& item:all)if(!known.contains(item->GetGuid())){++count;current=item->GetGuid();}if(count!=1||(!guid.empty()&&guid!=current))return false;guid=current;auto* item=manager->GetDownloadByGuid(guid);return item&&item->IsDone();}));
      auto* saved=manager->GetDownloadByGuid(guid);ASSERT_TRUE(saved);
      ASSERT_EQ(download::DownloadItem::COMPLETE,saved->GetState());ASSERT_TRUE(downloads.IsParent(saved->GetTargetFilePath()));
      result.Set("download",base::DictValue().Set("guid",saved->GetGuid()).Set("path",saved->GetTargetFilePath().AsUTF8Unsafe()).Set("receivedBytes",static_cast<double>(saved->GetReceivedBytes())).Set("state","COMPLETE"));
      ASSERT_EQ(true,content::EvalJs(app.get(),content::JsReplace("document.querySelector('#messages').dataset.sessionId===$1",sid)));
      ASSERT_TRUE(content::ExecJs(app.get(),"document.querySelector('.aegis-live-download-target')?.classList.remove('aegis-live-download-target')"));ok=true;
    } else if(*kind=="paste-image") {
      const auto* path=step.FindString("path");ASSERT_TRUE(path);
      const auto file=base::FilePath::FromUTF8Unsafe(*path);ASSERT_TRUE(file.IsAbsolute());
      std::string bytes;
      {base::ScopedAllowBlockingForTesting allow;ASSERT_TRUE(base::ReadFileToStringWithMaxSize(file,&bytes,512*1024));}
      ASSERT_GT(bytes.size(),8u);ASSERT_EQ(bytes.substr(1,3),"PNG");
      ASSERT_EQ(true,content::EvalJs(app.get(),content::JsReplace(R"JS((()=>{
        const bytes=Uint8Array.from($1.match(/../g),h=>parseInt(h,16));
        const transfer=new DataTransfer();transfer.items.add(new File([bytes],'sidebar-test.png',{type:'image/png'}));
        document.querySelector('#input').dispatchEvent(new ClipboardEvent('paste',{clipboardData:transfer,bubbles:true,cancelable:true}));return true;
      })())JS",base::HexEncode(bytes))));
      ok=base::test::RunUntil([&]{return content::EvalJs(app.get(),
        "document.querySelectorAll('#image-items .draft-image').length===1&&[...document.querySelectorAll('#image-items img')].every(n=>n.complete&&n.naturalWidth>0)&&!document.querySelector('#send').disabled")==true;});
    } else if(*kind=="stop-image") {
      base::test::ScopedRunLoopTimeout limit(FROM_HERE,base::Seconds(110));
      const auto* question=step.FindString("text");ASSERT_TRUE(question);
      stopped_sid=sid;
      ASSERT_EQ(selected_model,"gpt-oss:120b");
      ASSERT_EQ(true,content::EvalJs(app.get(),"document.querySelector('#stop').hidden&&document.querySelectorAll('#image-items .draft-image').length===1"));
      const auto before=Journal(sid);stopped_input_seq=before.empty()?0:before.back().GetDict().FindInt("seq").value_or(0);
      const size_t baseline=DiagnosticFacts().size();
      const auto ids=content::EvalJs(app.get(),"JSON.stringify([...document.querySelectorAll('#image-items .draft-image')].map(n=>n.dataset.imageId))").ExtractString();
      auto parsed=base::JSONReader::ReadList(ids,base::JSON_PARSE_RFC);ASSERT_TRUE(parsed);stopped_images=std::move(*parsed);stopped_question=*question;
      stopped_blob_proof=ImageDraftProof(app.get(),sid);ASSERT_NE(stopped_blob_proof,"read-failed");ASSERT_NE(stopped_blob_proof,"[]");
      ASSERT_TRUE(SendPointer(app.get(),*question));
      base::DictValue dispatched;
      ASSERT_TRUE(base::test::RunUntil([&]{
        const auto facts=DiagnosticFacts();
        for(size_t i=baseline;i<facts.size();++i){const auto& row=facts[i].GetDict();
          if(row.FindString("phase")&&*row.FindString("phase")=="request-body-sent"&&row.FindString("purpose")&&*row.FindString("purpose")=="local-vision"
             &&row.FindString("requestKind")&&*row.FindString("requestKind")=="model"&&row.FindInt("pid")&&row.FindInt("operationId")&&row.FindInt("childPid")){
            dispatched=row.Clone();return true;}}
        return false;
      }));
      const int host_pid=*dispatched.FindInt("pid"),operation=*dispatched.FindInt("operationId"),child_pid=*dispatched.FindInt("childPid");
      const auto same_operation=[&](const base::DictValue& row){return row.FindInt("pid")==host_pid&&row.FindInt("operationId")==operation;};
      auto completed=[&]{for(const auto& value:DiagnosticFacts()){const auto& row=value.GetDict();
        if(same_operation(row)&&row.FindString("phase")&&*row.FindString("phase")=="local-observe-end")return true;}return false;};
      ASSERT_FALSE(completed())<<"Local observation finished before Stop window";
      SaveSettingsScreenshot(app,"image-preparing-before-stop.png");
      ASSERT_EQ(true,content::EvalJs(app.get(),"!document.querySelector('#stop').hidden&&!document.querySelector('#stop').disabled"));
      ASSERT_FALSE(completed())<<"Screenshot outlasted the local Stop window";
      content::SimulateMouseClickOrTapElementWithId(app.get(),"stop");
      bool cancelled=false,child_exited=false,closed=false;
      ASSERT_TRUE(base::test::RunUntil([&]{
        for(const auto& value:DiagnosticFacts()){const auto& row=value.GetDict();const auto* phase=row.FindString("phase");if(!phase)continue;
          if(same_operation(row)&&*phase=="local-observe-error-before-cleanup"&&row.FindBool("callerAborted")==true&&row.FindString("abortReason")&&*row.FindString("abortReason")=="cancelled")cancelled=true;
          if(row.FindInt("pid")==host_pid&&row.FindInt("childPid")==child_pid){if(*phase=="local-child-exit")child_exited=true;if(*phase=="local-close-end")closed=true;}}
        return cancelled&&child_exited&&closed;
      }));
      const auto retained=[&]{return content::EvalJs(app.get(),content::JsReplace(
        "document.querySelector('#messages').dataset.sessionId===$1&&document.querySelector('#input').value===$2&&JSON.stringify([...document.querySelectorAll('#image-items .draft-image')].map(n=>n.dataset.imageId))===$3&&document.querySelector('#stop').hidden&&!document.querySelector('#send').disabled",sid,*question,ids))==true;};
      const bool draft_ready=base::test::RunUntil(retained);
      const auto blob_after=ImageDraftProof(app.get(),sid);
      ok=draft_ready&&no_image_admission(sid,stopped_input_seq)&&!completed()&&blob_after==stopped_blob_proof;
      expected_drafts[sid]=*question;
      result.Set("dispatch",std::move(dispatched));result.Set("diagnosticBaseline",static_cast<int>(baseline));
      result.Set("callerCancelled",cancelled);result.Set("childExited",child_exited);result.Set("endpointClosed",closed);result.Set("inputSeqBaseline",stopped_input_seq);
      result.Set("factsAfterStop",DiagnosticFacts());
      result.Set("blobBefore",stopped_blob_proof);result.Set("blobAfter",blob_after);
    } else if(*kind=="late-window") {
      ASSERT_EQ(sid,stopped_sid);ASSERT_GE(stopped_input_seq,0);
      result.Set("quietStartMs",base::Time::Now().InMillisecondsFSinceUnixEpoch());
      const auto until=base::TimeTicks::Now()+base::Seconds(2);
      ASSERT_TRUE(base::test::RunUntil([&]{return base::TimeTicks::Now()>=until;}));
      ok=no_image_admission(sid,stopped_input_seq)&&content::EvalJs(app.get(),content::JsReplace(
        "document.querySelector('#input').value===$1&&JSON.stringify([...document.querySelectorAll('#image-items .draft-image')].map(n=>n.dataset.imageId))===$2&&document.querySelector('#stop').hidden&&!document.querySelector('#send').disabled",stopped_question,base::WriteJson(stopped_images).value_or("invalid")))==true;
      result.Set("noLateAdmission",no_image_admission(sid,stopped_input_seq));result.Set("inputSeqBaseline",stopped_input_seq);
      const auto blob_after=ImageDraftProof(app.get(),sid);ok=ok&&blob_after==stopped_blob_proof;
      result.Set("blobAfterQuietWindow",blob_after);
      result.Set("quietEndMs",base::Time::Now().InMillisecondsFSinceUnixEpoch());result.Set("stoppedSessionId",stopped_sid);
    } else if(*kind=="ask") {
      std::string loaded_question;
      const auto* question=step.FindString("text");
      if(const auto* path=step.FindString("textPath")) {
        ASSERT_FALSE(question);const auto file=base::FilePath::FromUTF8Unsafe(*path);ASSERT_TRUE(file.IsAbsolute());
        {base::ScopedAllowBlockingForTesting allow;ASSERT_TRUE(base::ReadFileToStringWithMaxSize(file,&loaded_question,64*1024));}
        ASSERT_LE(base::UTF8ToUTF16(loaded_question).size(),16000u);question=&loaded_question;
      }
      ASSERT_TRUE(question);
      const bool record_page_ui = step.FindBool("recordPageUi").value_or(false);
      auto* ui_active = browser()->tab_strip_model()->GetActiveWebContents();
      const auto ui_page = record_page_ui && ui_active
          ? ui_active->GetWeakPtr()
          : base::WeakPtr<content::WebContents>();
      const auto ui_document = ui_page ? ui_page->GetPrimaryMainFrame()->GetWeakDocumentPtr()
                                      : content::WeakDocumentPtr();
      const auto ui_url = ui_page ? ui_page->GetLastCommittedURL() : GURL();
      if (record_page_ui) result.Set("pageUiBefore", inspect_page_ui(ui_page, ui_document, ui_url));
      const auto before=Journal(sid);const int seq=before.empty()?0:before.back().GetDict().FindInt("seq").value_or(0);
      // One isolated caller, no queued inputs or pre-existing confirmation.
      // The real UI handler/Native still validate the exact pending request.
      ASSERT_EQ(true,content::EvalJs(app.get(),"document.querySelector('#stop').hidden&&document.querySelector('#browser-action-approval').hidden"));
      const auto owner_document=app->GetPrimaryMainFrame()->GetWeakDocumentPtr();
      base::ScopedClosureRunner reset_observation(base::BindLambdaForTesting([&]{
        if(app&&owner_document.AsRenderFrameHostIfValid())EXPECT_TRUE(content::ExecJs(app.get(),
            "clearInterval(window.__sequenceApprovals);delete window.__sequenceRequest;"));
      }));
      std::unique_ptr<InitialReadInterrupt> read_interrupt;
      if (const auto count = step.FindInt("interruptInitialReads")) {
        ASSERT_EQ(2, *count);
        auto* target = browser()->tab_strip_model()->GetActiveWebContents();
        const auto* data = AssistantTabData::FromWebContents(target);
        ASSERT_TRUE(data && data->binding() == sid && data->shared().contains(sid));
        ASSERT_TRUE(target->GetLastCommittedURL().SchemeIsHTTPOrHTTPS() &&
                    !target->GetPrimaryMainFrame()->IsErrorDocument());
        read_interrupt = std::make_unique<InitialReadInterrupt>(target);
      }
      const auto submitted = base::TimeTicks::Now();
      const auto turn_deadline = submitted + base::Seconds(150);
      ASSERT_TRUE(plan->FindBool("pointerSend").value_or(false)?SendPointer(app.get(),*question):Send(app.get(),*question));
      bool interrupt_ok = true;
      if (read_interrupt) {
        base::RunLoop controlled;
        base::RepeatingTimer sample;
        base::OneShotTimer limit;
        bool done = false;
        sample.Start(FROM_HERE, base::Milliseconds(10), base::BindLambdaForTesting([&] {
          if (read_interrupt->Poll()) { done = true; controlled.Quit(); }
        }));
        limit.Start(FROM_HERE, std::max(base::Milliseconds(1), std::min(read_interrupt->deadline(), turn_deadline) - base::TimeTicks::Now()),
                    controlled.QuitClosure());
        controlled.Run(); sample.Stop(); limit.Stop();
        auto facts = read_interrupt->Facts();
        interrupt_ok = done && facts.FindBool("valid").value_or(false) &&
            facts.FindInt("requests") == 2 && facts.FindInt("returned") == 2 &&
            facts.FindInt("sameDocumentCommits") == 2 && facts.FindInt("unexpectedCommits") == 0;
        result.Set("controlledInitialReads", std::move(facts));
        read_interrupt.reset();
        EXPECT_TRUE(interrupt_ok);
      }
      if(step.FindBool("background").value_or(false)) {
        base::DictValue proof;const auto marker=output.AppendASCII("foreground-"+std::to_string(number)+".txt");
        const bool switched=Background(helper,marker,proof);result.Set("backgroundProof",std::move(proof));EXPECT_TRUE(switched);
      }
      base::test::TestFuture<bool> finished;base::RepeatingTimer poll;base::OneShotTimer deadline;
      std::string reason,answer,request_id;int turn=0,input_seq=0,matched_inputs=0,starts=0,last_rows=-1;
      bool request_published=false;
      auto check=[&]{
        const auto events=Journal(sid);
        matched_inputs=0;starts=0;
        for(const auto& event:events) {
          const auto& row=event.GetDict();if(row.FindInt("seq").value_or(0)<=seq)continue;
          const auto* type=row.FindString("type");if(!type)continue;
          if(*type=="turn/start"){++starts;turn=row.FindIntByDottedPath("data.turn").value_or(0);}
          if(*type=="user/message"&&row.FindStringByDottedPath("data.source.kind")&&*row.FindStringByDottedPath("data.source.kind")=="user") {
            std::string text;if(const auto* parts=row.FindListByDottedPath("data.content"))for(const auto& part:*parts)
              if(const auto* content=part.GetDict().FindString("text"))text+=*content;
            if(text==*question){++matched_inputs;input_seq=row.FindInt("seq").value_or(0);
              if(const auto* id=row.FindStringByDottedPath("data.source.rpcId"))request_id=*id;}
          }
          if(*type=="turn/end"&&row.FindIntByDottedPath("data.turn")==turn&&input_seq>seq&&matched_inputs==1&&starts==1&&!request_id.empty())
            if(const auto* end=row.FindStringByDottedPath("data.reason.kind"))reason=*end;
        }
        // Do not nest a synchronous renderer RunLoop inside a repeating timer.
        // Only the exact original document and SID may receive this run's ID.
        if(!request_published&&!request_id.empty()&&app&&owner_document.AsRenderFrameHostIfValid()) {
          request_published=true;
          content::ExecuteScriptAsyncWithoutUserGesture(app.get(),content::JsReplace(
              "if(document.querySelector('#messages').dataset.sessionId===$1)window.__sequenceRequest=$2;",sid,request_id));
        }
        if(last_rows!=static_cast<int>(events.size())) {
          last_rows=static_cast<int>(events.size());
          LOG(INFO)<<"sequence journal rows="<<last_rows<<" cut="<<seq<<" starts="<<starts<<" inputs="<<matched_inputs<<" turn="<<turn<<" terminal="<<reason;
        }
        if(!reason.empty()&&!finished.IsReady())finished.SetValue(true);
      };
      poll.Start(FROM_HERE,base::Milliseconds(100),base::BindLambdaForTesting(check));
      deadline.Start(FROM_HERE,std::max(base::Milliseconds(1),turn_deadline-base::TimeTicks::Now()),base::BindLambdaForTesting([&]{if(!finished.IsReady())finished.SetValue(false);}));
      // Approve only this isolated run's visible product confirmation controls.
      // Prompts in the trusted plans perform public reading/navigation only.
      ASSERT_TRUE(content::ExecJs(app.get(),content::JsReplace(R"JS(window.__sequenceApproved=[];window.__sequenceApprovals=setInterval(()=>{
        const panel=document.querySelector('#browser-action-approval');if(!panel||panel.hidden)return;
        if(document.querySelector('#messages').dataset.sessionId!==$1)return;
        const id=panel.dataset.approvalId,title=panel.querySelector('#action-approval-title')?.textContent||'';
        if(!window.__sequenceRequest)return;
        if(!id||window.__sequenceApproved.some(row=>row.id===id))return;
        // Unexpected posting/payment/login prompts are never clicked by the runner.
        if(!/操作网页|切换.*标签|切换.*网页/.test(title))return;
        const control=panel.querySelector('.approval-session:not([hidden]):not(:disabled)')||panel.querySelector('.approval-primary:not(:disabled)');
        if(control?.getClientRects().length){window.__sequenceApproved.push({id,title,expectedRequestId:window.__sequenceRequest});control.click();}
      },100))JS",sid)));
      const bool terminal=finished.Get();poll.Stop();deadline.Stop();
      if(app&&owner_document.AsRenderFrameHostIfValid()) {
        EXPECT_TRUE(content::ExecJs(app.get(),"clearInterval(window.__sequenceApprovals)"));
        const auto approvals=content::EvalJs(app.get(),"JSON.stringify(window.__sequenceApproved||[])");
        if(approvals.is_string())result.Set("approvals",approvals.ExtractString());
      }
      base::ListValue headers,tools,formal_bodies;
      base::DictValue effective_config;
      bool correct_headers=true;
      for(const auto& event:Journal(sid)) {
        const auto& row=event.GetDict();
        const auto* type=row.FindString("type");if(!type)continue;
        if(*type=="request/header")if(const auto* config=row.FindDictByDottedPath("data.header.config")) {
          effective_config=config->Clone();
        }
        if(row.FindInt("seq").value_or(0)<=seq)continue;
        if(*type=="assistant/message"&&row.FindIntByDottedPath("data.turn")==turn) {
          // DSH stores header changes, not a redundant full header every turn.
          // Verify the effective preceding config for every actual response.
          correct_headers=correct_headers&&effective_config.FindString("provider")&&*effective_config.FindString("provider")==*provider
              &&effective_config.FindString("model")&&*effective_config.FindString("model")==selected_model
              &&effective_config.FindString("reasoningEffort")&&*effective_config.FindString("reasoningEffort")==selected_effort;
          headers.Append(effective_config.Clone());
          std::string message_text;
          if(const auto* blocks=row.FindListByDottedPath("data.message.content"))for(const auto& block:*blocks){
            const auto& part=block.GetDict();const auto* part_type=part.FindString("type");
            if(part_type&&*part_type=="text")if(const auto* text=part.FindString("text")){answer+=*text+"\n";message_text+=*text+"\n\n";}
            if(part_type&&*part_type=="tool-call")tools.Append(part.Clone());
          }
          if(!message_text.empty())formal_bodies.Append(message_text);
        }
      }
      const bool has_headers=!headers.empty();
      if(matched_inputs==1)expected_drafts[sid]="";
      result.Set("terminal",reason);result.Set("turn",turn);result.Set("answer",answer);
      result.Set("requestId",request_id);result.Set("inputSeq",input_seq);
      result.Set("matchedInputs",matched_inputs);result.Set("turnStarts",starts);
      result.Set("correctHeaders",correct_headers&&has_headers);
      result.Set("headers",std::move(headers));result.Set("tools",std::move(tools));
      result.Set("formalBodies",std::move(formal_bodies));
      ok=interrupt_ok&&terminal&&reason=="completed"&&!answer.empty()&&correct_headers&&has_headers&&matched_inputs==1&&starts==1;
      if(ok)ok=base::test::RunUntil([&]{auto* visible=ReadyApp(*runtime,true);return visible&&content::EvalJs(visible,content::JsReplace(
          "document.querySelector('#messages').dataset.sessionId===$1&&document.querySelector('#stop').hidden&&document.querySelector('#status').textContent===''&&!!document.querySelector('.assistant-turn[data-turn=\"'+$2+'\"] .message.assistant')",sid,turn))==true;});
      if(auto* visible=ReadyApp(*runtime,true)) {
        const auto dom=content::EvalJs(visible,content::JsReplace(
            "JSON.stringify([...document.querySelectorAll('.assistant-turn[data-turn=\"'+$1+'\"] .message.assistant')].map(n=>n.textContent))",turn));
        if(dom.is_string())result.Set("renderedBodies",dom.ExtractString());
      }
      if(ok&&step.FindString("expectHost")) {
        const auto expected=*step.FindString("expectHost");
        ok=base::test::RunUntil([&]{auto* page=browser()->tab_strip_model()->GetActiveWebContents();
          const auto* data=AssistantTabData::FromWebContents(page);
          const auto* expected_path=step.FindString("expectPath");
          const auto* path_part=step.FindString("expectPathContains");
          return page->GetLastCommittedURL().DomainIs(expected)&&(!expected_path||page->GetLastCommittedURL().path()==*expected_path)
              &&(!path_part||page->GetLastCommittedURL().path().find(*path_part)!=std::string::npos)&&!page->GetPrimaryMainFrame()->IsErrorDocument()
              &&data&&data->binding()==sid&&data->shared().contains(sid);});
      }
      if (record_page_ui) {
        result.Set("pageUiAfter", inspect_page_ui(ui_page, ui_document, ui_url));
        result.Set("pageUiSameOriginalDocument", ui_page && ui_document.AsRenderFrameHostIfValid() &&
            browser()->tab_strip_model()->GetActiveWebContents() == ui_page.get() &&
            ui_page->GetPrimaryMainFrame() == ui_document.AsRenderFrameHostIfValid() &&
            ui_page->GetLastCommittedURL() == ui_url);
      }
    } else if(*kind=="stop-compaction") {
      base::test::ScopedRunLoopTimeout limit(FROM_HERE,base::Seconds(140));
      const auto* question=step.FindString("text");ASSERT_TRUE(question);
      const auto before=Journal(sid);const int seq=before.empty()?0:before.back().GetDict().FindInt("seq").value_or(0);
      const size_t fact_baseline=DiagnosticFacts().size();
      ASSERT_TRUE(SendPointer(app.get(),*question));
      std::string compact_id;int turn=0;
      ASSERT_TRUE(base::test::RunUntil([&]{for(const auto& value:Journal(sid)){const auto& row=value.GetDict();
        if(row.FindInt("seq").value_or(0)<=seq)continue;
        if(row.FindString("type")&&*row.FindString("type")=="compaction/start"){
          if(const auto* id=row.FindStringByDottedPath("data.compactionId")){compact_id=*id;turn=row.FindIntByDottedPath("data.turn").value_or(0);return turn>0;}}}return false;}));
      const auto committed=[&]{for(const auto& value:Journal(sid)){const auto& row=value.GetDict();
        if(row.FindString("type")&&*row.FindString("type")=="compaction/summary"&&row.FindStringByDottedPath("data.compactionId")&&*row.FindStringByDottedPath("data.compactionId")==compact_id)return true;}return false;};
      base::DictValue body;
      ASSERT_TRUE(base::test::RunUntil([&]{const auto facts=DiagnosticFacts();for(size_t i=fact_baseline;i<facts.size();++i){const auto& row=facts[i].GetDict();
        if(row.FindString("phase")&&*row.FindString("phase")=="request-body-sent"&&row.FindString("purpose")&&*row.FindString("purpose")=="auxiliary"
           &&row.FindString("requestKind")&&*row.FindString("requestKind")=="model"){body=row.Clone();return true;}}return committed();}));
      ASSERT_FALSE(body.empty())<<"Compaction finished before its in-flight auxiliary request was witnessed";
      ASSERT_FALSE(committed())<<"Compaction committed before Stop window";
      SaveSettingsScreenshot(app,"compaction-in-flight-before-stop.png");
      ASSERT_FALSE(committed())<<"Screenshot outlasted compaction Stop window";
      ASSERT_EQ(true,content::EvalJs(app.get(),"!document.querySelector('#stop').hidden&&!document.querySelector('#stop').disabled"));
      content::SimulateMouseClickOrTapElementWithId(app.get(),"stop");
      std::string reason;
      ASSERT_TRUE(base::test::RunUntil([&]{for(const auto& value:Journal(sid)){const auto& row=value.GetDict();
        if(row.FindInt("seq").value_or(0)>seq&&row.FindString("type")&&*row.FindString("type")=="turn/end"&&row.FindIntByDottedPath("data.turn")==turn)
          if(const auto* kind=row.FindStringByDottedPath("data.reason.kind")){reason=*kind;return true;}}return false;}));
      ASSERT_TRUE(base::test::RunUntil([&]{return content::EvalJs(app.get(),content::JsReplace(
        "document.querySelector('#messages').dataset.sessionId===$1&&document.querySelector('#stop').hidden",sid))==true;}));
      ok=reason=="aborted"&&!committed();result.Set("compactionId",compact_id);result.Set("turn",turn);result.Set("terminal",reason);
      result.Set("auxiliaryBodySent",std::move(body));result.Set("factBaseline",static_cast<int>(fact_baseline));result.Set("inputSeqBaseline",seq);result.Set("checkpointNotCommitted",!committed());
    } else if(*kind=="new-tab") {
      const auto* url=step.FindString("url");ASSERT_TRUE(url&&GURL(*url).SchemeIsHTTPOrHTTPS());
      ASSERT_TRUE(content::ExecJs(app.get(),"{const n=document.querySelector('#input');n.value='原页保留草稿';n.dispatchEvent(new Event('input',{bubbles:true}));}"));
      expected_drafts[sid]="原页保留草稿";
      auto& page=chrome::NewTab(browser(),NewTabTypes::kNewTabButton);
      ASSERT_TRUE(ui_test_utils::NavigateToURL(browser(),GURL(*url)));
      saved_tabs.push_back(page.GetWeakPtr());
      ASSERT_TRUE(aegis::agent::ShowAegisAgentSidePanel(browser()));
      ASSERT_TRUE(base::test::RunUntil([&]{auto* next=ReadyApp(*runtime,true);const auto* data=AssistantTabData::FromWebContents(&page);
        return next&&data&&!data->binding().empty()&&data->binding()!=sid&&content::EvalJs(next,content::JsReplace("document.querySelector('#messages').dataset.sessionId===$1",data->binding()))==true;}));
      auto* next=ReadyApp(*runtime,true);
      const auto new_sid=content::EvalJs(next,"document.querySelector('#messages').dataset.sessionId").ExtractString();
      tab_sessions[static_cast<int>(saved_tabs.size())-1]=new_sid;
      ok=new_sid!=sid;
      ASSERT_TRUE(content::ExecJs(next,"{const n=document.querySelector('#input');n.value='独立页草稿';n.dispatchEvent(new Event('input',{bubbles:true}));}"));
      expected_drafts[new_sid]="独立页草稿";
    } else if(*kind=="switch-tab") {
      const auto target=step.FindInt("target");ASSERT_TRUE(target&&*target>=0&&static_cast<size_t>(*target)<saved_tabs.size());
      ASSERT_TRUE(saved_tabs[*target]);const int index=browser()->tab_strip_model()->GetIndexOfWebContents(saved_tabs[*target].get());ASSERT_GE(index,0);
      browser()->tab_strip_model()->ActivateTabAt(index);
      ASSERT_TRUE(base::test::RunUntil([&]{auto* current=ReadyApp(*runtime,true);return current&&content::EvalJs(current,content::JsReplace("document.querySelector('#messages').dataset.sessionId===$1",tab_sessions[*target]))==true;}));
      ok=true;
      ASSERT_TRUE(expected_drafts.contains(tab_sessions[*target]));
      auto* ready = ReadyApp(*runtime,true);
      const auto selected_app = ready ? ready->GetWeakPtr() : base::WeakPtr<content::WebContents>();
      // ReadyApp evaluates renderer state and can return no candidate after a
      // nested loop. Report that lost precondition; never dereference null or
      // pretend the exact SID/draft assertion passed.
      ASSERT_TRUE(selected_app) << "Sidebar lost readiness after tab selection; step " << number;
      ok=content::EvalJs(selected_app.get(),content::JsReplace(
          "document.querySelector('#messages').dataset.sessionId===$1&&document.querySelector('#input').value===$2",
          tab_sessions[*target],expected_drafts.at(tab_sessions[*target])))==true;
    } else ASSERT_TRUE(false)<<"Unknown trusted test action";
    result.Set("ok",ok);result.Set("elapsedMs",static_cast<double>((base::TimeTicks::Now()-started).InMilliseconds()));
    result.Set("after",Snapshot(*runtime));results.Append(std::move(result));publish();
    EXPECT_TRUE(ok);
    if(auto* current=ReadyApp(*runtime,true))SaveSettingsScreenshot(current->GetWeakPtr(),("step-"+std::to_string(number)+".png").c_str());
    ASSERT_EQ(instance,runtime->service_instance_id());
    if(!ok)break;  // Preserve the first failure; do not hide it with a rerun.
  }
  RecordProperty("sequence_steps",static_cast<int>(results.size()));
  RecordProperty("same_host",runtime->service_instance_id()==instance);
}

IN_PROC_BROWSER_TEST_F(AssistantPostCuReadHoldBrowserTest,
                       TwoInitialReadsInterruptedBeforeActualRendererReplies) {
  const auto deadline = base::TimeTicks::Now() + base::Seconds(20);
  auto control = std::make_unique<AssistantLiveSequenceBrowserTest::InitialReadInterrupt>(page());
  const auto original_document = doc_.Clone();
  const int revision = read_revision_;
  const auto permission = Permission("state");
  ASSERT_EQ(false, permission.FindBool("allowed"));
  for (int attempt = 0; attempt < 2; ++attempt) {
    base::test::TestFuture<base::DictValue, std::string> reply;
    broker_->HandleRequest("double-initial-" + std::to_string(attempt), "context/read",
        base::DictValue().Set("contextId", context_).Set("sessionId", "session-test")
            .Set("requestId", "double-initial-read-control")
            .Set("document", original_document.Clone()).Set("revision", revision),
        reply.GetCallback());
    base::RunLoop wait;
    base::RepeatingTimer poll;
    base::OneShotTimer limit;
    poll.Start(FROM_HERE, base::Milliseconds(10), base::BindLambdaForTesting([&] {
      control->Poll(); if (reply.IsReady()) wait.Quit();
    }));
    limit.Start(FROM_HERE, std::max(base::Milliseconds(1), deadline-base::TimeTicks::Now()),
                wait.QuitClosure());
    wait.Run(); poll.Stop(); limit.Stop();
    ASSERT_TRUE(reply.IsReady());
    EXPECT_EQ("stale-document", reply.Get<1>());
    EXPECT_TRUE(reply.Get<0>().empty());
  }
  base::RunLoop wait;
  base::RepeatingTimer poll;
  base::OneShotTimer limit;
  bool done = false;
  poll.Start(FROM_HERE, base::Milliseconds(10), base::BindLambdaForTesting([&] {
    if (control->Poll()) { done = true; wait.Quit(); }
  }));
  limit.Start(FROM_HERE, std::max(base::Milliseconds(1), deadline-base::TimeTicks::Now()),
              wait.QuitClosure());
  wait.Run(); poll.Stop(); limit.Stop();
  const auto facts = control->Facts();
  ASSERT_TRUE(done);
  EXPECT_EQ(true, facts.FindBool("valid"));
  EXPECT_EQ(2, facts.FindInt("requests"));
  EXPECT_EQ(2, facts.FindInt("returned"));
  EXPECT_EQ(2, facts.FindInt("rendererCallbacks"));
  EXPECT_EQ(2, facts.FindInt("scripts"));
  EXPECT_EQ(2, facts.FindInt("sameDocumentCommits"));
  EXPECT_EQ(0, facts.FindInt("unexpectedCommits"));
  EXPECT_EQ(true, facts.FindBool("samePhysicalDocument"));
  control.reset();
  ASSERT_NO_FATAL_FAILURE(RefreshDocumentGrant(revision, "", true));
  EXPECT_EQ(revision, read_revision_);
  EXPECT_EQ(original_document, doc_);
  EXPECT_EQ(permission, Permission("state"));
  const auto fresh = Request("context/read", base::DictValue()
      .Set("sessionId", "session-test").Set("requestId", "double-initial-fresh-read")
      .Set("document", original_document.Clone()).Set("revision", revision));
  ASSERT_TRUE(fresh.FindString("text"));
  EXPECT_FALSE(fresh.FindString("text")->empty());
}

IN_PROC_BROWSER_TEST_F(AssistantPostCuReadHoldBrowserTest,
                       InitialReadInterruptCleanupAfterRequestPreservesRealReply) {
  auto control = std::make_unique<AssistantLiveSequenceBrowserTest::InitialReadInterrupt>(page());
  const auto original_url = page()->GetLastCommittedURL();
  base::test::TestFuture<base::DictValue, std::string> reply;
  broker_->HandleRequest("initial-cleanup-held", "context/read", base::DictValue()
      .Set("contextId", context_).Set("sessionId", "session-test")
      .Set("requestId", "initial-cleanup-control").Set("document", doc_.Clone())
      .Set("revision", read_revision_), reply.GetCallback());
  base::RunLoop wait;
  base::RepeatingTimer poll;
  base::OneShotTimer limit;
  bool received = false;
  poll.Start(FROM_HERE, base::Milliseconds(10), base::BindLambdaForTesting([&] {
    // Do not call Poll: retain the original request before real forwarding.
    if (control->Facts().FindInt("requests") == 1) { received = true; wait.Quit(); }
  }));
  limit.Start(FROM_HERE, base::Seconds(20), wait.QuitClosure());
  wait.Run(); poll.Stop(); limit.Stop();
  ASSERT_TRUE(received);
  ASSERT_FALSE(reply.IsReady());
  const auto start = base::TimeTicks::Now();
  control.reset();  // Clears hook and retains the real Remote during bounded drain.
  EXPECT_LT(base::TimeTicks::Now()-start, base::Seconds(20));
  base::test::ScopedRunLoopTimeout timeout(FROM_HERE, base::Seconds(20));
  ASSERT_TRUE(reply.Wait());
  EXPECT_TRUE(reply.Get<1>().empty());
  ASSERT_TRUE(reply.Get<0>().FindString("text"));
  EXPECT_FALSE(reply.Get<0>().FindString("text")->empty());
  EXPECT_EQ(original_url, page()->GetLastCommittedURL());
  service_manager::InterfaceProvider::TestApi interfaces(page()->GetPrimaryMainFrame()->GetRemoteInterfaces());
  EXPECT_FALSE(interfaces.HasBinderForName(blink::mojom::AIPageContentAgent::Name_));
}
