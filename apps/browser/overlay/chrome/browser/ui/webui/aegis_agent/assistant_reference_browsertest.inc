// Native seed is not advertised until the modern product consumer is ready.
IN_PROC_BROWSER_TEST_F(AssistantConversationViewBrowserTest,
                       ConversationSeedPreservesOldMaterialsAndPublishesAtomically) {
  Select("chat-A", *State().FindString("stamp"));
  auto* contents = browser()->GetActiveTabInterface()->GetContents();
  auto* data = AssistantTabData::FromWebContents(contents);
  data->SetShared("chat-A", true);
  base::DictValue registration;
  ASSERT_TRUE(broker_->OpenSurface("seed-peer", browser()->GetWeakPtr(), registration));
  ASSERT_TRUE(broker_->ConfirmSurface("seed-peer"));
  const auto peer = State("seed-peer"), before = State();
  const auto source = CurrentSource(); ASSERT_TRUE(source.is_dict());
  const std::string tab = *source.GetDict().FindString("sourceId");
  const auto catalog = Rpc("context/catalog", {});
  int notifications = 0;
  auto observer = data->Observe(base::BindLambdaForTesting([&] {
    ++notifications;
    EXPECT_EQ("chat-Y", *State().FindString("sessionId"));
    EXPECT_NE(*before.FindString("stamp"), *State().FindString("stamp"));
    EXPECT_NE(*peer.FindString("stamp"), *State("seed-peer").FindString("stamp"));
    EXPECT_TRUE(data->shared().contains("chat-A"));
    EXPECT_TRUE(data->shared().contains("chat-Y"));
    EXPECT_GT(*Rpc("context/catalog", {}).FindInt("revision"), *catalog.FindInt("revision"));
  }));
  const auto seeded = Seed("chat-Y", *before.FindString("stamp"), source.Clone());
  ASSERT_TRUE(seeded.FindString("seededTabId"));
  EXPECT_EQ(tab, *seeded.FindString("seededTabId"));
  EXPECT_EQ(1, notifications);
  EXPECT_EQ("page-B", data->binding());
  EXPECT_EQ(std::set<std::string>({"page-B", "chat-A", "chat-Y"}), data->shared());
  EXPECT_EQ("chat-Y", *State().FindString("sessionId"));
  // NTP membership is not an HTML document or a CU permission.
  const auto permission = Rpc("context/action-permission", base::DictValue()
      .Set("surfaceId", kSurface).Set("sessionId", "chat-Y").Set("operation", "state"));
  EXPECT_EQ(false, permission.FindBool("allowed"));
}

IN_PROC_BROWSER_TEST_F(AssistantConversationViewBrowserTest,
                       ConversationSeedDoesNotRetargetAfterSelectionOrNavigation) {
  const auto a = Select("chat-A", *State().FindString("stamp"));
  auto source = CurrentSource(); ASSERT_TRUE(source.is_dict());
  auto* original = browser()->GetActiveTabInterface()->GetContents();
  auto& replacement = chrome::NewTab(browser(), NewTabTypes::kNewTabCommand);
  const auto skipped = Seed("chat-Y", *a.FindString("stamp"), source.Clone());
  ASSERT_TRUE(skipped.Find("seededTabId")); EXPECT_TRUE(skipped.Find("seededTabId")->is_none());
  EXPECT_EQ("chat-Y", *State().FindString("sessionId"));
  EXPECT_FALSE(AssistantTabData::FromWebContents(original)->shared().contains("chat-Y"));
  EXPECT_FALSE(AssistantTabData::FromWebContents(&replacement)->shared().contains("chat-Y"));
  const auto b = Select("chat-B", *State().FindString("stamp"));
  source = CurrentSource();
  ASSERT_TRUE(ui_test_utils::NavigateToURL(browser(), GURL("about:blank")));
  ASSERT_NE(*source.GetDict().FindString("sourceStamp"),
            *CurrentSource().GetDict().FindString("sourceStamp"));
  const auto changed = Seed("chat-Z", *b.FindString("stamp"), std::move(source));
  ASSERT_TRUE(changed.Find("seededTabId")); EXPECT_TRUE(changed.Find("seededTabId")->is_none());
  EXPECT_FALSE(AssistantTabData::FromWebContents(&replacement)->shared().contains("chat-Z"));
  // A reused SID may not seed again after a skipped seed or explicit unshare.
  Select("chat-B", *State().FindString("stamp"));
  const auto unchanged = State();
  Seed("chat-Y", *unchanged.FindString("stamp"), CurrentSource(), "unavailable");
  EXPECT_EQ(unchanged, State());
}

IN_PROC_BROWSER_TEST_F(AssistantConversationViewBrowserTest,
                       ConversationSeedRejectsBusyStaleAndExistingChats) {
  const auto a = Select("chat-A", *State().FindString("stamp"));
  const auto source = CurrentSource();
  Seed("page-B", *a.FindString("stamp"), source.Clone(), "unavailable");
  const auto source_lease = SourceBind("seed-source-running", "page-B");
  ASSERT_TRUE(source_lease.FindString("token"));
  Seed("chat-Y", *a.FindString("stamp"), source.Clone(), "busy");
  EXPECT_EQ(source_lease, SourceBind("seed-source-running", "page-B"));
  Rpc("context/navigation-end", base::DictValue().Set("surfaceId", kSurface)
      .Set("sessionId", "page-B").Set("requestId", "seed-source-running")
      .Set("token", *source_lease.FindString("token")));
  const auto lease = ViewBind("seed-running", *a.FindString("stamp"));
  const auto catalog = Rpc("context/catalog", {});
  Seed("chat-Y", *a.FindString("stamp"), source.Clone(), "busy");
  EXPECT_EQ(a, State()); EXPECT_EQ(catalog, Rpc("context/catalog", {}));
  EXPECT_EQ(lease, ViewBind("seed-running", *a.FindString("stamp")));
  Rpc("context/navigation-end", base::DictValue().Set("surfaceId", kSurface)
      .Set("sessionId", "chat-A").Set("requestId", "seed-running")
      .Set("token", *lease.FindString("token")));
  const auto seeded = Seed("chat-Y", *a.FindString("stamp"), source.Clone());
  ASSERT_TRUE(seeded.FindString("seededTabId"));
  Seed("chat-Z", *a.FindString("stamp"), source.Clone(), "stale-document");
  const auto current = State();
  Seed("chat-Y", *current.FindString("stamp"), source.Clone(), "unavailable");
  Rpc("context/pins", base::DictValue().Set("sessionId", "chat-Y")
      .Set("tabIds", base::ListValue()).Set("documents", base::ListValue()));
  Seed("chat-Y", *current.FindString("stamp"), source.Clone(), "unavailable");
  EXPECT_EQ(current, State());
  EXPECT_FALSE(AssistantTabData::FromWebContents(browser()->GetActiveTabInterface()->GetContents())
      ->shared().contains("chat-Y"));
  auto malformed = source.Clone(); malformed.GetDict().Set("url", "https://example.com");
  Seed("chat-Z", *current.FindString("stamp"), std::move(malformed), "protocol-error");
  EXPECT_EQ(current, State());
}

