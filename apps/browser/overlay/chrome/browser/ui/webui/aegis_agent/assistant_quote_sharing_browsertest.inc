// Copyright 2026 GCSA
// Included inside the workspace test namespace: actual Broker and renderer
// selections. No fabricated quote body, Node client or model in these cases.
class AssistantQuoteSharingBrowserTest : public AssistantWorkspaceBrowserTest {
 protected:
  struct Quote { std::string id; base::DictValue document; };
  base::DictValue CurrentDocument() {
    const auto catalog = Rpc("context/catalog", {});
    for (const auto& item : *catalog.FindList("tabs")) {
      const auto& row = item.GetDict();
      if (*row.FindString("tabId") != *catalog.FindString("activeTabId")) continue;
      auto doc = registration_.FindDict("scope")->Clone();
      for (const char* key : {"tabId", "documentId", "url", "title"}) doc.Set(key, *row.FindString(key));
      return doc;
    }
    ADD_FAILURE() << "No current Native document"; return {};
  }
  Quote CaptureQuote(bool bind = true, base::OnceClosure before_reply = {}) {
    auto* data = AssistantTabData::GetOrCreateForWebContents(source_.get());
    if (bind) data->SetBinding(kSession);
    EXPECT_TRUE(content::ExecJs(source_.get(), R"JS((() => {
      const target = document.querySelector('h1');
      target.textContent = 'Native chosen words';
      const range = document.createRange(); range.selectNodeContents(target);
      const selected = window.getSelection(); selected.removeAllRanges(); selected.addRange(range);
    })();)JS"));
    bool shown = false;
    const bool captured = AssistantSelectionIntents::Capture(browser()->GetWeakPtr(),
        source_->GetPrimaryMainFrame()->GetWeakDocumentPtr(), u"Native chosen words",
        base::BindLambdaForTesting([&] { shown = true; }));
    EXPECT_TRUE(captured);
    if (!captured) return {};
    if (before_reply) std::move(before_reply).Run();
    EXPECT_TRUE(base::test::RunUntil([&] { return shown; }));
    auto* intents = AssistantSelectionIntents::FromWebContents(source_.get());
    if (!intents) { ADD_FAILURE() << "Native intent missing"; return {}; }
    const auto pending = intents->Pending(browser(), data->binding());
    if (pending.empty()) { ADD_FAILURE() << "Native capture has no pending delivery"; return {}; }
    return {pending.back().GetString(), CurrentDocument()};
  }
  base::DictValue Materials(const std::vector<std::string>& ids, const std::string& sid = kSession) {
    const auto catalog = Rpc("context/catalog", {});
    base::ListValue pins, docs;
    for (const auto& id : ids) {
      pins.Append(id);
      for (const auto& item : *catalog.FindList("tabs")) {
        const auto& row = item.GetDict(); if (*row.FindString("tabId") != id) continue;
        auto doc = registration_.FindDict("scope")->Clone();
        for (const char* key : {"tabId", "documentId", "url", "title"}) doc.Set(key, *row.FindString(key));
        docs.Append(std::move(doc));
      }
    }
    return base::DictValue().Set("sessionId", sid).Set("tabIds", std::move(pins)).Set("documents", std::move(docs));
  }
  base::DictValue Manual(int version, const std::vector<std::string>& ids = {},
                         const std::string& sid = kSession, const std::string& error = {}) {
    auto payload = Materials(ids, sid);
    payload.Set("sharingIntent", base::DictValue().Set("kind", "manual").Set("version", version));
    return Rpc("context/pins", std::move(payload), error);
  }
  base::DictValue QuotePayload(const Quote& quote) {
    auto payload = Materials({*quote.document.FindString("tabId")});
    payload.Set("sharingIntent", base::DictValue().Set("kind", "quote")
        .Set("intentId", quote.id).Set("document", quote.document.Clone()));
    return payload;
  }
  base::DictValue ShareQuote(const Quote& quote, const std::string& error = {}) {
    return Rpc("context/pins", QuotePayload(quote), error);
  }
  base::DictValue ReadQuote(const Quote& quote, const std::string& error = {}) {
    return Rpc("context/selection", base::DictValue().Set("sessionId", kSession)
        .Set("document", quote.document.Clone()).Set("intentId", quote.id), error);
  }
  std::string QuoteText(const Quote& quote) {
    const auto result = ReadQuote(quote);
    const auto* text = result.FindString("text"); EXPECT_TRUE(text);
    return text ? *text : std::string();
  }
};

