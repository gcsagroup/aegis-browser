// Copyright 2026 GCSA
// Real renderer reads and original View lease. No Node/model or grant setters.
class AssistantMaterialReadScopeBrowserTest : public AssistantConversationViewBrowserTest {
 public:
  AssistantMaterialReadScopeBrowserTest();
  ~AssistantMaterialReadScopeBrowserTest() override;
 protected:
  void SetUpOnMainThread() override;
  base::DictValue Document(content::WebContents* page) {
    const auto id = "tab-" + base::NumberToString(tabs::TabInterface::GetFromContents(page)->GetHandle().raw_value());
    const auto catalog = Rpc("context/catalog", {});
    for (const auto& value : *catalog.FindList("tabs")) {
      const auto& row = value.GetDict(); if (*row.FindString("tabId") != id) continue;
      auto doc = scope_.Clone();
      for (const char* key : {"tabId", "documentId", "url", "title"}) doc.Set(key, *row.FindString(key));
      return doc;
    }
    ADD_FAILURE() << "Actual Native document missing"; return {};
  }
  base::DictValue Pins(bool a, bool b) {
    base::ListValue ids, docs;
    if (a) { ids.Append(*a_.FindString("tabId")); docs.Append(a_.Clone()); }
    if (b) { ids.Append(*b_.FindString("tabId")); docs.Append(b_.Clone()); }
    return Rpc("context/pins", base::DictValue().Set("sessionId", "chat-A")
        .Set("tabIds", std::move(ids)).Set("documents", std::move(docs))
        .Set("sharingIntent", base::DictValue().Set("kind", "manual").Set("version", ++manual_version_)));
  }
  base::DictValue Proof() { return Rpc("context/reference-scope", scope_request_.Clone()); }
  base::DictValue ReadPayload(const base::DictValue& proof) {
    const auto& grant = proof.FindList("grants")->front().GetDict();
    return base::DictValue().Set("contextId", context_).Set("originSurfaceId", kSurface)
        .Set("originViewStamp", stamp_).Set("originStamp", stamp_)
        .Set("sessionId", "chat-A").Set("requestId", "material-reader")
        .Set("targetStamp", *grant.FindString("targetStamp")).Set("revision", *grant.FindInt("revision"))
        .Set("document", a_.Clone()).Set("query", base::DictValue().Set("kind", "read").Set("offset", 0));
  }
  void ExpectBody(const base::DictValue& result) {
    ASSERT_TRUE(result.FindString("text"));
    EXPECT_NE(std::string::npos, result.FindString("text")->find("UNCHANGED-A-BODY"));
    EXPECT_EQ(std::string::npos, result.FindString("text")->find("UNRELATED-B-BODY"));
  }
  void ReconnectReadRequest(bool select = false) {
    base::DictValue registration;
    ASSERT_TRUE(broker_->OpenSurface(kSurface, browser()->GetWeakPtr(), registration));
    ASSERT_TRUE(broker_->ConfirmSurface(kSurface));
    context_ = *registration.FindString("contextId");
    scope_ = registration.FindDict("scope")->Clone();
    if (select) {
      ASSERT_TRUE(Select("chat-A", *State().FindString("stamp")).FindString("stamp"));
    }
    stamp_ = *State().FindString("stamp");
    a_ = Document(browser()->GetActiveTabInterface()->GetContents());
    ASSERT_TRUE(ViewBind("material-reader", stamp_).FindString("token"));
    scope_request_ = base::DictValue().Set("originSurfaceId", kSurface).Set("originViewStamp", stamp_)
        .Set("sessionId", "chat-A").Set("requestId", "material-reader")
        .Set("sources", base::ListValue().Append(base::DictValue()
            .Set("contextId", context_).Set("document", a_.Clone())));
  }
  void Matrix(const base::DictValue& before, const base::DictValue& after, const char* stage) {
    auto facts = base::DictValue().Set("stage", stage).Set("document", a_.Clone())
        .Set("before", before.Clone()).Set("after", after.Clone());
    const auto encoded = base::WriteJson(facts); ASSERT_TRUE(encoded);
    RecordProperty(stage, *encoded); LOG(INFO) << "Aegis material-read-scope " << *encoded;
  }
  base::DictValue a_, b_, scope_request_;
  std::string stamp_;
  int manual_version_ = 0;
};