IN_PROC_BROWSER_TEST_F(AssistantConversationViewBrowserTest,
                       ConversationSeedRefusesCapacityWithoutEvictingOldMaterials) {
  const auto a = Select("chat-A", *State().FindString("stamp"));
  auto* data = AssistantTabData::FromWebContents(browser()->GetActiveTabInterface()->GetContents());
  for (int index = 1; index < 64; ++index) data->SetShared("old-" + base::NumberToString(index), true);
  const auto old = data->shared(); ASSERT_EQ(64u, old.size());
  Seed("chat-Y", *a.FindString("stamp"), CurrentSource(), "unavailable");
  EXPECT_EQ(a, State()); EXPECT_EQ(old, data->shared());
  const auto no_source = Seed("chat-Y", *a.FindString("stamp"), base::Value());
  ASSERT_TRUE(no_source.Find("seededTabId")); EXPECT_TRUE(no_source.Find("seededTabId")->is_none());
  EXPECT_EQ("chat-Y", *State().FindString("sessionId")); EXPECT_EQ(old, data->shared());
}

IN_PROC_BROWSER_TEST_F(AssistantConversationViewBrowserTest,
                       ConversationSeedEarlyObserverKeepsNewLeaseAndSurvivesTeardown) {
  const auto a = Select("chat-A", *State().FindString("stamp"));
  auto page = content::WebContents::Create(content::WebContents::CreateParams(browser()->GetProfile()));
  auto* data = AssistantTabData::GetOrCreateForWebContents(page.get());
  bool armed = false;
  int observed = 0;
  int before_revision = 0;
  base::DictValue new_lease;
  // Register before insertion, hence before the Broker's metadata observer.
  auto early = data->Observe(base::BindLambdaForTesting([&] {
    if (!armed) return;
    ++observed;
    EXPECT_EQ("chat-Y", *State().FindString("sessionId"));
    EXPECT_TRUE(data->shared().contains("chat-Y"));
    const auto catalog = Rpc("context/catalog", {});
    EXPECT_GT(*catalog.FindInt("revision"), before_revision);
    new_lease = ViewBind("seed-reentrant-Y", *State().FindString("stamp"), "chat-Y");
  }));
  browser()->tab_strip_model()->AppendWebContents(std::move(page), true);
  auto source = CurrentSource(); ASSERT_TRUE(source.is_dict());
  const auto before = Rpc("context/catalog", {});
  before_revision = *before.FindInt("revision");
  armed = true;
  const auto seeded = Seed("chat-Y", *a.FindString("stamp"), source.Clone());
  ASSERT_TRUE(seeded.FindString("seededTabId")); ASSERT_EQ(1, observed);
  ASSERT_TRUE(new_lease.FindString("token"));
  EXPECT_GT(*Rpc("context/catalog", {}).FindInt("revision"), *before.FindInt("revision"));
  EXPECT_EQ(new_lease, ViewBind("seed-reentrant-Y", *State().FindString("stamp"), "chat-Y"));
  Seed("chat-Z", *State().FindString("stamp"), source.Clone(), "busy");
  Rpc("context/navigation-end", base::DictValue().Set("surfaceId", kSurface)
      .Set("sessionId", "chat-Y").Set("requestId", "seed-reentrant-Y")
      .Set("token", *new_lease.FindString("token")));
  armed = false;
  bool destroyed = false;
  auto teardown = data->Observe(base::BindLambdaForTesting([&] {
    destroyed = true; broker_.reset();
  }));
  const auto z = Seed("chat-Z", *State().FindString("stamp"), std::move(source));
  EXPECT_TRUE(destroyed);
  ASSERT_TRUE(z.FindString("sessionId")); EXPECT_EQ("chat-Z", *z.FindString("sessionId"));
}

