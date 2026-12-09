// Real Workspace Broker -> Actor -> Blink, with an unrelated user page active.
class AssistantBackgroundTextBrowserTest : public AssistantWorkspaceBrowserTest {
 public:
  AssistantBackgroundTextBrowserTest();
 protected:
  void Prepare() {
    binding_ = Bind(rid_);
    ASSERT_TRUE(Open(rid_, binding_, "/actor").FindString("createdTabId"));
    work_ = LastPage();
    ASSERT_TRUE(content::WaitForLoadStop(work_));
    page_ = Page(rid_, binding_);
    ASSERT_TRUE(content::ExecJs(work_, R"JS(
      window.fieldInputs=0;window.fieldChanges=0;window.fieldKeys=0;
      window.fieldClicks=0;window.allFieldEventsTrusted=true;
      for (const name of ['input','change']) document.addEventListener(name,e=>{
        if(e.target.id!=='name')return;
        if(name==='input')++fieldInputs;else ++fieldChanges;
        allFieldEventsTrusted &&= e.isTrusted;
      });
      for(const name of ['keydown','keyup'])
        document.addEventListener(name,()=>++fieldKeys);
      document.addEventListener('click',()=>++fieldClicks);
    )JS", content::EXECUTE_SCRIPT_NO_USER_GESTURE));
    ExpectUserPageUntouched();
  }
  void Field(const std::string& kind) {
    ASSERT_TRUE(content::ExecJs(work_, content::JsReplace(R"JS({
      const f=document.createElement($1==='textarea'?'textarea':'input');
      f.id='name';f.setAttribute('aria-label','Draft');
      if($1!=='textarea')f.type=$1;
      document.querySelector('#name').replaceWith(f);
      window.fieldInputs=0;window.fieldChanges=0;
    })JS", kind), content::EXECUTE_SCRIPT_NO_USER_GESTURE));
  }
  base::DictValue Observe() {
    return Act(rid_, binding_, page_, base::DictValue().Set("operation", "observe"));
  }
  void ContentEditable(bool shadow) {
    ASSERT_TRUE(content::ExecJs(work_, content::JsReplace(R"JS({
      const host=document.createElement('div');
      document.querySelector('#name').replaceWith(host);
      const root=$1?host.attachShadow({mode:'open'}):host;
      const editor=document.createElement('div');
      editor.id='comment-draft';editor.contentEditable='true';
      editor.setAttribute('aria-label','Comment draft');
      editor.style.cssText='min-height:80px;border:1px solid;padding:8px';
      editor.textContent='旧草稿';root.append(editor);window.commentEditor=editor;
      window.ceBefore=0;window.ceInputs=0;window.ceTrusted=true;
      editor.addEventListener('beforeinput',e=>{++ceBefore;ceTrusted&&=e.isTrusted;});
      editor.addEventListener('input',e=>{++ceInputs;ceTrusted&&=e.isTrusted;});
    })JS", shadow), content::EXECUTE_SCRIPT_NO_USER_GESTURE));
  }
  void CheckContentEditable(bool shadow) {
    ASSERT_NO_FATAL_FAILURE(Prepare());
    ASSERT_NO_FATAL_FAILURE(ContentEditable(shadow));
    const auto observed=Observe();
    ASSERT_TRUE(observed.FindDict("action"));
    const int type=optimization_guide::proto::FORM_CONTROL_TYPE_CONTENT_EDITABLE;
    ASSERT_GT(Node(observed,type),0)
        << "An author editable root must be observed as the actual editable control";
    const auto filled=Fill(observed,type,"阿一古");
    ASSERT_TRUE(filled.FindDict("action"));
    EXPECT_EQ("applied",*filled.FindDict("action")->FindString("status"));
    EXPECT_EQ("阿一古",content::EvalJs(work_,"commentEditor.innerText"));
    EXPECT_EQ(1,content::EvalJs(work_,"ceBefore"));
    EXPECT_EQ(1,content::EvalJs(work_,"ceInputs"));
    EXPECT_EQ(true,content::EvalJs(work_,"ceTrusted"));
    ExpectUserPageUntouched();
    const auto unchanged=Fill(Observe(),type,"阿一古");
    ASSERT_TRUE(unchanged.FindDict("action"));
    EXPECT_EQ("applied",*unchanged.FindDict("action")->FindString("status"));
    EXPECT_EQ(1,content::EvalJs(work_,"ceBefore"));
    EXPECT_EQ(1,content::EvalJs(work_,"ceInputs"));
    EndWork();
  }
  base::DictValue Fill(const base::DictValue& observation, int type,
                       const std::string& text, const std::string& error = {}) {
    const auto* action = observation.FindDict("action");
    EXPECT_TRUE(action && action->FindString("ref"));
    const int node = Node(observation, type);
    EXPECT_GT(node, 0);
    if (!action || !action->FindString("ref") || node <= 0) return {};
    return Act(rid_, binding_, page_, base::DictValue().Set("operation", "fill")
        .Set("ref", *action->FindString("ref")).Set("nodeId", node).Set("text", text), error);
  }
  base::DictValue FillEditableRoot(const base::DictValue& observation,
                                   int node, const std::string& text) {
    const auto* action = observation.FindDict("action");
    EXPECT_TRUE(action && action->FindString("ref"));
    const auto* nodes = action ? action->FindList("nodes") : nullptr;
    bool present = false;
    if (nodes) for (const auto& row : *nodes) {
      const auto& value = row.GetDict();
      if (value.FindInt("node_id") == node &&
          value.FindInt("form_control_type") ==
              optimization_guide::proto::FORM_CONTROL_TYPE_CONTENT_EDITABLE &&
          value.FindBool("in_viewport") == true) present = true;
    }
    EXPECT_TRUE(present) << "Fresh observation must still identify the original root";
    if (!present || !action || !action->FindString("ref")) return {};
    return Act(rid_, binding_, page_, base::DictValue().Set("operation", "fill")
        .Set("ref", *action->FindString("ref")).Set("nodeId", node).Set("text", text));
  }
  void CheckRedactedEdit(const char* kind, int type,
                         const char* initial, const char* replacement) {
    ASSERT_NO_FATAL_FAILURE(Prepare());
    ASSERT_NO_FATAL_FAILURE(Field(kind));
    auto filled = Fill(Observe(), type, initial);
    ASSERT_TRUE(filled.FindDict("action"));
    ASSERT_EQ("applied", *filled.FindDict("action")->FindString("status"));
    const auto observed = Observe();
    ASSERT_TRUE(observed.FindDict("action"));
    const auto* nodes = observed.FindDict("action")->FindList("nodes");
    ASSERT_TRUE(nodes);
    bool found = false;
    for (const auto& row : *nodes) {
      if (row.GetDict().FindInt("form_control_type") != type) continue;
      found = true;
      EXPECT_EQ(true, row.GetDict().FindBool("field_value_incomplete"));
    }
    ASSERT_TRUE(found);
    const auto visible = base::WriteJson(observed);
    ASSERT_TRUE(visible);
    EXPECT_EQ(std::string::npos, visible->find(initial));
    const auto edited = Fill(observed, type, replacement);
    ASSERT_TRUE(edited.FindDict("action"));
    EXPECT_EQ("applied", *edited.FindDict("action")->FindString("status"));
    EXPECT_EQ(replacement, content::EvalJs(work_, "document.querySelector('#name').value"));
    ExpectUserPageUntouched();
    EndWork();
  }
  void ExpectUserPageUntouched() {
    EXPECT_EQ(source_.get(), browser()->tab_strip_model()->GetActiveWebContents());
    EXPECT_EQ("private-control-value", content::EvalJs(source_.get(),
        "document.querySelector('#focus').value"));
    EXPECT_EQ(true, content::EvalJs(source_.get(),
        "document.activeElement===document.querySelector('#focus')"));
    EXPECT_EQ(0, content::EvalJs(work_, "fieldKeys+fieldClicks+submits"));
    EXPECT_EQ(true, content::EvalJs(work_, "document.hidden"));
  }
  void EndWork() {
    Rpc("context/navigation-end", Owner(rid_, binding_));
    EXPECT_FALSE(actor::ActorKeyedService::Get(browser()->GetProfile())
        ->GetTaskFromTab(*tabs::TabInterface::GetFromContents(work_)));
    ExpectUserPageUntouched();
  }
  const std::string rid_ = "background-ordinary-text";
  base::DictValue binding_, page_;
  raw_ptr<content::WebContents> work_ = nullptr;
};
AssistantBackgroundTextBrowserTest::AssistantBackgroundTextBrowserTest() = default;

IN_PROC_BROWSER_TEST_F(AssistantBackgroundTextBrowserTest,
                       AuthorContentEditableReplacesDraftWithoutForegroundOrKeys) {
  CheckContentEditable(false);
}
IN_PROC_BROWSER_TEST_F(AssistantBackgroundTextBrowserTest,
                       AuthorShadowContentEditableReplacesDraftWithoutForegroundOrKeys) {
  CheckContentEditable(true);
}

IN_PROC_BROWSER_TEST_F(AssistantBackgroundTextBrowserTest,
                       EditableRootDoesNotOverwriteAChangedDraftOrReadonlyRoot) {
  ASSERT_NO_FATAL_FAILURE(Prepare());
  ASSERT_NO_FATAL_FAILURE(ContentEditable(false));
  const int type=optimization_guide::proto::FORM_CONTROL_TYPE_CONTENT_EDITABLE;
  const auto old=Observe();
  ASSERT_GT(Node(old,type),0);
  ASSERT_TRUE(content::ExecJs(work_,"commentEditor.textContent='human draft'",
                            content::EXECUTE_SCRIPT_NO_USER_GESTURE));
  const auto changed=Fill(old,type,"阿一古");
  ASSERT_TRUE(changed.FindDict("action"));
  EXPECT_NE("applied",*changed.FindDict("action")->FindString("status"));
  EXPECT_EQ("human draft",content::EvalJs(work_,"commentEditor.innerText"));
  EXPECT_EQ(0,content::EvalJs(work_,"ceBefore+ceInputs"));
  const auto fresh=Observe();
  ASSERT_TRUE(content::ExecJs(work_,"commentEditor.setAttribute('aria-readonly','true')",
                            content::EXECUTE_SCRIPT_NO_USER_GESTURE));
  const auto readonly=Fill(fresh,type,"阿一古");
  ASSERT_TRUE(readonly.FindDict("action"));
  EXPECT_NE("applied",*readonly.FindDict("action")->FindString("status"));
  EXPECT_EQ("human draft",content::EvalJs(work_,"commentEditor.innerText"));
  EXPECT_EQ(0,content::EvalJs(work_,"ceBefore+ceInputs"));
  ASSERT_TRUE(content::ExecJs(work_,"commentEditor.removeAttribute('aria-readonly')",
                            content::EXECUTE_SCRIPT_NO_USER_GESTURE));
  const auto continued=Fill(Observe(),type,"阿一古");
  ASSERT_TRUE(continued.FindDict("action"));
  EXPECT_EQ("applied",*continued.FindDict("action")->FindString("status"));
  EXPECT_EQ("阿一古",content::EvalJs(work_,"commentEditor.innerText"));
  EndWork();
}

IN_PROC_BROWSER_TEST_F(AssistantBackgroundTextBrowserTest,
                       EditableBeforeInputCannotRedirectDefaultTypingToAnotherRoot) {
  ASSERT_NO_FATAL_FAILURE(Prepare());
  ASSERT_NO_FATAL_FAILURE(ContentEditable(false));
  const int type=optimization_guide::proto::FORM_CONTROL_TYPE_CONTENT_EDITABLE;
  const int original_node=Node(Observe(),type);
  ASSERT_GT(original_node,0);
  ASSERT_TRUE(content::ExecJs(work_,R"JS(
    const other=document.createElement('div');other.contentEditable='true';
    other.textContent='other draft';commentEditor.after(other);window.otherEditor=other;
    commentEditor.addEventListener('beforeinput',()=>{
      other.focus({preventScroll:true});const range=document.createRange();range.selectNodeContents(other);
      const selection=getSelection();selection.removeAllRanges();selection.addRange(range);
    },{once:true});
  )JS",content::EXECUTE_SCRIPT_NO_USER_GESTURE));
  const auto rejected=FillEditableRoot(Observe(),original_node,"阿一古\n第二行");
  ASSERT_TRUE(rejected.FindDict("action"));
  EXPECT_NE("applied",*rejected.FindDict("action")->FindString("status"));
  EXPECT_EQ("旧草稿",content::EvalJs(work_,"commentEditor.innerText"));
  EXPECT_EQ("other draft",content::EvalJs(work_,"otherEditor.innerText"));
  EXPECT_EQ(true,content::EvalJs(work_,"getSelection().anchorNode===otherEditor"));
  EXPECT_EQ(1,content::EvalJs(work_,"ceBefore"));
  EXPECT_EQ(0,content::EvalJs(work_,"ceInputs"));
  EXPECT_EQ(true,content::EvalJs(work_,"document.activeElement===otherEditor"));
  EXPECT_EQ(0,content::EvalJs(work_,"window.scrollY"));
  ExpectUserPageUntouched();
  const auto continued=FillEditableRoot(Observe(),original_node,"阿一古\n第二行");
  ASSERT_TRUE(continued.FindDict("action"));
  EXPECT_EQ("applied",*continued.FindDict("action")->FindString("status"));
  EXPECT_EQ("阿一古\n第二行",content::EvalJs(work_,"commentEditor.innerText"));
  EXPECT_EQ("other draft",content::EvalJs(work_,"otherEditor.innerText"));
  EndWork();
}

IN_PROC_BROWSER_TEST_F(AssistantBackgroundTextBrowserTest,
                       EditablePageCancellationAndDraftChangeAreNotReplayed) {
  ASSERT_NO_FATAL_FAILURE(Prepare());
  ASSERT_NO_FATAL_FAILURE(ContentEditable(true));
  const int type=optimization_guide::proto::FORM_CONTROL_TYPE_CONTENT_EDITABLE;
  ASSERT_TRUE(content::ExecJs(work_,R"JS(
    commentEditor.addEventListener('beforeinput',e=>e.preventDefault(),{once:true});
  )JS",content::EXECUTE_SCRIPT_NO_USER_GESTURE));
  const auto canceled=Fill(Observe(),type,"阿一古\n第二行");
  ASSERT_TRUE(canceled.FindDict("action"));
  EXPECT_NE("applied",*canceled.FindDict("action")->FindString("status"));
  EXPECT_EQ("旧草稿",content::EvalJs(work_,"commentEditor.innerText"));
  EXPECT_EQ(0,content::EvalJs(work_,"ceInputs"));
  ASSERT_TRUE(content::ExecJs(work_,R"JS(
    commentEditor.addEventListener('beforeinput',()=>{
      commentEditor.textContent='page changed the draft';
    },{once:true});
  )JS",content::EXECUTE_SCRIPT_NO_USER_GESTURE));
  const auto changed=Fill(Observe(),type,"阿一古\n第二行");
  ASSERT_TRUE(changed.FindDict("action"));
  EXPECT_NE("applied",*changed.FindDict("action")->FindString("status"));
  EXPECT_EQ("page changed the draft",content::EvalJs(work_,"commentEditor.innerText"));
  EXPECT_EQ(0,content::EvalJs(work_,"ceInputs"));
  const auto continued=Fill(Observe(),type,"阿一古\n第二行");
  ASSERT_TRUE(continued.FindDict("action"));
  EXPECT_EQ("applied",*continued.FindDict("action")->FindString("status"));
  EXPECT_EQ("阿一古\n第二行",content::EvalJs(work_,"commentEditor.innerText"));
  EXPECT_EQ(1,content::EvalJs(work_,"ceInputs"));
  EndWork();
}

IN_PROC_BROWSER_TEST_F(AssistantBackgroundTextBrowserTest,
                       EditableFocusHandlerCannotRedirectTheReplacement) {
  ASSERT_NO_FATAL_FAILURE(Prepare());
  ASSERT_NO_FATAL_FAILURE(ContentEditable(false));
  const int type=optimization_guide::proto::FORM_CONTROL_TYPE_CONTENT_EDITABLE;
  const int original_node=Node(Observe(),type);
  ASSERT_GT(original_node,0);
  ASSERT_TRUE(content::ExecJs(work_,R"JS(
    const other=document.createElement('input');other.value='other draft';
    commentEditor.after(other);window.otherEditor=other;
    commentEditor.addEventListener('focus',()=>other.focus({preventScroll:true}),{once:true});
  )JS",content::EXECUTE_SCRIPT_NO_USER_GESTURE));
  const auto rejected=FillEditableRoot(Observe(),original_node,"阿一古\n第二行");
  ASSERT_TRUE(rejected.FindDict("action"));
  EXPECT_NE("applied",*rejected.FindDict("action")->FindString("status"));
  EXPECT_EQ("旧草稿",content::EvalJs(work_,"commentEditor.innerText"));
  EXPECT_EQ("other draft",content::EvalJs(work_,"otherEditor.value"));
  EXPECT_EQ(0,content::EvalJs(work_,"ceBefore+ceInputs"));
  EXPECT_EQ(true,content::EvalJs(work_,"document.activeElement===otherEditor"));
  EXPECT_EQ(0,content::EvalJs(work_,"window.scrollY"));
  ExpectUserPageUntouched();
  const auto continued=FillEditableRoot(Observe(),original_node,"阿一古\n第二行");
  ASSERT_TRUE(continued.FindDict("action"));
  EXPECT_EQ("applied",*continued.FindDict("action")->FindString("status"));
  EndWork();
}

IN_PROC_BROWSER_TEST_F(AssistantBackgroundTextBrowserTest,
                       EditableMultilineFinishesBeforeInputHandlerChangesFocus) {
  ASSERT_NO_FATAL_FAILURE(Prepare());
  ASSERT_NO_FATAL_FAILURE(ContentEditable(true));
  const int type=optimization_guide::proto::FORM_CONTROL_TYPE_CONTENT_EDITABLE;
  ASSERT_TRUE(content::ExecJs(work_,R"JS(
    const other=document.createElement('input');other.value='other draft';
    document.body.append(other);window.otherEditor=other;
    commentEditor.addEventListener('input',()=>other.focus());
  )JS",content::EXECUTE_SCRIPT_NO_USER_GESTURE));
  const auto filled=Fill(Observe(),type,"阿一古\n第二行😀");
  ASSERT_TRUE(filled.FindDict("action"));
  EXPECT_EQ("applied",*filled.FindDict("action")->FindString("status"));
  EXPECT_EQ("阿一古\n第二行😀",content::EvalJs(work_,"commentEditor.innerText"));
  EXPECT_EQ("other draft",content::EvalJs(work_,"otherEditor.value"));
  EXPECT_EQ(1,content::EvalJs(work_,"ceBefore"));
  EXPECT_GT(content::EvalJs(work_,"ceInputs").ExtractInt(),0);
  EndWork();
}

IN_PROC_BROWSER_TEST_F(AssistantBackgroundTextBrowserTest,
                       PlainEditableMultilinePreservesActualNewlinesAndBoundaries) {
  ASSERT_NO_FATAL_FAILURE(Prepare());
  ASSERT_NO_FATAL_FAILURE(ContentEditable(false));
  const int type=optimization_guide::proto::FORM_CONTROL_TYPE_CONTENT_EDITABLE;
  ASSERT_TRUE(content::ExecJs(work_,R"JS(
    const following=document.createElement('p');following.textContent='Following article';
    commentEditor.parentElement.after(following);
  )JS",content::EXECUTE_SCRIPT_NO_USER_GESTURE));
  const int original_node=Node(Observe(),type);
  ASSERT_GT(original_node,0);
  for (const char* whitespace : {"normal", "pre-wrap"}) {
    ASSERT_TRUE(content::ExecJs(work_,content::JsReplace(
        "commentEditor.style.whiteSpace=$1",whitespace),
        content::EXECUTE_SCRIPT_NO_USER_GESTURE));
    for (const std::string replacement : {"第一行\n第二行😀", "first\n\nlast", "last\n", "\nleading\n\n", ""}) {
      SCOPED_TRACE(replacement);
      const auto filled=FillEditableRoot(Observe(),original_node,replacement);
      ASSERT_TRUE(filled.FindDict("action"));
      EXPECT_EQ("applied",*filled.FindDict("action")->FindString("status"));
      EXPECT_EQ(replacement,content::EvalJs(work_,"commentEditor.innerText"));
      const auto fresh=Observe();
      bool exact=false;
      const auto* rows=fresh.FindDict("action")->FindList("nodes");
      ASSERT_TRUE(rows);
      for (const auto& row : *rows) if (row.GetDict().FindInt("node_id")==original_node) {
        const auto* value=row.GetDict().FindString("field_value");
        ASSERT_TRUE(value);
        EXPECT_EQ(replacement,*value);
        exact=true;
      }
      EXPECT_TRUE(exact);
      const int before=content::EvalJs(work_,"ceBefore").ExtractInt();
      const int inputs=content::EvalJs(work_,"ceInputs").ExtractInt();
      const auto same=FillEditableRoot(fresh,original_node,replacement);
      ASSERT_TRUE(same.FindDict("action"));
      EXPECT_EQ("applied",*same.FindDict("action")->FindString("status"));
      EXPECT_EQ(before,content::EvalJs(work_,"ceBefore"));
      EXPECT_EQ(inputs,content::EvalJs(work_,"ceInputs"));
      ExpectUserPageUntouched();
    }
  }
  EndWork();
}

IN_PROC_BROWSER_TEST_F(AssistantBackgroundTextBrowserTest,
                       RichMultilineReplacementKeepsEventPayloadAndUndo) {
  ASSERT_NO_FATAL_FAILURE(Prepare());
  ASSERT_NO_FATAL_FAILURE(ContentEditable(false));
  const int type=optimization_guide::proto::FORM_CONTROL_TYPE_CONTENT_EDITABLE;
  ASSERT_TRUE(content::ExecJs(work_,R"JS(
    window.cePayloads=[];window.cePastes=0;
    commentEditor.addEventListener('paste',()=>++cePastes);
    for(const name of ['beforeinput','input']) commentEditor.addEventListener(name,e=>{
      const transfer=e.dataTransfer?.getData('text/plain');
      e.dataTransfer?.setData('text/plain','must not replace the payload');
      e.dataTransfer?.clearData();
      cePayloads.push({name,type:e.inputType,data:e.data,transfer,
        readonly:e.dataTransfer?.getData('text/plain')===transfer,
        trusted:e.isTrusted,value:e.target.innerText});
    });
  )JS",content::EXECUTE_SCRIPT_NO_USER_GESTURE));
  const std::string replacement="first\n\nlast\n";
  const auto filled=Fill(Observe(),type,replacement);
  ASSERT_TRUE(filled.FindDict("action"));
  EXPECT_EQ("applied",*filled.FindDict("action")->FindString("status"));
  EXPECT_EQ(replacement,content::EvalJs(work_,"commentEditor.innerText"));
  EXPECT_EQ(2,content::EvalJs(work_,"cePayloads.length"));
  EXPECT_EQ(true,content::EvalJs(work_,
      "cePayloads.every(e=>e.type==='insertReplacementText'&&e.data===null&&e.readonly&&e.trusted)"));
  EXPECT_EQ(replacement,content::EvalJs(work_,"cePayloads[0].transfer"));
  EXPECT_EQ(replacement,content::EvalJs(work_,"cePayloads[1].transfer"));
  EXPECT_EQ("旧草稿",content::EvalJs(work_,"cePayloads[0].value"));
  EXPECT_EQ(replacement,content::EvalJs(work_,"cePayloads[1].value"));
  EXPECT_EQ(0,content::EvalJs(work_,"cePastes"));
  EXPECT_EQ(true,content::EvalJs(work_,"document.execCommand('undo')"));
  EXPECT_EQ("旧草稿",content::EvalJs(work_,"commentEditor.innerText"));
  EXPECT_EQ(true,content::EvalJs(work_,"document.execCommand('redo')"));
  EXPECT_EQ(replacement,content::EvalJs(work_,"commentEditor.innerText"));
  EndWork();
}

IN_PROC_BROWSER_TEST_F(AssistantBackgroundTextBrowserTest,
                       PlaintextOnlyMultilineUsesPlainReplacementText) {
  ASSERT_NO_FATAL_FAILURE(Prepare());
  ASSERT_NO_FATAL_FAILURE(ContentEditable(false));
  ASSERT_TRUE(content::ExecJs(work_,
      "commentEditor.contentEditable='plaintext-only';commentEditor.style.whiteSpace='pre-wrap'",
      content::EXECUTE_SCRIPT_NO_USER_GESTURE));
  const int type=optimization_guide::proto::FORM_CONTROL_TYPE_CONTENT_EDITABLE;
  ASSERT_TRUE(content::ExecJs(work_,R"JS(
    window.plainPayloads=[];
    for(const name of ['beforeinput','input']) commentEditor.addEventListener(name,e=>{
      plainPayloads.push({name,type:e.inputType,data:e.data,
        transfer:e.dataTransfer?.getData('text/plain'),trusted:e.isTrusted});
    });
  )JS",content::EXECUTE_SCRIPT_NO_USER_GESTURE));
  const std::string replacement="first\n\nlast\n";
  const auto filled=Fill(Observe(),type,replacement);
  ASSERT_TRUE(filled.FindDict("action"));
  EXPECT_EQ("applied",*filled.FindDict("action")->FindString("status"));
  EXPECT_EQ(replacement,content::EvalJs(work_,"commentEditor.innerText"));
  EXPECT_EQ(2,content::EvalJs(work_,"plainPayloads.length"));
  EXPECT_EQ(true,content::EvalJs(work_,
      "plainPayloads.every(e=>e.type==='insertReplacementText'&&e.trusted)"));
  EXPECT_EQ(replacement,content::EvalJs(work_,"plainPayloads[0].data"));
  EXPECT_EQ(replacement,content::EvalJs(work_,"plainPayloads[1].transfer"));
  EndWork();
}

IN_PROC_BROWSER_TEST_F(AssistantBackgroundTextBrowserTest,
                       PlaintextMultilineUsesEffectiveWhitespaceAndRechecksMode) {
  ASSERT_NO_FATAL_FAILURE(Prepare());
  ASSERT_NO_FATAL_FAILURE(ContentEditable(false));
  const int type=optimization_guide::proto::FORM_CONTROL_TYPE_CONTENT_EDITABLE;
  const std::string replacement="first\n\nlast\n";
  for (const char* style : {"normal", "pre-line"}) {
    ASSERT_TRUE(content::ExecJs(work_,content::JsReplace(
        "commentEditor.textContent='旧草稿';ceBefore=ceInputs=0;"
        "commentEditor.contentEditable='plaintext-only';commentEditor.style.whiteSpace=$1",style),
        content::EXECUTE_SCRIPT_NO_USER_GESTURE));
    // Blink AdjustStyleForEditing maps both authored values to pre-wrap for
    // plaintext-only. Exercise the effective field, not an invalid refusal
    // premise based solely on element.style.
    EXPECT_EQ(style,content::EvalJs(work_,"commentEditor.style.whiteSpace"));
    EXPECT_EQ("pre-wrap",content::EvalJs(work_,"getComputedStyle(commentEditor).whiteSpace"));
    const auto observed=Observe();
    const int node=Node(observed,type);
    ASSERT_GT(node,0);
    const auto filled=FillEditableRoot(observed,node,replacement);
    ASSERT_TRUE(filled.FindDict("action"));
    EXPECT_EQ("applied",*filled.FindDict("action")->FindString("status"));
    EXPECT_EQ(replacement,content::EvalJs(work_,"commentEditor.innerText"));
    EXPECT_EQ(1,content::EvalJs(work_,"ceBefore"));
    EXPECT_EQ(1,content::EvalJs(work_,"ceInputs"));
    const auto fresh=Observe();
    ASSERT_TRUE(fresh.FindDict("action"));
    const auto* rows=fresh.FindDict("action")->FindList("nodes");
    ASSERT_TRUE(rows);
    bool exact=false;
    for(const auto& row : *rows) if(row.GetDict().FindInt("node_id")==node){
      const auto* value=row.GetDict().FindString("field_value");
      ASSERT_TRUE(value);
      EXPECT_EQ(replacement,*value);
      exact=true;
    }
    EXPECT_TRUE(exact);
  }
  ASSERT_TRUE(content::ExecJs(work_,
      "commentEditor.textContent='旧草稿';ceBefore=ceInputs=0;"
      "commentEditor.contentEditable='plaintext-only';commentEditor.style.whiteSpace='pre-wrap';"
      "commentEditor.addEventListener('beforeinput',()=>{commentEditor.contentEditable='true'},{once:true})",
      content::EXECUTE_SCRIPT_NO_USER_GESTURE));
  const auto changed=Fill(Observe(),type,"first\nlast");
  ASSERT_TRUE(changed.FindDict("action"));
  EXPECT_NE("applied",*changed.FindDict("action")->FindString("status"));
  EXPECT_EQ("旧草稿",content::EvalJs(work_,"commentEditor.innerText"));
  EXPECT_EQ(1,content::EvalJs(work_,"ceBefore"));
  EXPECT_EQ(0,content::EvalJs(work_,"ceInputs"));
  ASSERT_TRUE(content::ExecJs(work_,"commentEditor.contentEditable='plaintext-only'",
      content::EXECUTE_SCRIPT_NO_USER_GESTURE));
  const auto continued=Fill(Observe(),type,"first\nlast");
  ASSERT_TRUE(continued.FindDict("action"));
  EXPECT_EQ("applied",*continued.FindDict("action")->FindString("status"));
  EXPECT_EQ("first\nlast",content::EvalJs(work_,"commentEditor.innerText"));
  EndWork();
}

IN_PROC_BROWSER_TEST_F(AssistantBackgroundTextBrowserTest,
                       RichReplacementRechecksEditabilityAfterBeforeInput) {
  ASSERT_NO_FATAL_FAILURE(Prepare());
  ASSERT_NO_FATAL_FAILURE(ContentEditable(false));
  const int type=optimization_guide::proto::FORM_CONTROL_TYPE_CONTENT_EDITABLE;
  ASSERT_TRUE(content::ExecJs(work_,
      "commentEditor.addEventListener('beforeinput',()=>{commentEditor.contentEditable='plaintext-only'},{once:true})",
      content::EXECUTE_SCRIPT_NO_USER_GESTURE));
  const auto rejected=Fill(Observe(),type,"first\nlast");
  ASSERT_TRUE(rejected.FindDict("action"));
  EXPECT_NE("applied",*rejected.FindDict("action")->FindString("status"));
  EXPECT_EQ("旧草稿",content::EvalJs(work_,"commentEditor.innerText"));
  EXPECT_EQ(1,content::EvalJs(work_,"ceBefore"));
  EXPECT_EQ(0,content::EvalJs(work_,"ceInputs"));
  ASSERT_TRUE(content::ExecJs(work_,"commentEditor.contentEditable='true'",
      content::EXECUTE_SCRIPT_NO_USER_GESTURE));
  const auto continued=Fill(Observe(),type,"first\nlast");
  ASSERT_TRUE(continued.FindDict("action"));
  EXPECT_EQ("applied",*continued.FindDict("action")->FindString("status"));
  EXPECT_EQ("first\nlast",content::EvalJs(work_,"commentEditor.innerText"));
  EndWork();
}

IN_PROC_BROWSER_TEST_F(AssistantBackgroundTextBrowserTest,
                       RichReplacementRefusesAnUnobservableFragmentBeforeEvents) {
  ASSERT_NO_FATAL_FAILURE(Prepare());
  ASSERT_NO_FATAL_FAILURE(ContentEditable(false));
  const int type=optimization_guide::proto::FORM_CONTROL_TYPE_CONTENT_EDITABLE;
  const auto rejected=Fill(Observe(),type,std::string(2050,'\n'));
  ASSERT_TRUE(rejected.FindDict("action"));
  EXPECT_NE("applied",*rejected.FindDict("action")->FindString("status"));
  EXPECT_EQ("旧草稿",content::EvalJs(work_,"commentEditor.innerText"));
  EXPECT_EQ(0,content::EvalJs(work_,"ceBefore+ceInputs"));
  const auto continued=Fill(Observe(),type,"阿一古");
  ASSERT_TRUE(continued.FindDict("action"));
  EXPECT_EQ("applied",*continued.FindDict("action")->FindString("status"));
  EXPECT_EQ("阿一古",content::EvalJs(work_,"commentEditor.innerText"));
  EndWork();
}

IN_PROC_BROWSER_TEST_F(AssistantBackgroundTextBrowserTest,
                       EditablePasswordPurposeChangedAfterObserveNeverWrites) {
  ASSERT_NO_FATAL_FAILURE(Prepare());
  ASSERT_NO_FATAL_FAILURE(ContentEditable(false));
  const int type=optimization_guide::proto::FORM_CONTROL_TYPE_CONTENT_EDITABLE;
  const auto observed=Observe();
  ASSERT_GT(Node(observed,type),0);
  ASSERT_TRUE(content::ExecJs(work_,
      "window.cePastes=0;commentEditor.addEventListener('paste',()=>++cePastes);"
      "commentEditor.setAttribute('autocomplete','section-account current-password')",
      content::EXECUTE_SCRIPT_NO_USER_GESTURE));
  const auto denied=Fill(observed,type,"阿一古");
  ASSERT_TRUE(denied.FindDict("action"));
  EXPECT_NE("applied",*denied.FindDict("action")->FindString("status"));
  EXPECT_EQ("旧草稿",content::EvalJs(work_,"commentEditor.innerText"));
  EXPECT_EQ(0,content::EvalJs(work_,"ceBefore+ceInputs+cePastes"));
  ExpectUserPageUntouched();
  EndWork();
}

IN_PROC_BROWSER_TEST_F(AssistantBackgroundTextBrowserTest,
                       RedactedTelephoneCanBeEditedAfterFreshObservation) {
  CheckRedactedEdit("tel", optimization_guide::proto::FORM_CONTROL_TYPE_INPUT_TELEPHONE,
                    "13800138000", "13900139000");
}
IN_PROC_BROWSER_TEST_F(AssistantBackgroundTextBrowserTest,
                       RedactedEmailCanBeEditedAfterFreshObservation) {
  CheckRedactedEdit("email", optimization_guide::proto::FORM_CONTROL_TYPE_INPUT_EMAIL,
                    "lin@example.com", "new@example.com");
}
IN_PROC_BROWSER_TEST_F(AssistantBackgroundTextBrowserTest,
                       PrivateOldValueCannotOverrideAChangeOrReuseAnOldRef) {
  ASSERT_NO_FATAL_FAILURE(Prepare());
  ASSERT_NO_FATAL_FAILURE(Field("tel"));
  const int type = optimization_guide::proto::FORM_CONTROL_TYPE_INPUT_TELEPHONE;
  const auto first = Fill(Observe(), type, "13800138000");
  ASSERT_TRUE(first.FindDict("action"));
  ASSERT_EQ("applied", *first.FindDict("action")->FindString("status"));
  const auto old = Observe();
  ASSERT_TRUE(content::ExecJs(work_, "document.querySelector('#name').value='13700137000';fieldInputs=0;fieldChanges=0",
                            content::EXECUTE_SCRIPT_NO_USER_GESTURE));
  const auto changed = Fill(old, type, "13900139000");
  ASSERT_TRUE(changed.FindDict("action"));
  EXPECT_NE("applied", *changed.FindDict("action")->FindString("status"));
  EXPECT_EQ("13700137000", content::EvalJs(work_, "document.querySelector('#name').value"));
  EXPECT_EQ(0, content::EvalJs(work_, "fieldInputs+fieldChanges"));
  const auto fresh = Observe();
  Fill(old, type, "13900139000", "observation-required");
  const auto corrected = Fill(fresh, type, "13900139000");
  ASSERT_TRUE(corrected.FindDict("action"));
  EXPECT_EQ("applied", *corrected.FindDict("action")->FindString("status"));
  EXPECT_EQ("13900139000", content::EvalJs(work_, "document.querySelector('#name').value"));
  ASSERT_TRUE(content::ExecJs(work_, "document.querySelector('#name').value='x'.repeat(16001);fieldInputs=0;fieldChanges=0",
                            content::EXECUTE_SCRIPT_NO_USER_GESTURE));
  Fill(Observe(), type, "13900139000", "invalid-target");
  EXPECT_EQ(16001, content::EvalJs(work_, "document.querySelector('#name').value.length"));
  EXPECT_EQ(0, content::EvalJs(work_, "fieldInputs+fieldChanges"));
  EndWork();
}

IN_PROC_BROWSER_TEST_F(AssistantBackgroundTextBrowserTest,
                       PreexistingPrivateValueNeverAppearsInPublicReplies) {
  ASSERT_NO_FATAL_FAILURE(Prepare());
  ASSERT_NO_FATAL_FAILURE(Field("email"));
  const std::string canary = "native-private-old-value-9247@example.test";
  ASSERT_TRUE(content::ExecJs(work_, content::JsReplace(
      "document.querySelector('#name').value=$1", canary),
      content::EXECUTE_SCRIPT_NO_USER_GESTURE));
  const auto observed = Observe();
  const auto serialized = base::WriteJson(observed);
  ASSERT_TRUE(serialized);
  EXPECT_EQ(std::string::npos, serialized->find(canary));
  const auto changed = Fill(observed, optimization_guide::proto::FORM_CONTROL_TYPE_INPUT_EMAIL,
                             "new@example.com");
  ASSERT_TRUE(changed.FindDict("action"));
  EXPECT_EQ("applied", *changed.FindDict("action")->FindString("status"));
  const auto result_json = base::WriteJson(changed);
  ASSERT_TRUE(result_json);
  EXPECT_EQ(std::string::npos, result_json->find(canary));
  EXPECT_EQ("new@example.com", content::EvalJs(work_, "document.querySelector('#name').value"));
  EndWork();
}

IN_PROC_BROWSER_TEST_F(AssistantBackgroundTextBrowserTest,
                       OrdinaryTextControlsFillWithoutForegroundOrKeys) {
  ASSERT_NO_FATAL_FAILURE(Prepare());
  struct Case { const char* kind; int type; const char* value; };
  const Case cases[] = {
      {"text", optimization_guide::proto::FORM_CONTROL_TYPE_INPUT_TEXT, "小林"},
      {"search", optimization_guide::proto::FORM_CONTROL_TYPE_INPUT_SEARCH, "广州"},
      {"tel", optimization_guide::proto::FORM_CONTROL_TYPE_INPUT_TELEPHONE, "13800138000"},
      {"email", optimization_guide::proto::FORM_CONTROL_TYPE_INPUT_EMAIL, "lin@example.com"},
      {"url", optimization_guide::proto::FORM_CONTROL_TYPE_INPUT_URL, "https://example.com/lin"},
      {"textarea", optimization_guide::proto::FORM_CONTROL_TYPE_TEXT_AREA, "少盐\n不要香菜"}};
  for (const auto& c : cases) {
    SCOPED_TRACE(c.kind);
    ASSERT_NO_FATAL_FAILURE(Field(c.kind));
    const auto result = Fill(Observe(), c.type, c.value);
    ASSERT_TRUE(result.FindDict("action"));
    EXPECT_EQ("applied", *result.FindDict("action")->FindString("status"));
    EXPECT_EQ(c.value, content::EvalJs(work_, "document.querySelector('#name').value"));
    EXPECT_EQ(1, content::EvalJs(work_, "fieldInputs"));
    EXPECT_EQ(1, content::EvalJs(work_, "fieldChanges"));
    EXPECT_EQ(true, content::EvalJs(work_, "allFieldEventsTrusted"));
    ExpectUserPageUntouched();
  }
  ASSERT_NO_FATAL_FAILURE(Field("textarea"));
  ASSERT_TRUE(content::ExecJs(work_, "document.querySelector('#name').maxLength=2"));
  auto unicode = Fill(Observe(), optimization_guide::proto::FORM_CONTROL_TYPE_TEXT_AREA, "😀");
  ASSERT_TRUE(unicode.FindDict("action"));
  EXPECT_EQ("applied", *unicode.FindDict("action")->FindString("status"));
  EXPECT_EQ("😀", content::EvalJs(work_, "document.querySelector('#name').value"));
  auto unchanged = Fill(Observe(), optimization_guide::proto::FORM_CONTROL_TYPE_TEXT_AREA, "😀");
  ASSERT_TRUE(unchanged.FindDict("action"));
  EXPECT_EQ("applied", *unchanged.FindDict("action")->FindString("status"));
  EXPECT_EQ(1, content::EvalJs(work_, "fieldInputs"));
  EndWork();
}

IN_PROC_BROWSER_TEST_F(AssistantBackgroundTextBrowserTest,
                       ChangedTextValueAndSensitiveStateNeverDispatchWrites) {
  ASSERT_NO_FATAL_FAILURE(Prepare());
  struct Case { const char* kind; int type; const char* mutation; const char* value; };
  const Case cases[] = {
      {"tel", optimization_guide::proto::FORM_CONTROL_TYPE_INPUT_TELEPHONE,
       "f.value='human draft'", "13800138000"},
      {"email", optimization_guide::proto::FORM_CONTROL_TYPE_INPUT_EMAIL,
       "f.autocomplete='one-time-code'", "lin@example.com"},
      {"tel", optimization_guide::proto::FORM_CONTROL_TYPE_INPUT_TELEPHONE,
       "f.autocomplete='cc-number'", "13800138000"},
      {"email", optimization_guide::proto::FORM_CONTROL_TYPE_INPUT_EMAIL,
       "f.type='password';f.type='email'", "lin@example.com"},
      {"textarea", optimization_guide::proto::FORM_CONTROL_TYPE_TEXT_AREA,
       "f.value='human draft'", "少盐\n不要香菜"},
      {"textarea", optimization_guide::proto::FORM_CONTROL_TYPE_TEXT_AREA,
       "f.readOnly=true", "少盐"},
      {"textarea", optimization_guide::proto::FORM_CONTROL_TYPE_TEXT_AREA,
       "f.autocomplete='one-time-code'", "少盐"},
      {"tel", optimization_guide::proto::FORM_CONTROL_TYPE_INPUT_TELEPHONE,
       "f.disabled=true", "13800138000"}};
  for (const auto& c : cases) {
    SCOPED_TRACE(c.kind);
    SCOPED_TRACE(c.mutation);
    ASSERT_NO_FATAL_FAILURE(Field(c.kind));
    const auto observed = Observe();
    ASSERT_TRUE(content::ExecJs(work_, std::string("{const f=document.querySelector('#name');") +
        c.mutation + ";}", content::EXECUTE_SCRIPT_NO_USER_GESTURE));
    const auto before = content::EvalJs(work_, "document.querySelector('#name').value").ExtractString();
    const auto result = Fill(observed, c.type, c.value);
    ASSERT_TRUE(result.FindDict("action"));
    EXPECT_NE("applied", *result.FindDict("action")->FindString("status"));
    EXPECT_EQ(before, content::EvalJs(work_, "document.querySelector('#name').value"));
    EXPECT_EQ(0, content::EvalJs(work_, "fieldInputs+fieldChanges"));
    ExpectUserPageUntouched();
  }
  EndWork();
}

IN_PROC_BROWSER_TEST_F(AssistantBackgroundTextBrowserTest,
                       InvalidValuesAndPageRewritesAreNeverReportedAsApplied) {
  ASSERT_NO_FATAL_FAILURE(Prepare());
  struct Case { const char* kind; int type; const char* setup; const char* value; const char* final; int events; };
  const Case cases[] = {
      {"email", optimization_guide::proto::FORM_CONTROL_TYPE_INPUT_EMAIL,
       "", "not-an-email", "", 0},
      {"tel", optimization_guide::proto::FORM_CONTROL_TYPE_INPUT_TELEPHONE,
       "", "138\n0013", "", 0},
      {"textarea", optimization_guide::proto::FORM_CONTROL_TYPE_TEXT_AREA,
       "f.maxLength=3", "too long", "", 0},
      {"textarea", optimization_guide::proto::FORM_CONTROL_TYPE_TEXT_AREA,
       "f.maxLength=2", "😀a", "", 0},
      {"textarea", optimization_guide::proto::FORM_CONTROL_TYPE_TEXT_AREA,
       "", "first\r\nsecond", "", 0},
      {"email", optimization_guide::proto::FORM_CONTROL_TYPE_INPUT_EMAIL,
       "f.oninput=()=>f.value='page@example.com'", "lin@example.com", "page@example.com", 1},
      {"textarea", optimization_guide::proto::FORM_CONTROL_TYPE_TEXT_AREA,
       "f.oninput=()=>f.value='page changed'", "少盐", "page changed", 1}};
  for (const auto& c : cases) {
    SCOPED_TRACE(c.kind);
    SCOPED_TRACE(c.value);
    ASSERT_NO_FATAL_FAILURE(Field(c.kind));
    ASSERT_TRUE(content::ExecJs(work_, std::string("{const f=document.querySelector('#name');") +
        c.setup + ";}", content::EXECUTE_SCRIPT_NO_USER_GESTURE));
    const auto result = Fill(Observe(), c.type, c.value);
    ASSERT_TRUE(result.FindDict("action"));
    EXPECT_NE("applied", *result.FindDict("action")->FindString("status"));
    EXPECT_EQ(c.final, content::EvalJs(work_, "document.querySelector('#name').value"));
    EXPECT_EQ(c.events, content::EvalJs(work_, "fieldInputs"));
    ExpectUserPageUntouched();
  }
  EndWork();
}