IN_PROC_BROWSER_TEST_F(AssistantQuoteSharingBrowserTest, DenialBeforeFirstReadKeepsTextAndAck) {
  const auto quote = CaptureQuote(); ASSERT_FALSE(quote.id.empty());
  ASSERT_EQ(true, Manual(1).FindBool("intentApplied"));
  ShareQuote(quote, "quote-sharing-retired");
  EXPECT_EQ("Native chosen words", QuoteText(quote));
  const auto ack = base::DictValue().Set("sessionId", kSession)
      .Set("document", quote.document.Clone()).Set("intentId", quote.id);
  EXPECT_EQ(true, Rpc("context/ack-selection", ack.Clone()).FindBool("accepted"));
  EXPECT_EQ(true, Rpc("context/ack-selection", ack.Clone()).FindBool("accepted"));
  const auto fresh = CaptureQuote(); ASSERT_FALSE(fresh.id.empty());
  EXPECT_TRUE(ShareQuote(fresh).FindInt("revision"));
  ShareQuote(fresh, "quote-sharing-retired");
  EXPECT_EQ("Native chosen words", QuoteText(fresh));
}

IN_PROC_BROWSER_TEST_F(AssistantQuoteSharingBrowserTest, SameSetDenialAndCommittedRetryHaveDifferentMeanings) {
  ASSERT_EQ(true, Manual(1).FindBool("intentApplied"));
  const auto denied = CaptureQuote(); ASSERT_FALSE(denied.id.empty());
  ASSERT_EQ(true, Manual(2).FindBool("intentApplied")); // Real new no-op user cancellation.
  ShareQuote(denied, "quote-sharing-retired");
  const auto fresh = CaptureQuote(); ASSERT_FALSE(fresh.id.empty());
  const int before = *Rpc("context/catalog", {}).FindInt("revision");
  EXPECT_EQ(false, Manual(2).FindBool("intentApplied")); // Lost ACK retry, no new denial.
  EXPECT_EQ(before, *Rpc("context/catalog", {}).FindInt("revision"));
  EXPECT_TRUE(ShareQuote(fresh).FindInt("revision"));
  // A proof on an already-shared source still consumes the Native gesture.
  const auto already = CaptureQuote(); ASSERT_FALSE(already.id.empty());
  EXPECT_TRUE(ShareQuote(already).FindInt("revision"));
  ShareQuote(already, "quote-sharing-retired");
}

IN_PROC_BROWSER_TEST_F(AssistantQuoteSharingBrowserTest, PendingUnboundCaptureIsDeniedBeforeRendererCompletes) {
  AssistantTabData::FromWebContents(source_.get())->SetBinding("");
  const auto quote = CaptureQuote(false, base::BindLambdaForTesting([&] {
    EXPECT_EQ(true, Manual(1).FindBool("intentApplied"));
  }));
  ASSERT_FALSE(quote.id.empty());
  Rpc("context/bind", base::DictValue().Set("tabId", *quote.document.FindString("tabId")).Set("sessionId", kSession));
  EXPECT_EQ("Native chosen words", QuoteText(quote));
  ShareQuote(quote, "quote-sharing-retired");
}

IN_PROC_BROWSER_TEST_F(AssistantQuoteSharingBrowserTest, InvalidProofDoesNotSpendOrRewriteOtherMaterials) {
  const auto quote = CaptureQuote(); ASSERT_FALSE(quote.id.empty());
  auto wrong = QuotePayload(quote);
  wrong.FindDict("sharingIntent")->FindDict("document")->Set("url", server_.GetURL("/wrong").spec());
  Rpc("context/pins", std::move(wrong), "stale-document");
  auto foreign = QuotePayload(quote); foreign.Set("sessionId", "foreign-quote-chat");
  Rpc("context/pins", std::move(foreign), "stale-document");
  std::string reason;
  EXPECT_TRUE(AssistantSelectionIntents::FromWebContents(source_.get())->CheckSharing(quote.id, browser(), kSession, reason));
  chrome::AddTabAt(browser(), server_.GetURL("/other-material"), -1, false);
  ASSERT_TRUE(content::WaitForLoadStop(LastPage()));
  const auto catalog = Rpc("context/catalog", {});
  const std::string other = *catalog.FindList("tabs")->back().GetDict().FindString("tabId");
  ASSERT_EQ(true, Manual(1, {other}).FindBool("intentApplied"));
  // The cancellation denied the old capture. A new capture can add its source,
  // but its proof cannot erase the newer, unrelated material.
  const auto fresh = CaptureQuote(); ASSERT_FALSE(fresh.id.empty());
  ShareQuote(fresh, "scope-mismatch");
  auto complete = Materials({*fresh.document.FindString("tabId"), other});
  complete.Set("sharingIntent", QuotePayload(fresh).FindDict("sharingIntent")->Clone());
  EXPECT_TRUE(Rpc("context/pins", std::move(complete)).FindInt("revision"));
}