IN_PROC_BROWSER_TEST_F(AssistantConversationViewBrowserTest,
                       ConversationSeedGrantsOnlyTheExactHtmlReference) {
  embedded_test_server()->RegisterRequestHandler(base::BindRepeating(
      [](const net::test_server::HttpRequest&) -> std::unique_ptr<net::test_server::HttpResponse> {
        auto response = std::make_unique<net::test_server::BasicHttpResponse>();
        response->set_content_type("text/html");
        response->set_content("<!doctype html><title>Seed</title><body>EXACT-SEED-REFERENCE</body>");
        return response;
      }));
  ASSERT_TRUE(embedded_test_server()->Start());
  const auto url = embedded_test_server()->GetURL("/seed");
  ASSERT_TRUE(ui_test_utils::NavigateToURL(browser(), url));
  Select("chat-A", *State().FindString("stamp"));
  const auto prior_source = CurrentSource();
  const auto before_reload = State();
  ASSERT_TRUE(ui_test_utils::NavigateToURL(browser(), url));
  ASSERT_NE(*prior_source.GetDict().FindString("sourceStamp"),
            *CurrentSource().GetDict().FindString("sourceStamp"));
  const auto skipped = Seed("chat-reloaded", *before_reload.FindString("stamp"), prior_source.Clone());
  ASSERT_TRUE(skipped.Find("seededTabId")); EXPECT_TRUE(skipped.Find("seededTabId")->is_none());
  EXPECT_FALSE(AssistantTabData::FromWebContents(browser()->GetActiveTabInterface()->GetContents())
      ->shared().contains("chat-reloaded"));
  Select("chat-A", *State().FindString("stamp"));
  const auto source = CurrentSource(); const auto catalog = Rpc("context/catalog", {});
  base::DictValue document = scope_.Clone();
  for (const auto& value : *catalog.FindList("tabs")) {
    const auto& row = value.GetDict();
    if (*row.FindString("tabId") != *catalog.FindString("activeTabId")) continue;
    for (const char* key : {"tabId", "documentId", "url", "title"}) {
      ASSERT_TRUE(row.FindString(key)); document.Set(key, *row.FindString(key));
    }
  }
  const auto original_grant = Rpc("context/pins", base::DictValue().Set("sessionId", "chat-A")
      .Set("tabIds", base::ListValue().Append(*document.FindString("tabId")))
      .Set("documents", base::ListValue().Append(document.Clone())));
  ASSERT_TRUE(original_grant.FindInt("revision"));
  // A physical owner can exist without a navigation lease. A fresh chat must
  // neither bypass it nor stop it while committing unrelated read membership.
  const auto physical_grant = Rpc("context/pins", base::DictValue().Set("sessionId", "page-B")
      .Set("tabIds", base::ListValue().Append(*document.FindString("tabId")))
      .Set("documents", base::ListValue().Append(document.Clone())));
  const auto permission = Rpc("context/action-permission", base::DictValue()
      .Set("surfaceId", kSurface).Set("sessionId", "page-B").Set("operation", "grant")
      .Set("requestId", "seed-physical").Set("revision", 0)
      .Set("readRevision", *physical_grant.FindInt("revision")).Set("scope", "task"));
  ASSERT_EQ(true, permission.FindBool("allowed"));
  auto begin = base::DictValue().Set("sessionId", "page-B").Set("requestId", "seed-physical")
      .Set("revision", *physical_grant.FindInt("revision"))
      .Set("permissionRevision", *permission.FindInt("revision"));
  ASSERT_EQ(true, Rpc("context/action-begin", begin.Clone()).FindBool("accepted"));
  const auto active_view = State();
  Seed("chat-Y", *active_view.FindString("stamp"), source.Clone(), "busy");
  EXPECT_EQ(active_view, State());
  ASSERT_EQ(true, Rpc("context/action-begin", std::move(begin)).FindBool("accepted"));
  ASSERT_EQ(true, Rpc("context/action-end", base::DictValue().Set("sessionId", "page-B")
      .Set("requestId", "seed-physical")).FindBool("inputStopped"));
  const auto seeded = Seed("chat-Y", *State().FindString("stamp"), source.Clone());
  ASSERT_TRUE(seeded.FindString("stamp")); const std::string stamp = *seeded.FindString("stamp");
  const auto lease = ViewBind("seed-read", stamp, "chat-Y"); ASSERT_TRUE(lease.FindString("token"));
  const auto proof = Rpc("context/reference-scope", base::DictValue()
      .Set("originSurfaceId", kSurface).Set("originViewStamp", stamp)
      .Set("sessionId", "chat-Y").Set("requestId", "seed-read")
      .Set("sources", base::ListValue().Append(base::DictValue()
          .Set("contextId", context_).Set("document", document.Clone()))));
  ASSERT_TRUE(proof.FindList("grants")); ASSERT_EQ(1u, proof.FindList("grants")->size());
  const auto& grant = proof.FindList("grants")->front().GetDict();
  const auto read = Rpc("context/reference-read", base::DictValue().Set("originSurfaceId", kSurface)
      .Set("originViewStamp", stamp).Set("originStamp", stamp)
      .Set("targetStamp", *grant.FindString("targetStamp")).Set("sessionId", "chat-Y")
      .Set("requestId", "seed-read").Set("revision", *grant.FindInt("revision"))
      .Set("document", document.Clone()).Set("query", base::DictValue().Set("kind", "read").Set("offset", 0)));
  ASSERT_TRUE(read.FindString("text"));
  EXPECT_NE(std::string::npos, read.FindString("text")->find("EXACT-SEED-REFERENCE"));
  EXPECT_EQ("page-B", AssistantTabData::FromWebContents(browser()->GetActiveTabInterface()->GetContents())->binding());
  Rpc("context/navigation-end", base::DictValue().Set("surfaceId", kSurface).Set("sessionId", "chat-Y")
      .Set("requestId", "seed-read").Set("token", *lease.FindString("token")));
  const auto restored = Select("chat-A", *State().FindString("stamp"));
  ViewBind("seed-original-read", *restored.FindString("stamp"));
  const auto old_proof = Rpc("context/reference-scope", base::DictValue()
      .Set("originSurfaceId", kSurface).Set("originViewStamp", *restored.FindString("stamp"))
      .Set("sessionId", "chat-A").Set("requestId", "seed-original-read")
      .Set("sources", base::ListValue().Append(base::DictValue()
          .Set("contextId", context_).Set("document", document.Clone()))));
  ASSERT_TRUE(old_proof.FindList("grants")); ASSERT_EQ(1u, old_proof.FindList("grants")->size());
  EXPECT_EQ(original_grant.FindInt("revision"),
            old_proof.FindList("grants")->front().GetDict().FindInt("revision"));
}

IN_PROC_BROWSER_TEST_F(AssistantConversationViewBrowserTest,
                       ConversationSeedSkipsForeignAndClosedSources) {
  const auto a = Select("chat-A", *State().FindString("stamp"));
  auto foreign = CurrentSource(); ASSERT_TRUE(foreign.is_dict());
  auto* other = CreateBrowser(browser()->GetProfile());
  auto* foreign_data = AssistantTabData::GetOrCreateForWebContents(other->GetActiveTabInterface()->GetContents());
  foreign.GetDict().Set("sourceId", "tab-" + base::NumberToString(other->GetActiveTabInterface()->GetHandle().raw_value()));
  const auto skipped = Seed("chat-Y", *a.FindString("stamp"), std::move(foreign));
  ASSERT_TRUE(skipped.Find("seededTabId")); EXPECT_TRUE(skipped.Find("seededTabId")->is_none());
  EXPECT_FALSE(foreign_data->shared().contains("chat-Y"));
  auto* original = browser()->GetActiveTabInterface()->GetContents();
  EXPECT_FALSE(AssistantTabData::FromWebContents(original)->shared().contains("chat-Y"));
  chrome::NewTab(browser(), NewTabTypes::kNewTabCommand);
  browser()->tab_strip_model()->ActivateTabAt(0);
  auto source = CurrentSource();
  chrome::CloseTab(browser());
  const auto closed = Seed("chat-Z", *State().FindString("stamp"), std::move(source));
  ASSERT_TRUE(closed.Find("seededTabId")); EXPECT_TRUE(closed.Find("seededTabId")->is_none());
  EXPECT_FALSE(AssistantTabData::FromWebContents(browser()->GetActiveTabInterface()->GetContents())
      ->shared().contains("chat-Z"));
}