AssistantMaterialReadScopeBrowserTest::AssistantMaterialReadScopeBrowserTest() = default;
AssistantMaterialReadScopeBrowserTest::~AssistantMaterialReadScopeBrowserTest() = default;

IN_PROC_BROWSER_TEST_F(AssistantMaterialReadScopeBrowserTest,
                      Directory32PinsKeepProofBatch10AndReject33WithoutMutation) {
  base::DictValue registration;
  ASSERT_TRUE(broker_->OpenSurface("capacity-peer", browser()->GetWeakPtr(), registration));
  EXPECT_EQ(1, registration.FindInt("sharedDirectoryVersion"));
  EXPECT_EQ(32, registration.FindInt("sharedDirectoryLimit"));
  for (int i = 2; i < 33; ++i) {
    auto* page = chrome::AddAndReturnTabAt(browser(),
        embedded_test_server()->GetURL("/capacity-" + base::NumberToString(i)), -1, false);
    ASSERT_TRUE(page); ASSERT_TRUE(content::WaitForLoadStop(page));
  }
  const auto first = Rpc("context/catalog", {});
  ASSERT_EQ(32u, first.FindList("tabs")->size());
  ASSERT_EQ(32, first.FindInt("nextCursor"));
  base::ListValue ids, documents, sources;
  for (const auto& item : *first.FindList("tabs")) {
    const auto& row = item.GetDict();
    ASSERT_TRUE(row.FindString("documentId"));
    auto document = scope_.Clone();
    for (const char* key : {"tabId", "documentId", "url", "title"})
      document.Set(key, *row.FindString(key));
    ids.Append(*row.FindString("tabId"));
    documents.Append(document.Clone());
    sources.Append(base::DictValue().Set("contextId", context_).Set("document", std::move(document)));
  }
  auto pins = base::DictValue().Set("sessionId", "chat-A").Set("tabIds", ids.Clone())
      .Set("documents", documents.Clone()).Set("sharingIntent", base::DictValue()
          .Set("kind", "manual").Set("version", ++manual_version_));
  ASSERT_TRUE(Rpc("context/pins", pins.Clone()).FindInt("revision"));
  auto scope = scope_request_.Clone(); scope.Set("sources", sources.Clone());
  Rpc("context/reference-scope", scope.Clone(), "protocol-error");
  base::DictValue last_proof;
  for (size_t offset = 0; offset < sources.size(); offset += 10) {
    base::ListValue batch;
    for (size_t i = offset; i < std::min(offset + 10, sources.size()); ++i) batch.Append(sources[i].Clone());
    auto request = scope_request_.Clone(); request.Set("sources", std::move(batch));
    last_proof = Rpc("context/reference-scope", std::move(request));
    ASSERT_TRUE(last_proof.FindList("grants"));
    EXPECT_LE(last_proof.FindList("grants")->size(), 10u);
  }
  auto read = ReadPayload(last_proof); read.Set("document", documents[30].Clone());
  EXPECT_TRUE(Rpc("context/reference-read", std::move(read)).FindString("text"));
  const auto before = Rpc("context/catalog", {});
  const auto tail = Rpc("context/catalog", base::DictValue()
      .Set("revision", *before.FindInt("revision")).Set("cursor", 32));
  ASSERT_EQ(1u, tail.FindList("tabs")->size());
  ids.Append(*tail.FindList("tabs")->front().GetDict().FindString("tabId"));
  pins.Set("tabIds", std::move(ids));
  Rpc("context/pins", std::move(pins), "protocol-error");
  EXPECT_EQ(before, Rpc("context/catalog", {})) << "Overflow must preserve the accepted 32-member grant";
  auto original = scope_request_.Clone();
  EXPECT_TRUE(Rpc("context/reference-scope", std::move(original)).FindList("grants"));
}
void AssistantMaterialReadScopeBrowserTest::SetUpOnMainThread() {
  AssistantConversationViewBrowserTest::SetUpOnMainThread();
  embedded_test_server()->RegisterRequestHandler(base::BindRepeating(
      [](const net::test_server::HttpRequest& request) -> std::unique_ptr<net::test_server::HttpResponse> {
        auto response = std::make_unique<net::test_server::BasicHttpResponse>();
        response->set_content_type("text/html");
        response->set_content(request.relative_url == "/material-b"
            ? "<!doctype html><title>Material B</title><h1>UNRELATED-B-BODY</h1>"
            : "<!doctype html><title>Material A</title><h1>UNCHANGED-A-BODY</h1>");
        return response;
      }));
  ASSERT_TRUE(embedded_test_server()->Start());
  ASSERT_TRUE(ui_test_utils::NavigateToURL(browser(), embedded_test_server()->GetURL("/material-a")));
  auto* a = browser()->GetActiveTabInterface()->GetContents();
  auto* b = chrome::AddAndReturnTabAt(browser(), embedded_test_server()->GetURL("/material-b"), -1, false);
  ASSERT_TRUE(b); ASSERT_TRUE(content::WaitForLoadStop(b));
  ASSERT_EQ(a, browser()->GetActiveTabInterface()->GetContents());
  AssistantTabData::GetOrCreateForWebContents(b)->SetBinding("page-C");
  a_ = Document(a); b_ = Document(b);
  ASSERT_TRUE(a_.FindString("documentId")); ASSERT_TRUE(b_.FindString("documentId"));
  const auto view = Select("chat-A", *State().FindString("stamp"));
  ASSERT_TRUE(view.FindString("stamp")); stamp_ = *view.FindString("stamp");
  ASSERT_TRUE(Pins(true, false).FindInt("revision"));
  ASSERT_TRUE(ViewBind("material-reader", stamp_).FindString("token"));
  scope_request_ = base::DictValue().Set("originSurfaceId", kSurface).Set("originViewStamp", stamp_)
      .Set("sessionId", "chat-A").Set("requestId", "material-reader")
      .Set("sources", base::ListValue().Append(base::DictValue().Set("contextId", context_).Set("document", a_.Clone())));
}