IN_PROC_BROWSER_TEST_F(AssistantQuoteSharingBrowserTest, ConsumptionPrecedesReentrantMetadataNotification) {
  const auto quote = CaptureQuote(); ASSERT_FALSE(quote.id.empty());
  bool notified = false;
  auto subscription = AssistantTabData::FromWebContents(source_.get())->Observe(base::BindLambdaForTesting([&] {
    if (notified) return;
    notified = true;
    ShareQuote(quote, "quote-sharing-retired");
    EXPECT_EQ("Native chosen words", QuoteText(quote));
  }));
  EXPECT_TRUE(ShareQuote(quote).FindInt("revision"));
  EXPECT_TRUE(notified);
}

IN_PROC_BROWSER_TEST_F(AssistantQuoteSharingBrowserTest, BrokerResetCannotRenewConsumedSharingGesture) {
  const auto quote = CaptureQuote(); ASSERT_FALSE(quote.id.empty());
  ASSERT_TRUE(ShareQuote(quote).FindInt("revision"));
  broker_->Reset();
  ASSERT_TRUE(broker_->OpenSurface("quote-reconnected", browser()->GetWeakPtr(), registration_));
  ASSERT_TRUE(broker_->ConfirmSurface("quote-reconnected"));
  context_ = *registration_.FindString("contextId");
  Quote current{quote.id, CurrentDocument()};
  EXPECT_EQ("Native chosen words", QuoteText(current));
  ShareQuote(current, "quote-sharing-retired");
}

IN_PROC_BROWSER_TEST_F(AssistantQuoteSharingBrowserTest, EvictedManualGrantHasNoInventedRevisionAndDoesNotReplay) {
  const auto doc = CurrentDocument();
  ASSERT_EQ(true, Manual(1, {*doc.FindString("tabId")}).FindBool("intentApplied"));
  // Existing 64-grant eviction policy remains unchanged. The cursor survives it.
  for (int i = 0; i < 64; ++i)
    ASSERT_TRUE(Rpc("context/pins", Materials({}, "zz-evict-" + std::to_string(i))).FindInt("revision"));
  const auto quote = CaptureQuote(); ASSERT_FALSE(quote.id.empty());
  const auto replay = Manual(1, {*doc.FindString("tabId")});
  EXPECT_EQ(false, replay.FindBool("intentApplied"));
  EXPECT_FALSE(replay.contains("revision"));
  EXPECT_FALSE(AssistantTabData::FromWebContents(source_.get())->shared().contains(kSession));
  EXPECT_TRUE(ShareQuote(quote).FindInt("revision"));
}

IN_PROC_BROWSER_TEST_F(AssistantQuoteSharingBrowserTest, ManualCursorLimitRejectsBeforeDenialAndPreservesExistingSid) {
  ASSERT_EQ(true, Manual(1).FindBool("intentApplied"));
  for (int i = 1; i < 1024; ++i)
    ASSERT_EQ(true, Manual(1, {}, "zz-watermark-" + std::to_string(i)).FindBool("intentApplied"));
  AssistantTabData::FromWebContents(source_.get())->SetBinding("");
  const auto quote = CaptureQuote(false); ASSERT_FALSE(quote.id.empty());
  const int before = *Rpc("context/catalog", {}).FindInt("revision");
  Manual(1, {}, "overflow-manual", "unavailable");
  EXPECT_EQ(before, *Rpc("context/catalog", {}).FindInt("revision"));
  std::string reason;
  EXPECT_TRUE(AssistantSelectionIntents::FromWebContents(source_.get())->CheckSharing(quote.id, browser(), "", reason));
  EXPECT_EQ(true, Manual(2).FindBool("intentApplied"));
  EXPECT_FALSE(AssistantSelectionIntents::FromWebContents(source_.get())->CheckSharing(quote.id, browser(), "", reason));
  EXPECT_EQ("quote-sharing-retired", reason);
}