// The private snapshot stays distinct from legacy source provenance. Only the
// unspent intent is offered by the catalog; querying it grants no authority.
IN_PROC_BROWSER_TEST_F(AssistantConversationViewBrowserTest,
                       CreationConversationSnapshotIsFrozenWithoutAuthority) {
  auto* source = browser()->GetActiveTabInterface()->GetContents();
  const auto empty = AssistantTabData::CaptureConversation(browser());
  ASSERT_TRUE(empty.has_value()); EXPECT_TRUE(empty->session_id.empty());
  Select("chat-A", *State().FindString("stamp"));
  const auto before = Rpc("context/catalog", {});
  const auto captured = AssistantTabData::Capture(source, true);
  ASSERT_TRUE(captured.conversation_snapshot.has_value());
  EXPECT_EQ("chat-A", captured.conversation_snapshot->session_id);
  EXPECT_EQ("user-link", captured.kind);
  EXPECT_EQ("page-B", captured.source_session_id);
  EXPECT_TRUE(captured.source_kind.empty());
  const auto script = AssistantTabData::Capture(source, false);
  EXPECT_EQ("script", script.kind);
  EXPECT_FALSE(script.conversation_snapshot.has_value());
  EXPECT_EQ(before, Rpc("context/catalog", {}));
  Select("chat-C", *State().FindString("stamp"));
  EXPECT_EQ("chat-A", captured.conversation_snapshot->session_id);
  EXPECT_EQ("page-B", AssistantTabData::FromWebContents(source)->binding());
  EXPECT_EQ(std::set<std::string>({"page-B"}), AssistantTabData::FromWebContents(source)->shared());
}

IN_PROC_BROWSER_TEST_F(AssistantConversationViewBrowserTest,
                       CreationConversationScopesAreExplicitAcrossNestedWindows) {
  Select("chat-A", *State().FindString("stamp"));
  AssistantTabData::CreationScope outer(browser());
  ASSERT_TRUE(outer.conversation_snapshot().has_value());
  EXPECT_EQ("chat-A", outer.conversation_snapshot()->session_id);
  auto* other = CreateBrowser(browser()->GetProfile());
  base::DictValue registration;
  ASSERT_TRUE(broker_->OpenSurface("snapshot-other", other->GetWeakPtr(), registration));
  ASSERT_TRUE(broker_->ConfirmSurface("snapshot-other"));
  const std::string other_context = *registration.FindString("contextId");
  const auto other_state = Rpc("context/conversation-view", base::DictValue()
      .Set("contextId", other_context).Set("surfaceId", "snapshot-other").Set("operation", "state"));
  Rpc("context/conversation-view", base::DictValue().Set("contextId", other_context)
      .Set("surfaceId", "snapshot-other").Set("operation", "select")
      .Set("sessionId", "other-Y").Set("expectedStamp", *other_state.FindString("stamp")));
  AssistantTabData::CreationScope second(other), unspecified;
  ASSERT_TRUE(second.conversation_snapshot().has_value());
  EXPECT_EQ("other-Y", second.conversation_snapshot()->session_id);
  EXPECT_FALSE(unspecified.conversation_snapshot().has_value());
  Select("chat-C", *State().FindString("stamp"));
  // The actual inner browser command freezes C, never an ambient outer A/Y.
  auto& created = chrome::NewTab(browser(), NewTabTypes::kNewTabCommand);
  const auto* data = AssistantTabData::FromWebContents(&created);
  ASSERT_TRUE(data); ASSERT_TRUE(data->creation().conversation_snapshot.has_value());
  EXPECT_EQ("chat-C", data->creation().conversation_snapshot->session_id);
  EXPECT_EQ("chat-A", outer.conversation_snapshot()->session_id);
  EXPECT_EQ("other-Y", second.conversation_snapshot()->session_id);
  EXPECT_TRUE(data->creation().source_session_id.empty());
  EXPECT_TRUE(data->creation().source_kind.empty());
  EXPECT_TRUE(data->shared().empty()); EXPECT_TRUE(data->binding().empty());
  const auto catalog = Rpc("context/catalog", {});
  const std::string created_id = "tab-" + base::NumberToString(tabs::TabInterface::GetFromContents(&created)->GetHandle().raw_value());
  bool found = false;
  for (const auto& value : *catalog.FindList("tabs")) {
    const auto& record = value.GetDict();
    if (*record.FindString("tabId") != created_id) continue;
    found = true; const auto* fact = record.FindDict("creation"); ASSERT_TRUE(fact);
    EXPECT_EQ(2u, fact->size());
    EXPECT_EQ("independent", *fact->FindString("kind"));
    EXPECT_EQ(true, fact->FindBool("userInitiated"));
  }
  EXPECT_TRUE(found);
  EXPECT_EQ("chat-C", *State().FindString("sessionId"));
  Select("chat-D", *State().FindString("stamp"));
  auto* duplicate = chrome::DuplicateTabAt(browser(), browser()->tab_strip_model()->active_index());
  ASSERT_TRUE(duplicate);
  const auto* copy = AssistantTabData::FromWebContents(duplicate);
  ASSERT_TRUE(copy); ASSERT_TRUE(copy->creation().conversation_snapshot.has_value());
  EXPECT_EQ("chat-D", copy->creation().conversation_snapshot->session_id);
  EXPECT_TRUE(copy->creation().source_session_id.empty());
  EXPECT_TRUE(copy->shared().empty()); EXPECT_TRUE(copy->binding().empty());
}

IN_PROC_BROWSER_TEST_F(AssistantConversationViewBrowserTest,
                       CreationConversationQueryRejectsMissingAmbiguousAndInvalidOwners) {
  Select("chat-A", *State().FindString("stamp"));
  EXPECT_FALSE(AssistantTabData::CaptureConversation(nullptr).has_value());
  auto* unknown = CreateBrowser(browser()->GetProfile());
  EXPECT_FALSE(AssistantTabData::CaptureConversation(unknown).has_value());
  {
    auto competing = AssistantTabData::ObserveConversationQuery(base::BindLambdaForTesting(
        [&](BrowserWindowInterface* target, std::vector<AssistantTabData::ConversationSnapshot>& answers) {
          if (target == browser()) answers.push_back({"competing-context", "chat-A", 0});
          if (target == unknown) answers.push_back({"competing-context", "invalid/identifier", 0});
        }));
    EXPECT_FALSE(AssistantTabData::CaptureConversation(browser()).has_value());
    EXPECT_FALSE(AssistantTabData::CaptureConversation(unknown).has_value());
  }
  const auto one = AssistantTabData::CaptureConversation(browser());
  ASSERT_TRUE(one.has_value()); EXPECT_EQ("chat-A", one->session_id);
  auto* private_window = CreateBrowser(browser()->GetProfile()->GetPrimaryOTRProfile(true));
  EXPECT_FALSE(AssistantTabData::CaptureConversation(private_window).has_value());
  broker_.reset();
  EXPECT_FALSE(AssistantTabData::CaptureConversation(browser()).has_value());
}