IN_PROC_BROWSER_TEST_F(AssistantMaterialReadScopeBrowserTest,
                      HostRestartKeepsCommittedMaterialReadableWithoutNewSharingIntent) {
  const auto original = Proof();
  ASSERT_TRUE(original.FindList("grants"));
  const auto old_read = ReadPayload(original);
  ExpectBody(Rpc("context/reference-read", old_read.Clone()));
  const auto old_context = context_;

  broker_->ResetForServiceRestart();
  base::DictValue registration;
  ASSERT_TRUE(broker_->OpenSurface(kSurface, browser()->GetWeakPtr(), registration));
  ASSERT_TRUE(broker_->ConfirmSurface(kSurface));
  context_ = *registration.FindString("contextId");
  ASSERT_NE(old_context, context_);
  const auto view = State();
  ASSERT_EQ("chat-A", *view.FindString("sessionId"));
  stamp_ = *view.FindString("stamp");
  Rpc("context/reference-read", old_read.Clone(), "scope-mismatch");

  // The user has not shared anything again. Read only the current Native
  // document identity; a new epoch must honor the already committed member.
  a_ = Document(browser()->GetActiveTabInterface()->GetContents());
  ASSERT_TRUE(AssistantTabData::GetOrCreateForWebContents(
      browser()->GetActiveTabInterface()->GetContents())->shared().contains("chat-A"));
  ASSERT_TRUE(ViewBind("post-restart-reader", stamp_).FindString("token"));
  scope_request_.Set("originViewStamp", stamp_);
  scope_request_.Set("requestId", "post-restart-reader");
  scope_request_.Set("sources", base::ListValue().Append(base::DictValue()
      .Set("contextId", context_).Set("document", a_.Clone())));
  const auto fresh = Proof();
  ASSERT_TRUE(fresh.FindList("grants"));
  auto read = ReadPayload(fresh);
  read.Set("requestId", "post-restart-reader");
  ExpectBody(Rpc("context/reference-read", std::move(read)));
}

