// Test-only full browser compositor snapshot, with no activation or page grant.
class TestWindowSnapshot : public std::enable_shared_from_this<TestWindowSnapshot> {
 public:
  TestWindowSnapshot();
  ~TestWindowSnapshot();
  base::WeakPtr<BrowserWindowInterface> window;
  base::FilePath output;
  std::string nonce, reason, stem, failure;
  int serial = 0;
  base::DictValue before;
  base::TimeTicks started = base::TimeTicks::Now();
  bool done = false, finished = false;
  std::optional<std::vector<uint8_t>> png;
  int width = 0, height = 0;

  static base::DictValue Facts(base::WeakPtr<BrowserWindowInterface> owner) {
    if (!owner || owner->IsDeleteScheduled() || !owner->GetWindow()) return {};
    const auto bounds = owner->GetWindow()->GetBounds();
    auto facts = base::DictValue().Set("windowBounds", base::DictValue()
        .Set("x", bounds.x()).Set("y", bounds.y()).Set("width", bounds.width()).Set("height", bounds.height()));
    auto* tab = owner->GetActiveTabInterface();
    if (tab && tab->GetContents()) {
      facts.Set("activeTabId", "tab-" + base::NumberToString(tab->GetHandle().raw_value()));
      facts.Set("visibleURL", tab->GetContents()->GetVisibleURL().GetWithoutRef().spec());
    }
    return facts;
  }
  void Start() {
    before = Facts(window);
    if (before.empty()) {failure = "window-unavailable"; done = true; return;}
    auto* native = window->GetWindow()->GetNativeWindow();
    if (!native || native->bounds().IsEmpty()) {failure = "window-unavailable"; done = true; return;}
    // Aura's source rectangle is layer-local DIP, not desktop coordinates.
    ui::GrabWindowSnapshotAura(native, gfx::Rect(native->bounds().size()),
        base::BindOnce([](std::shared_ptr<TestWindowSnapshot> self,
            gfx::NativeWindow native, gfx::Image image) {
          if (self->finished) return;
          self->done = true;
          if (!self->window || self->window->IsDeleteScheduled() ||
              !self->window->GetWindow() || self->window->GetWindow()->GetNativeWindow() != native) {
            self->failure = "window-changed"; return;
          }
          if (image.IsEmpty() || !image.ToSkBitmap()) {self->failure = "empty-snapshot"; return;}
          self->width = image.ToSkBitmap()->width(); self->height = image.ToSkBitmap()->height();
          self->png = gfx::PNGCodec::EncodeBGRASkBitmap(*image.ToSkBitmap(), false);
          if (!self->png) self->failure = "png-encode-failed";
        }, shared_from_this(), native));
  }
  bool Ready() const {return done || !failure.empty() || base::TimeTicks::Now() - started >= base::Seconds(8);}
  base::DictValue Finish() {
    finished = true;
    if (!done && failure.empty()) failure = "snapshot-timeout";
    auto after = Facts(window);
    auto result = base::DictValue().Set("kind", "aegis-test-window-snapshot")
        .Set("nonce", nonce).Set("reason", reason).Set("serial", serial)
        .Set("elapsedMs", static_cast<double>((base::TimeTicks::Now() - started).InMilliseconds()))
        .Set("before", before.Clone()).Set("after", after.Clone())
        .Set("qualification", "Browser compositor window only; independent OS popup widgets are outside this image.");
    if (failure.empty() && png) {
      const auto name = stem + ".png";
      base::ScopedAllowBlockingForTesting allow;
      if (!base::CreateDirectory(output) || base::PathExists(output.AppendASCII(name)) ||
          !base::WriteFile(output.AppendASCII(name), *png)) failure = "png-write-failed";
      else {
        result.Set("screenshot", name); result.Set("width", width); result.Set("height", height);
      }
    }
    const bool same_sample = base::WriteJson(before) == base::WriteJson(after);
    result.Set("status", failure.empty() ? (same_sample ? "captured" : "sample-changed") : failure);
    return result;
  }
};
TestWindowSnapshot::TestWindowSnapshot() = default;
TestWindowSnapshot::~TestWindowSnapshot() = default;