IN_PROC_BROWSER_TEST_F(AssistantConversationViewBrowserTest,
                       CreationConversationSnapshotDiscardCopiesButHistoryDoesNotRestore) {
  Select("chat-A", *State().FindString("stamp"));
  AssistantTabData::CreationScope scope(browser());
  auto original = content::WebContents::Create(content::WebContents::CreateParams(browser()->GetProfile()));
  auto* data = AssistantTabData::GetOrCreateForWebContents(original.get());
  data->MarkIndependent(scope.conversation_snapshot()); data->SetBinding("legacy-B");
  auto discarded = content::WebContents::Create(content::WebContents::CreateParams(browser()->GetProfile()));
  Select("chat-C", *State().FindString("stamp"));
  AssistantTabData::CopyForDiscard(original.get(), discarded.get());
  const auto* copy = AssistantTabData::FromWebContents(discarded.get());
  ASSERT_TRUE(copy); ASSERT_TRUE(copy->creation().conversation_snapshot.has_value());
  EXPECT_EQ("chat-A", copy->creation().conversation_snapshot->session_id);
  EXPECT_EQ("legacy-B", copy->binding()); EXPECT_TRUE(copy->shared().empty());
  std::map<std::string, std::string> extra;
  AssistantTabData::PopulateRestoreData(original.get(), extra);
  ASSERT_EQ(1u, extra.size());
  EXPECT_EQ(std::string::npos, extra.begin()->second.find("chat-A"));
  auto restored = content::WebContents::Create(content::WebContents::CreateParams(browser()->GetProfile()));
  ASSERT_TRUE(AssistantTabData::RestoreFromData(restored.get(), extra));
  const auto* history = AssistantTabData::FromWebContents(restored.get());
  ASSERT_TRUE(history); EXPECT_EQ("legacy-B", history->binding());
  EXPECT_FALSE(history->creation().conversation_snapshot.has_value());
  EXPECT_TRUE(history->shared().empty());
  data->MarkHistory("history-C");
  EXPECT_FALSE(data->creation().conversation_snapshot.has_value());
  auto task_contents = content::WebContents::Create(content::WebContents::CreateParams(browser()->GetProfile()));
  auto* task = AssistantTabData::GetOrCreateForWebContents(task_contents.get());
  AssistantTabData::Creation task_fact;
  task_fact.kind = "assistant-task"; task_fact.user_initiated = false;
  task_fact.source_session_id = "task-S"; task_fact.source_request_id = "task-R";
  task_fact.source_kind = "browser-workspace";
  ASSERT_TRUE(task->SetWorkspaceCreation(std::move(task_fact)));
  EXPECT_FALSE(task->creation().conversation_snapshot.has_value());
  EXPECT_EQ("task-S", task->creation().source_session_id);
  EXPECT_EQ("task-R", task->creation().source_request_id);
}

IN_PROC_BROWSER_TEST_F(AssistantConversationViewBrowserTest,
                       CreatedSharingFreezesReceiverAndCannotReplayAfterUnshare) {
  Select("chat-A", *State().FindString("stamp"));
  auto& contents = chrome::NewTab(browser(), NewTabTypes::kNewTabCommand);
  auto* data = AssistantTabData::FromWebContents(&contents);
  ASSERT_TRUE(data); ASSERT_TRUE(data->creation().conversation_snapshot);
  EXPECT_EQ(context_, data->creation().conversation_snapshot->context_id);
  EXPECT_EQ(0, data->creation().conversation_snapshot->manual_version);
  const std::string tab = *CurrentSource().GetDict().FindString("sourceId");
  Select("chat-Y", *State().FindString("stamp"));
  auto payload = [&] { return base::DictValue().Set("sessionId", "chat-A")
      .Set("tabIds", base::ListValue().Append(tab)).Set("documents", base::ListValue())
      .Set("sharingIntent", base::DictValue().Set("kind", "created")
          .Set("tabIds", base::ListValue().Append(tab))); };
  const auto committed = Rpc("context/pins", payload());
  ASSERT_TRUE(committed.FindInt("revision"));
  EXPECT_TRUE(data->shared().contains("chat-A"));
  EXPECT_FALSE(data->shared().contains("chat-Y"));
  EXPECT_TRUE(data->binding().empty());
  EXPECT_EQ("chat-Y", *State().FindString("sessionId"));
  Rpc("context/pins", payload(), "stale-document");
  Rpc("context/pins", base::DictValue().Set("sessionId", "chat-A")
      .Set("tabIds", base::ListValue()).Set("documents", base::ListValue())
      .Set("sharingIntent", base::DictValue().Set("kind", "manual").Set("version", 1)));
  Rpc("context/pins", payload(), "stale-document");
  EXPECT_FALSE(data->shared().contains("chat-A"));
  const auto permission = Rpc("context/action-permission", base::DictValue()
      .Set("surfaceId", kSurface).Set("sessionId", "chat-A").Set("operation", "state"));
  EXPECT_EQ(false, permission.FindBool("allowed"));
}

IN_PROC_BROWSER_TEST_F(AssistantConversationViewBrowserTest,
                       CreatedSharingManualWatermarkPrecedesLateCreationMetadata) {
  Select("chat-A", *State().FindString("stamp"));
  AssistantTabData::CreationScope opening(browser());
  ASSERT_TRUE(opening.conversation_snapshot());
  Rpc("context/pins", base::DictValue().Set("sessionId", "chat-A")
      .Set("tabIds", base::ListValue()).Set("documents", base::ListValue())
      .Set("sharingIntent", base::DictValue().Set("kind", "manual").Set("version", 1)));
  auto page = content::WebContents::Create(content::WebContents::CreateParams(browser()->GetProfile()));
  auto* data = AssistantTabData::GetOrCreateForWebContents(page.get());
  data->MarkIndependent(opening.conversation_snapshot());
  browser()->tab_strip_model()->AppendWebContents(std::move(page), true);
  const std::string tab = *CurrentSource().GetDict().FindString("sourceId");
  EXPECT_FALSE(data->CanShareCreated(context_, "chat-A", 1));
  Rpc("context/pins", base::DictValue().Set("sessionId", "chat-A")
      .Set("tabIds", base::ListValue().Append(tab)).Set("documents", base::ListValue())
      .Set("sharingIntent", base::DictValue().Set("kind", "created")
          .Set("tabIds", base::ListValue().Append(tab))), "stale-document");
  EXPECT_TRUE(data->shared().empty());
}