IN_PROC_BROWSER_TEST_F(AssistantMaterialReadScopeBrowserTest,
                      HostRestartDoesNotRestoreWithdrawnMaterialsOrOrdinaryReset) {
  ASSERT_TRUE(Pins(false, false).FindInt("revision"));
  broker_->ResetForServiceRestart();
  ASSERT_NO_FATAL_FAILURE(ReconnectReadRequest());
  EXPECT_FALSE(AssistantTabData::GetOrCreateForWebContents(
      browser()->GetActiveTabInterface()->GetContents())->shared().contains("chat-A"));
  Rpc("context/reference-scope", scope_request_.Clone(), "not-shared");
  manual_version_ = 0;
  ASSERT_TRUE(Pins(true, false).FindInt("revision"));
  ASSERT_TRUE(Proof().FindList("grants"));
  broker_->Reset();
  ASSERT_NO_FATAL_FAILURE(ReconnectReadRequest(true));
  EXPECT_FALSE(AssistantTabData::GetOrCreateForWebContents(
      browser()->GetActiveTabInterface()->GetContents())->shared().contains("chat-A"));
  Rpc("context/reference-scope", scope_request_.Clone(), "not-shared");
}

IN_PROC_BROWSER_TEST_F(AssistantMaterialReadScopeBrowserTest,
                      HostRestartUsesCurrentDocumentAndLeavesUnsharedTabDenied) {
  const auto old_document = a_.Clone();
  ASSERT_TRUE(ui_test_utils::NavigateToURL(browser(), embedded_test_server()->GetURL("/material-a-new")));
  broker_->ResetForServiceRestart();
  ASSERT_NO_FATAL_FAILURE(ReconnectReadRequest());
  EXPECT_NE(*old_document.FindString("documentId"), *a_.FindString("documentId"));
  const auto fresh = Proof(); ASSERT_TRUE(fresh.FindList("grants"));
  ExpectBody(Rpc("context/reference-read", ReadPayload(fresh)));
  auto old = ReadPayload(fresh); old.Set("document", old_document.Clone());
  Rpc("context/reference-read", std::move(old), "stale-document");
  auto unshared = scope_request_.Clone();
  auto* other = browser()->GetTabStripModel()->GetWebContentsAt(1);
  ASSERT_TRUE(other);
  unshared.Set("sources", base::ListValue().Append(base::DictValue()
      .Set("contextId", context_).Set("document", Document(other))));
  Rpc("context/reference-scope", std::move(unshared), "not-shared");
}