IN_PROC_BROWSER_TEST_F(AssistantConversationViewBrowserTest,
                       CreatedSharingNoopDoesNotRenewGrantAndDiscardKeepsSpentIntent) {
  Select("chat-A", *State().FindString("stamp"));
  auto& contents = chrome::NewTab(browser(), NewTabTypes::kNewTabCommand);
  auto* data = AssistantTabData::FromWebContents(&contents);
  ASSERT_TRUE(data);
  const std::string tab = *CurrentSource().GetDict().FindString("sourceId");
  auto payload = base::DictValue().Set("sessionId", "chat-A")
      .Set("tabIds", base::ListValue().Append(tab)).Set("documents", base::ListValue());
  const auto original = Rpc("context/pins", payload.Clone());
  const int catalog_revision = *Rpc("context/catalog", {}).FindInt("revision");
  payload.Set("sharingIntent", base::DictValue().Set("kind", "created")
      .Set("tabIds", base::ListValue().Append(tab)));
  const auto consumed = Rpc("context/pins", payload.Clone());
  EXPECT_EQ(original, consumed);
  EXPECT_GT(*Rpc("context/catalog", {}).FindInt("revision"), catalog_revision);
  Rpc("context/pins", payload.Clone(), "stale-document");
  auto replacement = content::WebContents::Create(content::WebContents::CreateParams(browser()->GetProfile()));
  AssistantTabData::CopyForDiscard(&contents, replacement.get());
  const auto* copy = AssistantTabData::FromWebContents(replacement.get());
  ASSERT_TRUE(copy); EXPECT_FALSE(copy->CanShareCreated(context_, "chat-A", 0));
  EXPECT_TRUE(copy->shared().contains("chat-A"));
}

IN_PROC_BROWSER_TEST_F(AssistantConversationViewBrowserTest,
                       CreatedSharingManualNoopPublishesIntentRetirement) {
  Select("chat-A", *State().FindString("stamp"));
  auto manual = [](int version) { return base::DictValue().Set("sessionId", "chat-A")
      .Set("tabIds", base::ListValue()).Set("documents", base::ListValue())
      .Set("sharingIntent", base::DictValue().Set("kind", "manual").Set("version", version)); };
  const auto grant = Rpc("context/pins", manual(1));
  auto& contents = chrome::NewTab(browser(), NewTabTypes::kNewTabCommand);
  auto* data = AssistantTabData::FromWebContents(&contents); ASSERT_TRUE(data);
  EXPECT_TRUE(data->CanShareCreated(context_, "chat-A", 1));
  const int before = *Rpc("context/catalog", {}).FindInt("revision");
  const auto same = Rpc("context/pins", manual(2));
  EXPECT_EQ(grant.FindInt("revision"), same.FindInt("revision"));
  EXPECT_FALSE(data->CanShareCreated(context_, "chat-A", 2));
  EXPECT_GT(*Rpc("context/catalog", {}).FindInt("revision"), before);
  Rpc("context/catalog", base::DictValue().Set("revision", before).Set("cursor", 0), "stale-document");
  const int after = *Rpc("context/catalog", {}).FindInt("revision");
  const auto repeated = Rpc("context/pins", manual(2));
  EXPECT_EQ(false, repeated.FindBool("intentApplied"));
  EXPECT_EQ(after, *Rpc("context/catalog", {}).FindInt("revision"));
}

IN_PROC_BROWSER_TEST_F(AssistantConversationViewBrowserTest,
                       CreatedSharingCannotRewriteOldPinsOrConsumeAnotherContext) {
  Select("chat-A", *State().FindString("stamp"));
  const std::string prior = *CurrentSource().GetDict().FindString("sourceId");
  Rpc("context/pins", base::DictValue().Set("sessionId", "chat-A")
      .Set("tabIds", base::ListValue().Append(prior)).Set("documents", base::ListValue()));
  auto& contents = chrome::NewTab(browser(), NewTabTypes::kNewTabCommand);
  auto* data = AssistantTabData::FromWebContents(&contents); ASSERT_TRUE(data);
  const std::string tab = *CurrentSource().GetDict().FindString("sourceId");
  EXPECT_FALSE(data->CanShareCreated("other-context", "chat-A", 0));
  EXPECT_FALSE(data->CanShareCreated(context_, "chat-Y", 0));
  auto payload = base::DictValue().Set("sessionId", "chat-A")
      .Set("tabIds", base::ListValue().Append(tab)).Set("documents", base::ListValue())
      .Set("sharingIntent", base::DictValue().Set("kind", "created")
          .Set("tabIds", base::ListValue().Append(tab)));
  Rpc("context/pins", payload.Clone(), "scope-mismatch");
  EXPECT_TRUE(data->CanShareCreated(context_, "chat-A", 0));
  payload.Set("tabIds", base::ListValue().Append(prior).Append(tab));
  ASSERT_TRUE(Rpc("context/pins", payload.Clone()).FindInt("revision"));
  EXPECT_TRUE(data->shared().contains("chat-A"));
  auto unknown = content::WebContents::Create(content::WebContents::CreateParams(browser()->GetProfile()));
  AssistantTabData::GetOrCreateForWebContents(unknown.get())->MarkIndependent();
  EXPECT_FALSE(AssistantTabData::FromWebContents(unknown.get())->CanShareCreated(context_, "chat-A", 0));
}

// Window routing survives UI replacement without restoring a Surface capability.
IN_PROC_BROWSER_TEST_F(AssistantConversationViewBrowserTest,
                       WindowConversationSurvivesSurfaceReplacement) {
  const auto chosen = Select("chat-A", *State().FindString("stamp"));
  const auto catalog = Rpc("context/catalog", {});
  broker_->CloseSurface(kSurface);
  base::DictValue registration;
  ASSERT_TRUE(broker_->OpenSurface("window-replacement", browser()->GetWeakPtr(), registration));
  ASSERT_TRUE(broker_->ConfirmSurface("window-replacement"));
  ASSERT_EQ(context_, *registration.FindString("contextId"));
  const auto replacement = State("window-replacement");
  ASSERT_TRUE(replacement.FindString("sessionId"));
  EXPECT_EQ("chat-A", *replacement.FindString("sessionId"));
  EXPECT_NE(*chosen.FindString("stamp"), *replacement.FindString("stamp"));
  Select("chat-A", *chosen.FindString("stamp"), "stale-document", "window-replacement");
  State(kSurface, "scope-mismatch");
  EXPECT_EQ(catalog, Rpc("context/catalog", {}));
}

IN_PROC_BROWSER_TEST_F(AssistantConversationViewBrowserTest,
                       WindowConversationKeepsSurfaceEpochsIndependent) {
  const auto a = Select("chat-A", *State().FindString("stamp"));
  base::DictValue registration;
  ASSERT_TRUE(broker_->OpenSurface("window-peer", browser()->GetWeakPtr(), registration));
  ASSERT_TRUE(broker_->ConfirmSurface("window-peer"));
  const auto peer = State("window-peer");
  ASSERT_TRUE(peer.FindString("sessionId"));
  EXPECT_EQ("chat-A", *peer.FindString("sessionId"));
  EXPECT_NE(*a.FindString("stamp"), *peer.FindString("stamp"));
  broker_->SetSurfaceVisible(kSurface, false);
  State(kSurface, "scope-mismatch");
  EXPECT_EQ(peer, State("window-peer"));
  broker_->SetSurfaceVisible(kSurface, true);
  const auto shown = State();
  ASSERT_TRUE(shown.FindString("sessionId"));
  EXPECT_EQ("chat-A", *shown.FindString("sessionId"));
  EXPECT_NE(*a.FindString("stamp"), *shown.FindString("stamp"));
  EXPECT_EQ(peer, State("window-peer"));
  const auto b = Select("chat-B", *peer.FindString("stamp"), {}, "window-peer");
  EXPECT_EQ("chat-B", *State().FindString("sessionId"));
  EXPECT_NE(*shown.FindString("stamp"), *State().FindString("stamp"));
  EXPECT_NE(*peer.FindString("stamp"), *b.FindString("stamp"));
  Select("chat-B", *shown.FindString("stamp"), "stale-document");
}

IN_PROC_BROWSER_TEST_F(AssistantConversationViewBrowserTest,
                       ActiveWindowViewRejectsPeerChatSwitchUntilExactEnd) {
  const auto a = Select("chat-A", *State().FindString("stamp"));
  base::DictValue registration;
  ASSERT_TRUE(broker_->OpenSurface("busy-peer", browser()->GetWeakPtr(), registration));
  ASSERT_TRUE(broker_->ConfirmSurface("busy-peer"));
  // Explicit same-A selection is also a valid pre-fix positive qualification.
  const auto peer = Select("chat-A", *State("busy-peer").FindString("stamp"), {}, "busy-peer");
  const auto lease = ViewBind("window-busy-rid", *a.FindString("stamp"));
  ASSERT_TRUE(lease.FindString("token"));
  EXPECT_EQ(peer, Select("chat-A", *peer.FindString("stamp"), {}, "busy-peer"));
  Select("chat-B", *peer.FindString("stamp"), "busy", "busy-peer");
  EXPECT_EQ(a, State());
  EXPECT_EQ(peer, State("busy-peer"));
  EXPECT_EQ(lease, ViewBind("window-busy-rid", *a.FindString("stamp")));
  auto end = base::DictValue().Set("surfaceId", kSurface).Set("sessionId", "chat-A")
      .Set("requestId", "window-busy-rid").Set("token", *lease.FindString("token"));
  EXPECT_EQ(true, Rpc("context/navigation-end", std::move(end)).FindBool("ended"));
  const auto b = Select("chat-B", *peer.FindString("stamp"), {}, "busy-peer");
  ASSERT_TRUE(b.FindString("sessionId"));
  EXPECT_EQ("chat-B", *b.FindString("sessionId"));
  EXPECT_EQ("chat-B", *State().FindString("sessionId"));
  ViewBind("window-busy-rid", *State().FindString("stamp"), "chat-B", "canceled");
  ASSERT_TRUE(ViewBind("new-window-rid", *State().FindString("stamp"), "chat-B").FindString("token"));
}