IN_PROC_BROWSER_TEST_F(AssistantMaterialReadScopeBrowserTest,
                      HostRestartDetachCleanupSurvivesContextReplacementAndMoveBack) {
  broker_.reset();
  auto* page = browser()->GetActiveTabInterface()->GetContents();
  auto* other = CreateBrowser(browser()->GetProfile());
  const auto armed = std::make_shared<bool>(false);
  const auto moved = std::make_shared<bool>(false);
  broker_ = std::make_unique<AssistantBrowserBroker>(browser()->GetProfile(),
      base::BindLambdaForTesting([this, page, other, armed, moved](const std::string&) {
        if (!*armed || *moved) return;
        *moved = true;
        auto* origin = browser()->GetTabStripModel();
        auto* remote = other->GetTabStripModel();
        const int index = origin->GetIndexOfWebContents(page);
        ASSERT_GE(index, 0);
        remote->InsertWebContentsAt(0, origin->DetachWebContentsAtForInsertion(index), AddTabTypes::ADD_ACTIVE);
        const int remote_index = remote->GetIndexOfWebContents(page);
        ASSERT_GE(remote_index, 0);
        origin->InsertWebContentsAt(0, remote->DetachWebContentsAtForInsertion(remote_index), AddTabTypes::ADD_ACTIVE);
      }), base::BindRepeating([](const std::string&, int) {}));
  ASSERT_NO_FATAL_FAILURE(ReconnectReadRequest(true));
  ASSERT_TRUE(Pins(true, false).FindInt("revision"));
  *armed = true;
  broker_->ResetForServiceRestart();
  *armed = false;
  ASSERT_TRUE(*moved);
  EXPECT_EQ(page, browser()->GetActiveTabInterface()->GetContents());
  EXPECT_FALSE(AssistantTabData::GetOrCreateForWebContents(page)->shared().contains("chat-A"));
  ASSERT_NO_FATAL_FAILURE(ReconnectReadRequest());
  Rpc("context/reference-scope", scope_request_.Clone(), "not-shared");
}

IN_PROC_BROWSER_TEST_F(AssistantMaterialReadScopeBrowserTest,
                      HostRestartRequiresFreshProofAndAcceptsNewManualVersionOne) {
  ASSERT_TRUE(Pins(true, true).FindInt("revision"));
  ASSERT_TRUE(Pins(true, false).FindInt("revision"));
  ASSERT_GT(manual_version_, 1);
  const auto original = Proof();
  ASSERT_TRUE(original.FindList("grants"));
  const auto old_read = ReadPayload(original);
  ExpectBody(Rpc("context/reference-read", old_read.Clone()));
  const auto old_context = context_;

  broker_->ResetForServiceRestart();
  base::DictValue registration;
  ASSERT_TRUE(broker_->OpenSurface(kSurface, browser()->GetWeakPtr(), registration));
  ASSERT_TRUE(broker_->ConfirmSurface(kSurface));
  context_ = *registration.FindString("contextId");
  EXPECT_NE(old_context, context_);
  const auto view = State();
  ASSERT_TRUE(view.FindString("sessionId"));
  EXPECT_EQ("chat-A", *view.FindString("sessionId"));
  stamp_ = *view.FindString("stamp");
  Rpc("context/reference-read", old_read.Clone(), "scope-mismatch");

  // A replacement Host starts its own manual intent counter from zero.
  manual_version_ = 0;
  const auto renewed = Pins(true, false);
  EXPECT_EQ(true, renewed.FindBool("intentApplied"));
  ASSERT_TRUE(renewed.FindInt("revision"));
  ASSERT_TRUE(ViewBind("fresh-material-reader", stamp_).FindString("token"));
  scope_request_.Set("originViewStamp", stamp_);
  scope_request_.Set("requestId", "fresh-material-reader");
  scope_request_.Set("sources", base::ListValue().Append(base::DictValue()
      .Set("contextId", context_).Set("document", a_.Clone())));
  const auto fresh = Proof();
  ASSERT_TRUE(fresh.FindList("grants"));
  auto fresh_read = ReadPayload(fresh);
  fresh_read.Set("requestId", "fresh-material-reader");
  ExpectBody(Rpc("context/reference-read", std::move(fresh_read)));

  const auto withdrawn = Pins(false, false);
  EXPECT_EQ(true, withdrawn.FindBool("intentApplied"));
  auto* a_data = AssistantTabData::GetOrCreateForWebContents(
      browser()->GetActiveTabInterface()->GetContents());
  EXPECT_FALSE(a_data->shared().contains("chat-A"));
  base::ListValue old_ids, old_docs;
  old_ids.Append(*a_.FindString("tabId")); old_docs.Append(a_.Clone());
  Rpc("context/pins", base::DictValue().Set("contextId", old_context)
      .Set("sessionId", "chat-A").Set("tabIds", std::move(old_ids))
      .Set("documents", std::move(old_docs)).Set("sharingIntent", base::DictValue()
          .Set("kind", "manual").Set("version", 99)), "scope-mismatch");
  EXPECT_FALSE(a_data->shared().contains("chat-A"));
}

IN_PROC_BROWSER_TEST_F(AssistantMaterialReadScopeBrowserTest,
                      FreshProofKeepsTheOriginalLeaseAndRejectsOldCollectionRevision) {
  const auto original = Proof(); ASSERT_TRUE(original.FindList("grants"));
  ExpectBody(Rpc("context/reference-read", ReadPayload(original)));
  ASSERT_TRUE(Pins(true, true).FindInt("revision"));
  const auto current = Proof(); ASSERT_TRUE(current.FindList("grants"));
  Matrix(original, current, "pure-addition");
  auto check = scope_request_.Clone(); check.Set("expected", original.Clone());
  Rpc("context/reference-scope", std::move(check), "stale-document");
  Rpc("context/reference-read", ReadPayload(original), "not-shared");
  EXPECT_EQ(*original.FindList("grants")->front().GetDict().FindString("targetStamp"),
            *current.FindList("grants")->front().GetDict().FindString("targetStamp"));
  ExpectBody(Rpc("context/reference-read", ReadPayload(current)));
}

IN_PROC_BROWSER_TEST_F(AssistantMaterialReadScopeBrowserTest,
                      WithdrawalAndRegrantCannotReviveTheOriginalReference) {
  const auto original = Proof(); ASSERT_TRUE(original.FindList("grants"));
  ASSERT_TRUE(Pins(true, true).FindInt("revision"));
  const auto addition = Proof(); ASSERT_TRUE(addition.FindList("grants"));
  Matrix(original, addition, "before-withdrawal");
  ASSERT_TRUE(Pins(false, true).FindInt("revision"));
  Rpc("context/reference-scope", scope_request_.Clone(), "not-shared");
  ASSERT_TRUE(Pins(true, true).FindInt("revision"));
  const auto regranted = Proof(); ASSERT_TRUE(regranted.FindList("grants"));
  Matrix(original, regranted, "withdraw-and-regrant");
  EXPECT_NE(*original.FindList("grants")->front().GetDict().FindString("targetStamp"),
            *regranted.FindList("grants")->front().GetDict().FindString("targetStamp"))
      << "A new authorization edge must not reuse the withdrawn edge's proof";
  auto stale = scope_request_.Clone(); stale.Set("expected", original.Clone());
  Rpc("context/reference-scope", std::move(stale), "stale-document");
  Rpc("context/reference-read", ReadPayload(original), "not-shared");
  ExpectBody(Rpc("context/reference-read", ReadPayload(regranted)));
}

IN_PROC_BROWSER_TEST_F(AssistantMaterialReadScopeBrowserTest,
                      UnrelatedAdditionDoesNotRejectAnAlreadyPendingReferenceRead) {
  const auto proof = Proof(); ASSERT_TRUE(proof.FindList("grants"));
  base::test::TestFuture<base::DictValue, std::string> pending;
  broker_->HandleRequest("pending-material-read", "context/reference-read", ReadPayload(proof), pending.GetCallback());
  ASSERT_FALSE(pending.IsReady()) << "The real renderer read must actually be pending";
  ASSERT_TRUE(Pins(true, true).FindInt("revision"));
  ASSERT_TRUE(pending.Wait());
  EXPECT_EQ("", pending.Get<1>()) << "Adding B must not revoke a pending read of unchanged A";
  if (pending.Get<1>().empty()) ExpectBody(pending.Get<0>());
}