// Read-only references keep the conversation owner separate from page bindings.
IN_PROC_BROWSER_TEST_F(AssistantConversationViewBrowserTest,
                       ReferencesReadOnlyFromExactSharedTargetAcrossWindows) {
  base::test::ScopedRunLoopTimeout timeout(FROM_HERE, base::Seconds(20));
  embedded_test_server()->RegisterRequestHandler(base::BindRepeating(
      [](const net::test_server::HttpRequest&) -> std::unique_ptr<net::test_server::HttpResponse> {
        auto response = std::make_unique<net::test_server::BasicHttpResponse>();
        response->set_content_type("text/html");
        response->set_content("<!doctype html><title>Reference</title><body>EXACT-REMOTE-REFERENCE</body>");
        return response;
      }));
  ASSERT_TRUE(embedded_test_server()->Start());
  auto* original = browser()->GetActiveTabInterface()->GetContents();
  const auto selected = Select("chat-A", *State().FindString("stamp"));
  const std::string stamp = *selected.FindString("stamp");
  const auto binding = ViewBind("reference-rid", stamp);
  ASSERT_TRUE(binding.FindString("token"));
  auto* other = CreateBrowser(browser()->GetProfile());
  ASSERT_TRUE(ui_test_utils::NavigateToURL(other, embedded_test_server()->GetURL("/reference")));
  auto* target = other->GetActiveTabInterface()->GetContents();
  AssistantTabData::GetOrCreateForWebContents(target)->SetBinding("page-C");
  base::DictValue registration;
  ASSERT_TRUE(broker_->OpenSurface("reference-surface", other->GetWeakPtr(), registration));
  ASSERT_TRUE(broker_->ConfirmSurface("reference-surface"));
  ASSERT_EQ(3, registration.FindInt("linkedViewReadVersion"));
  const std::string target_context = *registration.FindString("contextId");
  const auto catalog = Rpc("context/catalog", base::DictValue().Set("contextId", target_context));
  ASSERT_EQ(1u, catalog.FindList("tabs")->size());
  const auto& record = catalog.FindList("tabs")->front().GetDict();
  auto document = registration.FindDict("scope")->Clone();
  for (const char* key : {"tabId", "documentId", "url", "title"}) {
    ASSERT_TRUE(record.FindString(key)); document.Set(key, *record.FindString(key));
  }
  const auto pins = [&](bool enabled) {
    base::ListValue ids, documents;
    if (enabled) {ids.Append(*document.FindString("tabId")); documents.Append(document.Clone());}
    return Rpc("context/pins", base::DictValue().Set("contextId", target_context)
        .Set("sessionId", "chat-A").Set("tabIds", std::move(ids)).Set("documents", std::move(documents)));
  };
  const auto grant = pins(true); ASSERT_TRUE(grant.FindInt("revision"));
  auto proof_payload = base::DictValue().Set("originSurfaceId", kSurface)
      .Set("originViewStamp", stamp).Set("sessionId", "chat-A").Set("requestId", "reference-rid")
      .Set("sources", base::ListValue().Append(base::DictValue()
          .Set("contextId", target_context).Set("document", document.Clone())));
  FramedBrokerPeer peer(*broker_);
  auto framed_scope = proof_payload.Clone(); framed_scope.Set("contextId", context_);
  const auto scope_reply = peer.Call("context/reference-scope", std::move(framed_scope));
  ASSERT_TRUE(scope_reply.received); ASSERT_EQ(true, scope_reply.frame.FindBool("ok"));
  const auto proof = scope_reply.frame.FindDict("result")->Clone();
  ASSERT_EQ("conversation-reference", *proof.FindString("purpose"));
  ASSERT_EQ(stamp, *proof.FindString("originStamp"));
  const auto& target_proof = proof.FindList("grants")->front().GetDict();
  auto read = base::DictValue().Set("contextId", target_context).Set("originSurfaceId", kSurface)
      .Set("originViewStamp", stamp).Set("originStamp", stamp)
      .Set("targetStamp", *target_proof.FindString("targetStamp"))
      .Set("sessionId", "chat-A").Set("requestId", "reference-rid")
      .Set("revision", *grant.FindInt("revision")).Set("document", document.Clone())
      .Set("query", base::DictValue().Set("kind", "read").Set("offset", 0));
  const auto read_reply = peer.Call("context/reference-read", read.Clone());
  ASSERT_TRUE(read_reply.received); ASSERT_EQ(true, read_reply.frame.FindBool("ok"));
  const auto result = read_reply.frame.FindDict("result")->Clone();
  EXPECT_EQ(0, peer.failures);
  ASSERT_TRUE(result.FindString("text"));
  EXPECT_NE(std::string::npos, result.FindString("text")->find("EXACT-REMOTE-REFERENCE"));
  EXPECT_EQ(original, browser()->GetActiveTabInterface()->GetContents());
  EXPECT_EQ("page-B", AssistantTabData::FromWebContents(original)->binding());
  EXPECT_EQ("page-C", AssistantTabData::FromWebContents(target)->binding());
  // v2 uses the same purpose and live owner for a genuinely shared local
  // article; the ordinary current page remains bound to page-B and unread.
  auto* local = chrome::AddAndReturnTabAt(browser(), embedded_test_server()->GetURL("/local-reference"), -1, false);
  ASSERT_TRUE(local && content::WaitForLoadStop(local));
  AssistantTabData::GetOrCreateForWebContents(local)->SetBinding("page-local");
  const auto local_catalog = Rpc("context/catalog", base::DictValue().Set("contextId", context_));
  base::DictValue local_document;
  const std::string local_id = "tab-" + base::NumberToString(tabs::TabInterface::GetFromContents(local)->GetHandle().raw_value());
  for (const auto& item : *local_catalog.FindList("tabs")) {
    const auto& row = item.GetDict();
    if (row.FindString("tabId") && *row.FindString("tabId") == local_id) {
      local_document = scope_.Clone();
      for (const char* key : {"tabId", "documentId", "url", "title"}) {
        ASSERT_TRUE(row.FindString(key)); local_document.Set(key, *row.FindString(key));
      }
    }
  }
  ASSERT_FALSE(local_document.empty());
  auto local_scope = proof_payload.Clone();
  local_scope.Set("contextId", context_);
  local_scope.Set("sources", base::ListValue().Append(base::DictValue()
      .Set("contextId", context_).Set("document", local_document.Clone())));
  Rpc("context/reference-scope", local_scope.Clone(), "not-shared");
  const auto local_grant = Rpc("context/pins", base::DictValue().Set("contextId", context_).Set("sessionId", "chat-A")
      .Set("tabIds", base::ListValue().Append(local_id)).Set("documents", base::ListValue().Append(local_document.Clone())));
  ASSERT_TRUE(local_grant.FindInt("revision"));
  const auto local_proof_reply = peer.Call("context/reference-scope", local_scope.Clone());
  ASSERT_TRUE(local_proof_reply.received); ASSERT_EQ(true, local_proof_reply.frame.FindBool("ok"));
  const auto& local_proof = local_proof_reply.frame.FindDict("result")->FindList("grants")->front().GetDict();
  auto local_read = read.Clone();
  local_read.Set("contextId", context_);
  local_read.Set("document", local_document.Clone());
  local_read.Set("revision", *local_grant.FindInt("revision"));
  local_read.Set("targetStamp", *local_proof.FindString("targetStamp"));
  const auto local_read_reply = peer.Call("context/reference-read", local_read.Clone());
  ASSERT_TRUE(local_read_reply.received); ASSERT_EQ(true, local_read_reply.frame.FindBool("ok"));
  EXPECT_EQ(local_id, *local_read_reply.frame.FindDict("result")->FindString("tabId"));
  EXPECT_EQ(*local_document.FindString("documentId"), *local_read_reply.frame.FindDict("result")->FindString("documentId"));
  EXPECT_NE(std::string::npos, local_read_reply.frame.FindDict("result")->FindString("text")->find("EXACT-REMOTE-REFERENCE"));
  EXPECT_EQ(original, browser()->GetActiveTabInterface()->GetContents());
  EXPECT_EQ("page-B", AssistantTabData::FromWebContents(original)->binding());
  EXPECT_EQ("page-local", AssistantTabData::FromWebContents(local)->binding());
  EXPECT_FALSE(actor::ActorKeyedService::Get(browser()->GetProfile())->GetTaskFromTab(*tabs::TabInterface::GetFromContents(local)));
  Rpc("context/read-linked", local_read.Clone(), "scope-mismatch");
  Rpc("context/pins", base::DictValue().Set("contextId", context_).Set("sessionId", "chat-A")
      .Set("tabIds", base::ListValue()).Set("documents", base::ListValue()));
  Rpc("context/reference-read", local_read.Clone(), "not-shared");
  // A read-only reference proof cannot become an old source/CU request.
  Rpc("context/read-linked", read.Clone(), "scope-mismatch");
  Rpc("context/action-begin", base::DictValue().Set("sessionId", "chat-A")
      .Set("requestId", "reference-rid").Set("revision", 1).Set("permissionRevision", 1), "scope-mismatch");
  auto unbound = read.Clone(); unbound.Set("requestId", "metadata-only-probe");
  Rpc("context/reference-read", std::move(unbound), "scope-mismatch");
  ASSERT_TRUE(pins(false).FindInt("revision")); ASSERT_TRUE(pins(true).FindInt("revision"));
  Rpc("context/reference-read", read.Clone(), "not-shared");
  Select("chat-D", stamp, "busy");
  Rpc("context/navigation-end", base::DictValue().Set("surfaceId", kSurface)
      .Set("sessionId", "chat-A").Set("requestId", "reference-rid").Set("token", *binding.FindString("token")));
  Select("chat-D", stamp);
  Select("chat-A", *State().FindString("stamp"));
  Rpc("context/reference-scope", proof_payload.Clone(), "scope-mismatch");
  Rpc("context/reference-read", read.Clone(), "scope-mismatch");
}