IN_PROC_BROWSER_TEST_F(AssistantMaterialReadScopeBrowserTest,
                      WithdrawalCannotBeUndoneForAnAlreadyPendingRead) {
  const auto proof = Proof(); ASSERT_TRUE(proof.FindList("grants"));
  base::test::TestFuture<base::DictValue, std::string> pending;
  broker_->HandleRequest("pending-withdrawal", "context/reference-read", ReadPayload(proof), pending.GetCallback());
  ASSERT_FALSE(pending.IsReady());
  ASSERT_TRUE(Pins(false, true).FindInt("revision"));
  ASSERT_TRUE(Pins(true, true).FindInt("revision"));
  ASSERT_TRUE(pending.Wait());
  EXPECT_EQ("not-shared", pending.Get<1>());
  EXPECT_FALSE(pending.Get<0>().FindString("text"));
  const auto current = Proof(); ASSERT_TRUE(current.FindList("grants"));
  ExpectBody(Rpc("context/reference-read", ReadPayload(current)));
}

IN_PROC_BROWSER_TEST_F(AssistantMaterialReadScopeBrowserTest,
                      UnrelatedWithdrawalAndNoopPreserveTheOriginalEdge) {
  ASSERT_TRUE(Pins(true, true).FindInt("revision"));
  const auto original = Proof(); ASSERT_TRUE(original.FindList("grants"));
  const auto noop = Pins(true, true); ASSERT_TRUE(noop.FindInt("revision"));
  auto expected = scope_request_.Clone(); expected.Set("expected", original.Clone());
  ASSERT_TRUE(Rpc("context/reference-scope", std::move(expected)).FindList("grants"));
  base::test::TestFuture<base::DictValue, std::string> pending;
  broker_->HandleRequest("pending-remove-other", "context/reference-read", ReadPayload(original), pending.GetCallback());
  ASSERT_FALSE(pending.IsReady());
  ASSERT_TRUE(Pins(true, false).FindInt("revision"));
  ASSERT_TRUE(pending.Wait()); EXPECT_EQ("", pending.Get<1>());
  if (pending.Get<1>().empty()) ExpectBody(pending.Get<0>());
  const auto current = Proof(); ASSERT_TRUE(current.FindList("grants"));
  EXPECT_EQ(*original.FindList("grants")->front().GetDict().FindString("targetStamp"),
            *current.FindList("grants")->front().GetDict().FindString("targetStamp"));
}

IN_PROC_BROWSER_TEST_F(AssistantMaterialReadScopeBrowserTest,
                      AnotherSessionsWithdrawalDoesNotRotateThisSessionsEdge) {
  const auto original = Proof(); ASSERT_TRUE(original.FindList("grants"));
  auto share = base::DictValue().Set("sessionId", "chat-Z")
      .Set("tabIds", base::ListValue().Append(*a_.FindString("tabId")))
      .Set("documents", base::ListValue().Append(a_.Clone()));
  ASSERT_TRUE(Rpc("context/pins", std::move(share)).FindInt("revision"));
  auto remove = base::DictValue().Set("sessionId", "chat-Z")
      .Set("tabIds", base::ListValue()).Set("documents", base::ListValue());
  ASSERT_TRUE(Rpc("context/pins", std::move(remove)).FindInt("revision"));
  auto expected = scope_request_.Clone(); expected.Set("expected", original.Clone());
  ASSERT_TRUE(Rpc("context/reference-scope", std::move(expected)).FindList("grants"));
  ExpectBody(Rpc("context/reference-read", ReadPayload(original)));
}

IN_PROC_BROWSER_TEST_F(AssistantMaterialReadScopeBrowserTest,
                      SameUrlNewDocumentCannotReuseTheOriginalReference) {
  const auto original = Proof(); ASSERT_TRUE(original.FindList("grants"));
  ExpectBody(Rpc("context/reference-read", ReadPayload(original)));
  ASSERT_TRUE(ui_test_utils::NavigateToURL(browser(), GURL(*a_.FindString("url"))));
  const auto replacement = Document(browser()->GetActiveTabInterface()->GetContents());
  ASSERT_EQ(*a_.FindString("url"), *replacement.FindString("url"));
  ASSERT_NE(*a_.FindString("documentId"), *replacement.FindString("documentId"));
  Rpc("context/reference-read", ReadPayload(original), "stale-document");
  Rpc("context/reference-scope", scope_request_.Clone(), "stale-document");
}

// Created membership keeps existing document grants independent of navigation.
IN_PROC_BROWSER_TEST_F(AssistantMaterialReadScopeBrowserTest,
                      CreatedSharingPreservesSourceGrantWithoutRenewingNavigation) {
  const auto original = Proof(); ASSERT_TRUE(original.FindList("grants"));
  ExpectBody(Rpc("context/reference-read", ReadPayload(original)));
  auto* first = browser()->GetActiveTabInterface()->GetContents();
  auto& added = chrome::NewTab(browser(), NewTabTypes::kNewTabCommand);
  ASSERT_TRUE(ui_test_utils::NavigateToURL(browser(), embedded_test_server()->GetURL("/material-b?created")));
  const auto c = Document(&added);
  auto created = [&](const base::DictValue& doc, bool include_replacement) {
    base::ListValue ids, docs;
    ids.Append(*a_.FindString("tabId")); ids.Append(*c.FindString("tabId"));
    if (*doc.FindString("tabId") != *c.FindString("tabId")) ids.Append(*doc.FindString("tabId"));
    docs.Append(doc.Clone());
    if (include_replacement) docs.Append(a_.Clone());
    return base::DictValue().Set("sessionId", "chat-A").Set("tabIds", std::move(ids))
        .Set("documents", std::move(docs)).Set("sharingIntent", base::DictValue()
            .Set("kind", "created").Set("tabIds", base::ListValue().Append(*doc.FindString("tabId"))));
  };
  ASSERT_TRUE(Rpc("context/pins", created(c, false)).FindInt("revision"));
  const auto added_proof = Proof(); ASSERT_TRUE(added_proof.FindList("grants"));
  ExpectBody(Rpc("context/reference-read", ReadPayload(added_proof)));
  EXPECT_EQ(*original.FindList("grants")->front().GetDict().FindString("targetStamp"),
            *added_proof.FindList("grants")->front().GetDict().FindString("targetStamp"));
  browser()->tab_strip_model()->ActivateTabAt(browser()->tab_strip_model()->GetIndexOfWebContents(first));
  ASSERT_TRUE(ui_test_utils::NavigateToURL(browser(), GURL(*a_.FindString("url"))));
  const auto old_document = a_.Clone(); a_ = Document(first);
  ASSERT_NE(*old_document.FindString("documentId"), *a_.FindString("documentId"));
  auto& next = chrome::NewTab(browser(), NewTabTypes::kNewTabCommand);
  ASSERT_TRUE(ui_test_utils::NavigateToURL(browser(), embedded_test_server()->GetURL("/material-b?next")));
  const auto d = Document(&next);
  auto* data = AssistantTabData::FromWebContents(&next); ASSERT_TRUE(data);
  Rpc("context/pins", created(d, true), "stale-document");
  EXPECT_TRUE(data->CanShareCreated(context_, "chat-A", manual_version_));
  const auto committed = Rpc("context/pins", created(d, false));
  ASSERT_TRUE(committed.FindInt("revision"));
  // This is the old source-grant route, not a ban on a legitimate fresh v3
  // reference to a newly observed document. Creation must not renew that grant.
  Rpc("context/read", base::DictValue().Set("sessionId", "chat-A")
      .Set("requestId", "created-source-grant-probe").Set("revision", *committed.FindInt("revision"))
      .Set("document", a_.Clone()), "not-shared");
  EXPECT_FALSE(data->CanShareCreated(context_, "chat-A", manual_version_));
}
