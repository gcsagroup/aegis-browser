import AccessKit
import AegisPolicyKit
import BrowserKit
import Foundation
import os
import WebKit

/// App adapter for exact-host stores. Ordinary scope is shared by every window.
/// A private scope id is the browser's current private session.
@MainActor
final class AccessHostStoreCoordinator: ObservableObject, BrowserHostStoreCoordinating {
    let registry: AccessHostDataStoreRegistry
    let publisher: any AccessProxyEntryPublishing
    let clock: any AccessPreparationClock
    let releaseChannel: AccessReleaseChannel
    private let supportsWebsiteAcceleration: Bool
    var showsNetworkRegionBeta: Bool { supportsWebsiteAcceleration && releaseChannel == .beta }
    let prepareBudget: Duration = .seconds(15)
    @Published private(set) var revision: UInt64 = 0
    /// Explicit `suggestProbe` / `runProbe` calls. Recovery and page loads do not increment this.
    private(set) var probeInvocationCount: UInt64 = 0
    private let ruleGroups = AccessSiteRuleGroupRegistry()
    private var intents: [AccessHostStoreKey: AccessProxyIntentState] = [:]
    var offersLocationService: Bool { !(publisher is AccessFailClosedProxyEntryPublisher) }
    private let defaultLocationPrivacy: Bool
    private let locationPreferences: UserDefaults?
    private static let directSitesKey = "browser.locationPrivacy.directSites"
    private static let accelerationModeKey = "browser.websiteAcceleration.mode"
    private static let accelerationChoicesKey = "browser.websiteAcceleration.siteChoices.v1"
    private static let accelerationCategoriesKey = "browser.websiteAcceleration.categories"
    private static let overseasEnabledKey = "browser.websiteAcceleration.overseasEnabled.v1"
    private static let overseasListKey = "browser.websiteAcceleration.overseasHosts.v1"
    private let websiteRoutePolicy: AccessWebsiteRoutePolicy
    let geoSiteCache: AccessGeoSiteCache?
    private var geoSiteView: AccessGeoSiteCache.View?
    private let networkRegion: AccessNetworkRegionResolver?
    private var regionSettingsWindows: Set<UUID> = []
    private var explicitRegionWindows: [UUID: (tab: UUID, edit: UUID?, eligible: (() -> Bool)?)] = [:]
    private var regionEdits: [UUID: RegionEdit] = [:]
    @Published private var regionPreviews: [UUID: AccessNetworkRegionResolver.State] = [:]
    private var regionPreviewEpochs: [UUID: UUID] = [:]
    private var lastDetectedRegion: AccessGeoSiteCache.Region?
    private var overseasRegionCoverage: (policy: AccessOverseasCatalogue.Policy,
                                         pending: AccessOverseasCatalogue.Policy?,
                                         ceiling: AccessGeoSiteCache.OverseasView.Ceiling?, hasRules: Bool)?
    struct RegionChangeNotice: Identifiable {
        let id = UUID()
        let window: UUID
        let region: AccessGeoSiteCache.Region
    }
    @Published private(set) var regionChangeNotice: RegionChangeNotice?
    private var websitePolicySnapshot: WebsitePolicySnapshot?
    private var geoSiteRestoreTask: Task<Void, Never>?
    private let geoSiteTransport: AccessGeoSiteUpdateTransport?
    private var geoSiteForegroundWindows: [UUID: UUID] = [:]
    private struct GeoSiteRefresh {
        let id: UUID
        let context: AccessGeoSiteCache.Context
        let includesOverseas: Bool
        let scheduled: Bool
        let task: Task<Void, Never>
    }

    private struct RuleUpdateOrigin {
        weak var browser: BrowserSession?
        let window: UUID
        let epoch: UUID
        let tabRevision: UInt64
        let tabID: UUID
    }

    private struct RuleUpdateRequest {
        let origin: RuleUpdateOrigin
        let website: AccessGeoSiteCache.Selection?
        let overseas: AccessOverseasSelection
        var context: AccessGeoSiteCache.Context
        var flight: UUID?
    }

    private struct RuleReviewRequest {
        enum Download: Equatable { case queued, waiting(UUID), finished }

        let origin: RuleUpdateOrigin
        let owner: UUID
        let website: AccessGeoSiteCache.Selection?
        let overseas: AccessOverseasSelection
        let wakeup: AsyncStream<Void>.Continuation
        let cancelled: OSAllocatedUnfairLock<Bool>
        var download: Download
    }

    private var geoSiteRefresh: GeoSiteRefresh?
    private var completingRuleRefresh = false
    @Published private var ruleUpdateRequests: [UUID: RuleUpdateRequest] = [:]
    @Published private var overseasPreviewRequests: [UUID: RuleUpdateRequest] = [:]
    @Published private var ruleReviewRequests: [UUID: RuleReviewRequest] = [:]
    private var discardCancelledRuleDownload = false
    enum RuleUpdateState: Equatable {
        case idle, checking, downloading(Int, Int), verifying
        case interrupted(Int), failed, current, updated

        var isInterrupted: Bool {
            if case .interrupted = self { return true }
            return false
        }
    }

    @Published private(set) var ruleUpdateState: RuleUpdateState = .idle
    var isRefreshingGeoSite: Bool { geoSiteRefresh != nil }
    private var ruleDownloadCleanup: Task<Void, Never>?
    private var ruleDownloadGeneration = UUID()
    private var lastRuleDownload: AccessGeoSiteDownload?
    private var retainedRuleDownloadForReview = false
    private var geoSiteRetryAfterWriteFailure: (owner: UUID, failures: Int, date: Date)?
    private var geoSiteRemoteTask: Task<Void, Never>?
    private var geoSiteRemoteRetryAfter: Date?
    private let geoSiteRemoteSource: AccessGeoSiteRemoteSource?
    private static let geoSiteRetry: [TimeInterval] = [60, 300, 1_800, 21_600]
    @Published private(set) var websiteAccelerationMode: AccessWebsiteAccelerationMode = .manual
    @Published private(set) var overseasAccelerationEnabled = false
    @Published private var overseasRules: AccessOverseasRuleList?
    var overseasAccelerationHostCount: Int { overseasRules?.count ?? 0 }
    private var protectedSites: Set<AccessHostStoreKey> = []
    private var websiteRouteChoices: [AccessSiteHost: AccessWebsiteRouteChoice] = [:]
    private let categoryOwner = UUID()
    private var categorySelectionRevision: UInt64 = 0
    private var selectedWebsiteCategories: Set<AccessGeoSiteCategory> = []
    private var policyEpoch: UInt64 = 0
    // Website preparation and inherited landings can warm an endpoint.
    // Legacy default privacy and recovery need their own authorization.
    private var websiteOnlyEndpoints: Set<AccessHostStoreKey> = []
    // Bindings selected by a website route without an existing direct legacy binding.
    private struct WebsiteBinding {
        let key: AccessHostStoreKey
        let overseasGrant: AccessGeoSiteCache.OverseasView.Grant?
        let reusesLegacyStore: Bool
    }
    private var websiteBindings: [String: WebsiteBinding] = [:]
    private struct OverseasNavigationGrant {
        let destination: URL
        let sequence: UInt64
        let key: AccessHostStoreKey
        let store: ObjectIdentifier
        let grant: AccessGeoSiteCache.OverseasView.Grant
    }
    private var approvedOverseasGrants: [String: OverseasNavigationGrant] = [:]
    private var committedOverseasGrants: [String: OverseasNavigationGrant] = [:]
    private var landingBindings: [String: LandingRoute] = [:]
    private var defaultProtectedHosts: Set<AccessHostStoreKey> = []
    private var explicitDirect: Set<AccessHostStoreKey> = []
    private var executing: Set<AccessHostStoreKey> = []
    /// Tabs that have actually entered a proxy recovery send, bound to the host
    /// key they recovered. Scope-wide `executing` alone must not route a healthy
    /// sibling (or the same tab on a different host) onto another host store.
    // All tab keys below are live instance IDs, never persisted restore IDs.
    private var executingTabs: [String: AccessHostStoreKey] = [:]
    private var hostRevisions: [AccessHostStoreKey: UInt64] = [:]
    private var operations: [UUID: RecoveryOperation] = [:]
    private var timeoutTasks: [UUID: Task<Void, Never>] = [:]
    var retainedOperationCount: Int { operations.count }
    private var phases: [String: RecoveryPhase] = [:]
    private var probeLines: [String: [String]] = [:]
    private var probeBusyTabs: Set<String> = []
    private var probeTasks: [String: Task<Void, Never>] = [:]
    private var probeGenerations: [String: UInt64] = [:]
    /// Site host the probe was started for; results must not survive an in-place navigation.
    private var probeSiteHosts: [String: AccessSiteHost] = [:]
    private var probeRunner = AccessSiteProbeRunner()
    private var sweepTask: Task<Void, Never>?
    private var stateTask: Task<Void, Never>?

    init(
        publisher: (any AccessProxyEntryPublishing)? = nil,
        clock: (any AccessPreparationClock)? = nil,
        channel: AccessReleaseChannel = .release,
        alphaWebsiteAcceleration: Bool = false,
        privateBetaWebsiteAcceleration: Bool = false,
        probeRunner: AccessSiteProbeRunner = AccessSiteProbeRunner(),
        defaultLocationPrivacy: Bool = false,
        locationPreferences: UserDefaults? = nil,
        websiteRoutePolicy: AccessWebsiteRoutePolicy = AccessWebsiteRoutePolicy(),
        geoSiteCache: AccessGeoSiteCache? = nil,
        geoSiteTransport: AccessGeoSiteUpdateTransport? = nil,
        geoSiteRemoteSource: AccessGeoSiteRemoteSource? = nil,
        networkRegion: AccessNetworkRegionResolver? = nil,
        registry: AccessHostDataStoreRegistry = AccessHostDataStoreRegistry(),
        overseasRules: AccessOverseasRuleList? = nil
    ) {
        self.registry = registry
        self.publisher = publisher ?? AccessFailClosedProxyEntryPublisher()
        self.clock = clock ?? AccessContinuousPreparationClock()
        self.releaseChannel = channel == .unknown ? .release : channel
        self.supportsWebsiteAcceleration = channel == .dev || (channel == .alpha && alphaWebsiteAcceleration)
            || (channel == .beta && privateBetaWebsiteAcceleration)
        self.probeRunner = probeRunner
        self.defaultLocationPrivacy = defaultLocationPrivacy
        self.locationPreferences = locationPreferences
        self.websiteRoutePolicy = websiteRoutePolicy
        self.geoSiteCache = self.supportsWebsiteAcceleration ? geoSiteCache : nil
        self.geoSiteTransport = self.geoSiteCache == nil ? nil : geoSiteTransport
        self.geoSiteRemoteSource = self.geoSiteCache == nil ? nil : geoSiteRemoteSource
        self.networkRegion = self.geoSiteCache == nil ? nil : networkRegion
        geoSiteView = self.geoSiteCache?.view
        if self.supportsWebsiteAcceleration, self.geoSiteCache == nil {
            if let stored = locationPreferences?.data(forKey: Self.overseasListKey) {
                self.overseasRules = AccessOverseasRuleList(data: stored)
            } else {
                self.overseasRules = overseasRules
            }
            overseasAccelerationEnabled = locationPreferences?.bool(forKey: Self.overseasEnabledKey) ?? false
        }
        if self.supportsWebsiteAcceleration {
            if locationPreferences?.object(forKey: Self.accelerationCategoriesKey) == nil {
                selectedWebsiteCategories = [.debian]
                if self.geoSiteCache == nil {
                    locationPreferences?.set([AccessGeoSiteCategory.debian.rawValue], forKey: Self.accelerationCategoriesKey)
                }
            } else {
                let stored = locationPreferences?.stringArray(forKey: Self.accelerationCategoriesKey) ?? []
                selectedWebsiteCategories = Set(stored.compactMap(AccessGeoSiteCategory.init(rawValue:)))
            }
        }
        if let locationPreferences {
            if self.supportsWebsiteAcceleration {
                websiteAccelerationMode = locationPreferences.string(forKey: Self.accelerationModeKey)
                    .flatMap(AccessWebsiteAccelerationMode.init(rawValue:)) ?? .manual
            }
            for (name, value) in locationPreferences.dictionary(forKey: Self.accelerationChoicesKey) ?? [:] {
                guard let url = URL(string: "https://\(name)/"), let raw = value as? String else { continue }
                if raw == "privacy" || raw == "privacy+service" {
                    guard let host = Self.httpHost(url), host.rawValue == name,
                          AccessLocalSite.classify(name) == nil else { continue }
                    protectedSites.insert(.init(scopeID: "ordinary", host: host, isPrivate: false))
                    if raw == "privacy+service" { websiteRouteChoices[host] = .service }
                } else if let host = AccessWebsiteRoutePolicy.websiteHost(url), host.rawValue == name {
                    websiteRouteChoices[host] = AccessWebsiteRouteChoice(rawValue: raw)
                }
            }
        }
        for name in locationPreferences?.stringArray(forKey: Self.directSitesKey) ?? [] {
            guard let host = try? AccessSiteHost(name) else { continue }
            let key = AccessHostStoreKey(scopeID: "ordinary", host: host, isPrivate: false)
            explicitDirect.insert(key)
            intents[key] = .off
        }
        if let selection = geoSiteView?.selection {
            websiteAccelerationMode = selection.mode
            selectedWebsiteCategories = selection.categories
        }
        let publisher = self.publisher
        registry.onRetire = { [weak self] key in
            self?.defaultProtectedHosts.remove(key)
            self?.websiteOnlyEndpoints.remove(key)
            self?.publisher.release(for: key)
        }
        stateTask = Task { @MainActor [weak self] in
            for await endpoint in publisher.stateChanges {
                self?.applySharedState(endpoint)
            }
        }
        if let cache = self.geoSiteCache {
            self.networkRegion?.onChange = { [weak self] change in self?.networkRegionChanged(change) }
            cache.onChange = { [weak self] view in self?.applyGeoSiteView(view) }
            restoreGeoSiteCache(cache)
        }
    }

    deinit {
        stateTask?.cancel()
        sweepTask?.cancel()
        geoSiteRestoreTask?.cancel()
        geoSiteRefresh?.task.cancel()
        geoSiteRemoteTask?.cancel()
        timeoutTasks.values.forEach { $0.cancel() }
        probeTasks.values.forEach { $0.cancel() }
    }

    var lastRecoveryFailure: String?

    func startForegroundSweep() {
        sweepTask?.cancel()
        sweepTask = Task { @MainActor [weak self] in
            while !Task.isCancelled {
                try? await Task.sleep(for: .seconds(15))
                guard !Task.isCancelled else { return }
                self?.registry.sweep(now: Date())
                self?.checkpointGeoSiteClock()
            }
        }
    }

    func releaseIdleResources() { registry.releaseIdleStores() }

    var geoSiteStatus: AccessGeoSiteCache.Status? { geoSiteView?.status }

    func setGeoSiteForeground(window: UUID, eligible: Bool) {
        guard geoSiteCache != nil else { return }
        if (geoSiteForegroundWindows[window] != nil) != eligible,
           geoSiteTransport != nil || networkRegion?.currentCountryCode != nil || regionSettingsWindows.contains(window) {
            // Eligibility is not published. Refresh presentation without changing
            // routing/approval revisions or creating lookup demand.
            objectWillChange.send()
        }
        if eligible {
            guard geoSiteForegroundWindows[window] == nil else { return }
            geoSiteForegroundWindows[window] = UUID()
            checkpointGeoSiteClock()
        } else {
            geoSiteForegroundWindows[window] = nil
            explicitRegionWindows[window] = nil
            networkRegion?.validatePreview()
            if geoSiteForegroundWindows.isEmpty { geoSiteRemoteTask?.cancel() }
            if let geoSiteTransport { reconcileGeoSiteRefresh(using: geoSiteTransport) }
        }
        reconcileNetworkRegionDemand(startIfNeeded: eligible)
    }

    private func reconcileGeoSiteRefresh(using transport: AccessGeoSiteUpdateTransport) {
        guard let cache = geoSiteCache else { return }
        pruneRuleUpdateRequests()
        if let running = geoSiteRefresh {
            if !completingRuleRefresh, !hasRuleUpdateDemand(running) { running.task.cancel() }
            return
        }
        if cache.ruleDownload == nil || (retainedRuleDownloadForReview && ruleReviewRequests.isEmpty
            && overseasPreviewRequests.isEmpty && ruleUpdateRequests.isEmpty) {
            discardRuleDownload()
        }
        let wantsPreview = !overseasPreviewRequests.isEmpty
            || ruleReviewRequests.values.contains { $0.download == .queued }
        let automaticContext = cache.hasAutomaticRefreshDemand ? cache.updateContext() : nil
        let now = cache.effectiveTime
        let due = cache.refreshState.nextAttempt.map { $0 <= now } != false
        let waitingForWriteRetry = geoSiteRetryAfterWriteFailure.map {
            $0.owner == automaticContext?.owner && $0.date > now
        } == true
        let scheduled = due && !waitingForWriteRetry && automaticContext != nil
        let explicit = !ruleUpdateRequests.isEmpty || wantsPreview
        guard !geoSiteForegroundWindows.isEmpty, ruleDownloadCleanup == nil, explicit || scheduled,
              let context = explicit ? cache.ruleUpdateNowContext() : automaticContext else { return }
        let id = UUID()
        let includesOverseas = cache.wantsOverseasRules || wantsPreview
        for window in Array(ruleUpdateRequests.keys) {
            ruleUpdateRequests[window]?.context = context
            ruleUpdateRequests[window]?.flight = id
        }
        for window in Array(overseasPreviewRequests.keys) {
            overseasPreviewRequests[window]?.context = context
            overseasPreviewRequests[window]?.flight = id
        }
        for review in Array(ruleReviewRequests.keys) where ruleReviewRequests[review]?.download == .queued {
            ruleReviewRequests[review]?.download = .waiting(id)
        }
        let task = Task { @MainActor [weak self] in
            guard let self, let refresh = self.geoSiteRefresh, refresh.id == id else { return }
            await self.refreshGeoSite(cache, transport: transport, refresh: refresh)
        }
        geoSiteRefresh = .init(id: id, context: context, includesOverseas: includesOverseas,
                              scheduled: scheduled && includesOverseas == cache.wantsOverseasRules, task: task)
        discardCancelledRuleDownload = false
        retainedRuleDownloadForReview = false
        ruleDownloadGeneration = UUID()
        ruleUpdateState = .checking
    }

    private func hasRuleUpdateDemand(_ refresh: GeoSiteRefresh) -> Bool {
        guard !geoSiteForegroundWindows.isEmpty, let cache = geoSiteCache,
              cache.ruleUpdateNowContext() == refresh.context else { return false }
        let matchesSavedScope = refresh.includesOverseas == cache.wantsOverseasRules
        if matchesSavedScope, refresh.scheduled, cache.hasAutomaticRefreshDemand { return true }
        if matchesSavedScope, ruleUpdateRequests.values.contains(where: {
            $0.flight == refresh.id && validRuleUpdateRequest($0)
        }) { return true }
        guard !refresh.includesOverseas || !cache.view.overseas.remotelyPaused else { return false }
        if refresh.includesOverseas, overseasPreviewRequests.values.contains(where: {
            $0.flight == refresh.id && validRuleUpdateRequest($0)
        }) { return true }
        return ruleReviewRequests.values.contains {
            $0.download == .waiting(refresh.id) && validRuleReviewRequest($0)
        }
    }

    private func finishRuleRefresh(_ refresh: GeoSiteRefresh, completed: RuleUpdateState?, transport: AccessGeoSiteUpdateTransport) {
        completingRuleRefresh = true
        for (window, request) in ruleUpdateRequests where request.flight == refresh.id {
            if Task.isCancelled, refresh.includesOverseas, geoSiteCache?.wantsOverseasRules == false,
               validRuleUpdateRequest(request) {
                // An independently authorized domestic check must still run if
                // the only request authorizing overseas admission went away.
                ruleUpdateRequests[window]?.flight = nil
            } else {
                ruleUpdateRequests[window] = nil
            }
        }
        for window in Array(overseasPreviewRequests.keys) where overseasPreviewRequests[window]?.flight == refresh.id {
            overseasPreviewRequests[window] = nil
        }
        for id in Array(ruleReviewRequests.keys) where ruleReviewRequests[id]?.download == .waiting(refresh.id) {
            ruleReviewRequests[id]?.download = .finished
            ruleReviewRequests[id]?.wakeup.yield(())
        }
        // Terminal state is visible only once file cleanup is finished. A
        // synchronous observer's request is queued rather than joined here.
        if let completed { ruleUpdateState = completed }
        geoSiteRefresh = nil
        completingRuleRefresh = false
        reconcileGeoSiteRefresh(using: transport)
    }

    private func refreshGeoSite(_ cache: AccessGeoSiteCache, transport: AccessGeoSiteUpdateTransport,
                                refresh: GeoSiteRefresh) async {
        let context = refresh.context
        let includesOverseas = refresh.includesOverseas
        let explicit = ruleUpdateRequests.values.contains { $0.flight == refresh.id }
            || overseasPreviewRequests.values.contains { $0.flight == refresh.id }
            || ruleReviewRequests.values.contains { $0.download == .waiting(refresh.id) }
        var terminalState: RuleUpdateState?
        defer { finishRuleRefresh(refresh, completed: terminalState, transport: transport) }
        let now = cache.effectiveTime
        let prior = cache.refreshState
        let unpersistedFailures = geoSiteRetryAfterWriteFailure.flatMap {
            $0.owner == context.owner ? $0.failures : nil
        }
        let failureCount = max(prior.failureCount, unpersistedFailures ?? 0)
        let nextFailureCount = min(failureCount + 1, Self.geoSiteRetry.count)
        let download = cache.ruleDownload
        lastRuleDownload = download
        let admission = cache.downloadAdmission()

        let (events, progress) = AsyncStream<AccessGeoSiteUpdateTransport.Progress>.makeStream(bufferingPolicy: .bufferingNewest(1))
        let reporter = Task { @MainActor in
            for await event in events where self.canPublishGeoSiteRefresh(refresh) {
                switch event {
                case .checking: self.ruleUpdateState = .checking
                case .downloading(let bytes, let total): self.ruleUpdateState = .downloading(bytes, total)
                case .verifying: self.ruleUpdateState = .verifying
                }
            }
        }
        var invalidValidator = false
        do {
            guard canPublishGeoSiteRefresh(refresh) else { throw CancellationError() }
            if refresh.scheduled {
                var attempting = prior
                attempting.lastRequest = now
                attempting.checkedAt = nil
                attempting.failureCount = failureCount
                attempting.nextAttempt = now.addingTimeInterval(Self.geoSiteRetry[nextFailureCount - 1])
                try cache.setRefreshState(attempting, using: context)
            }
            let proof = await cache.verifiedRefreshReceipt(using: context, includeOverseas: includesOverseas, explicit: explicit)
            guard canPublishGeoSiteRefresh(refresh) else { throw CancellationError() }
            let overseasFlight = try cache.beginOverseasRefresh(using: context, required: includesOverseas)
            defer { cache.endOverseasRefresh(overseasFlight) }
            let result = try await transport.load(etag: proof?.etag, highWater: cache.highWater, now: now,
                                                  includeOverseas: includesOverseas, download: download,
                                                  verifiedReceipt: explicit ? proof?.receipt : nil,
                                                  allowsReceipt: admission, progress: { progress.yield($0) }) { admitted in
                // A complete late admission can seal a withdrawal. Only the live
                // flight below may publish an updated catalogue.
                try? await cache.apply(admitted, using: context) { false }
            }
            progress.finish()
            await reporter.value
            var refreshed = AccessGeoSiteCache.RefreshState(lastRequest: now, checkedAt: cache.effectiveTime)
            let completed: RuleUpdateState
            switch result {
            case .candidate(let candidate, let etag):
                refreshed.etag = etag
                let failedOverseas = includesOverseas && candidate.overseas == nil
                if failedOverseas {
                    refreshed.failureCount = nextFailureCount
                    refreshed.nextAttempt = cache.effectiveTime.addingTimeInterval(Self.geoSiteRetry[refreshed.failureCount - 1])
                    refreshed.checkedAt = nil
                }
                try await cache.apply(candidate, using: context, refreshed: refreshed) {
                    self.canPublishGeoSiteRefresh(refresh)
                }
                completed = failedOverseas ? .failed : .updated
            case .notModified(let responseETag):
                guard let proof, let etag = proof.etag, responseETag == nil || responseETag == etag else {
                    invalidValidator = true
                    throw AccessGeoSiteCache.Failure.stale
                }
                guard await cache.verifiedRefreshReceipt(using: context, includeOverseas: includesOverseas,
                                                         explicit: explicit) == proof,
                      canPublishGeoSiteRefresh(refresh) else { throw AccessGeoSiteCache.Failure.stale }
                refreshed.etag = etag
                try cache.setRefreshState(refreshed, using: context)
                completed = .current
            case .verifiedRelease(let receipt, let etag):
                guard let proof, proof.receipt == receipt,
                      await cache.verifiedRefreshReceipt(using: context, includeOverseas: includesOverseas,
                                                         explicit: explicit) == proof,
                      canPublishGeoSiteRefresh(refresh) else { throw AccessGeoSiteCache.Failure.stale }
                refreshed.etag = etag
                try cache.setRefreshState(refreshed, using: context)
                completed = .current
            }
            geoSiteRetryAfterWriteFailure = nil
            completingRuleRefresh = true
            terminalState = completed
            // A review or preview waiting on this domestic transfer can admit
            // the same complete checkpoint without fetching the DAT again.
            let overseasWaiting = !overseasPreviewRequests.isEmpty
                || ruleReviewRequests.values.contains { $0.download == .waiting(refresh.id) }
            if case .candidate = result, !includesOverseas, overseasWaiting, cache.overseasPreview == nil {
                retainedRuleDownloadForReview = true
            } else {
                await Task.detached(priority: .utility) { try? download?.discard() }.value
                lastRuleDownload = nil
            }
        } catch {
            progress.finish()
            await reporter.value
            if canPublishGeoSiteRefresh(refresh) {
                let next = cache.effectiveTime.addingTimeInterval(Self.geoSiteRetry[nextFailureCount - 1])
                let etag = explicit && !invalidValidator ? prior.etag : nil
                do {
                    try cache.setRefreshState(.init(failureCount: nextFailureCount, nextAttempt: next, lastRequest: now, etag: etag),
                                              using: context)
                    geoSiteRetryAfterWriteFailure = nil
                } catch {
                    // The previous ledger may still be due. Keep the automatic
                    // delay in memory until a retry can record it on disk.
                    geoSiteRetryAfterWriteFailure = (context.owner, nextFailureCount, next)
                }
            }
            let now = cache.effectiveTime
            let allowed = cache.downloadAdmission()
            let paused = await Task.detached(priority: .utility) {
                download?.checkpoint(now: now)
            }.value
            let reusable = cache.ruleDownload?.owner == download?.owner
                && cache.ruleUpdateNowContext() != nil && !discardCancelledRuleDownload
            if let paused, reusable, allowed(paused.receipt), cache.downloadAdmission()(paused.receipt) {
                terminalState = .interrupted(paused.count)
            } else {
                await Task.detached(priority: .utility) { try? download?.discard() }.value
                lastRuleDownload = nil
                terminalState = canPublishGeoSiteRefresh(refresh) ? .failed : .idle
            }
        }
    }

    func restoreRuleDownloadStatus() async {
        guard geoSiteRefresh == nil, ruleDownloadCleanup == nil, let cache = geoSiteCache,
              let download = cache.ruleDownload, cache.ruleUpdateNowContext() != nil else { return }
        switch ruleUpdateState {
        case .idle, .interrupted, .failed: break
        default: return
        }
        let generation = ruleDownloadGeneration
        let now = cache.effectiveTime
        let checkpoint = await Task.detached(priority: .utility) { download.checkpoint(now: now) }.value
        guard !Task.isCancelled, ruleDownloadGeneration == generation, geoSiteRefresh == nil,
              cache.ruleDownload?.owner == download.owner, cache.ruleUpdateNowContext() != nil else { return }
        if let checkpoint, cache.downloadAdmission()(checkpoint.receipt) {
            lastRuleDownload = download
            ruleUpdateState = .interrupted(checkpoint.count)
        } else if case .interrupted = ruleUpdateState {
            ruleUpdateState = .idle
        }
    }

    private func discardRuleDownload() {
        guard geoSiteRefresh == nil, ruleDownloadCleanup == nil, let download = lastRuleDownload else { return }
        lastRuleDownload = nil
        retainedRuleDownloadForReview = false
        ruleDownloadGeneration = UUID()
        ruleDownloadCleanup = Task { @MainActor [weak self] in
            await Task.detached(priority: .utility) { try? download.discard() }.value
            guard let self else { return }
            self.ruleDownloadCleanup = nil
            if let transport = self.geoSiteTransport { self.reconcileGeoSiteRefresh(using: transport) }
        }
    }

    private func canPublishGeoSiteRefresh(_ refresh: GeoSiteRefresh) -> Bool {
        !Task.isCancelled && geoSiteRefresh?.id == refresh.id
            && !geoSiteForegroundWindows.isEmpty && hasRuleUpdateDemand(refresh)
    }

    func checkpointGeoSiteClock() {
        if let cache = geoSiteCache, cache.status == .unavailable, cache.selection == nil {
            restoreGeoSiteCache(cache)
        } else {
            try? geoSiteCache?.checkpointClock()
        }
        if let geoSiteTransport { reconcileGeoSiteRefresh(using: geoSiteTransport) }
        reconcileGeoSiteRemotePolicy()
    }

    private func restoreGeoSiteCache(_ cache: AccessGeoSiteCache) {
        let hasLegacySettings = locationPreferences?.object(forKey: Self.accelerationModeKey) != nil
            || locationPreferences?.object(forKey: Self.accelerationCategoriesKey) != nil
        let hasPriorAccessSettings = hasLegacySettings || [Self.overseasEnabledKey, Self.overseasListKey,
                                                          Self.accelerationChoicesKey, Self.directSitesKey]
            .contains { locationPreferences?.object(forKey: $0) != nil }
        let migration = hasPriorAccessSettings
            ? AccessGeoSiteCache.Selection(mode: websiteAccelerationMode, categories: selectedWebsiteCategories)
            : .init(categories: [], automaticScope: .all, mainlandEnabled: false, regionSource: .automatic)
        geoSiteRestoreTask = Task { await cache.restore(migrating: migration, usesLegacyBundledConsent: hasLegacySettings) }
    }

    private func reconcileGeoSiteRemotePolicy() {
        guard let source = geoSiteRemoteSource, let cache = geoSiteCache, geoSiteRemoteTask == nil,
              !geoSiteForegroundWindows.isEmpty, cache.allowsRemotePolicyRefresh else { return }
        let now = cache.effectiveTime
        guard geoSiteRemoteRetryAfter.map({ $0 <= now }) != false,
              cache.remoteCheckedAt.map({ now.timeIntervalSince($0) >= AccessGeoSiteRemotePolicy.checkInterval }) != false
        else { return }
        geoSiteRemoteTask = Task { @MainActor [weak self, weak cache] in
            guard let self, let cache else { return }
            defer { self.geoSiteRemoteTask = nil }
            do {
                let policy = try await source.load(now: now)
                try Task.checkCancellation()
                guard !self.geoSiteForegroundWindows.isEmpty, cache.allowsRemotePolicyRefresh else { return }
                try cache.acceptRemotePolicy(policy)
                self.geoSiteRemoteRetryAfter = nil
            } catch {
                if !Task.isCancelled { self.geoSiteRemoteRetryAfter = cache.effectiveTime.addingTimeInterval(300) }
            }
        }
    }

    private func applyGeoSiteView(_ view: AccessGeoSiteCache.View) {
        let selection = view.selection
        let revokedRules = (geoSiteView?.selection?.mode == .smart && selection?.mode == .manual)
            || (geoSiteView?.overseas.selection.enabled == true && !view.overseas.selection.enabled)
            || (geoSiteView?.overseas.remotelyPaused != true && view.overseas.remotelyPaused)
        let modeChanged = selection?.mode != geoSiteView?.selection?.mode
            || selection?.region != geoSiteView?.selection?.region
            || selection?.regionSource != geoSiteView?.selection?.regionSource
            || selection?.automaticScope != geoSiteView?.selection?.automaticScope
            || selection?.mainlandEnabled != geoSiteView?.selection?.mainlandEnabled
        changeWebsitePolicy(modeChanged ? .mode : .catalogue) {
            geoSiteView = view
            if selection?.usesAutomaticRegion != true {
                explicitRegionWindows.removeAll()
                networkRegion?.reset()
                geoSiteCache?.automaticRegion = nil
                lastDetectedRegion = nil
            }
            if let selection {
                websiteAccelerationMode = selection.mode
                selectedWebsiteCategories = selection.categories
            }
            categorySelectionRevision &+= 1
        }
        if revokedRules, geoSiteRefresh == nil, geoSiteCache?.hasAutomaticRefreshDemand == false {
            discardRuleDownload()
            ruleUpdateState = .idle
        }
        if selection?.usesAutomaticRegion != true || !hasRegionDependentScopes(view) {
            clearPausedRegionLookups()
        }
        if let geoSiteTransport { reconcileGeoSiteRefresh(using: geoSiteTransport) }
        networkRegion?.validatePreview()
        reconcileNetworkRegionDemand()
    }

    private func accelerationAllowed(for key: AccessHostStoreKey) -> Bool {
        accelerationAllowed(scopeID: key.scopeID, isPrivate: key.isPrivate)
    }

    private func accelerationAllowed(scopeID: String, isPrivate: Bool) -> Bool {
        supportsWebsiteAcceleration && scopeID == "ordinary" && !isPrivate
    }

    func offersWebsiteAcceleration(for tab: BrowserTab) -> Bool {
        !tab.isDisposed && tab.hostCoordinator === self && tab.profile == .standard
            && accelerationAllowed(scopeID: tab.browsingScopeID, isPrivate: tab.profile.isPrivate)
    }

    var websiteSelection: AccessGeoSiteCache.Selection? { geoSiteView?.selection }

    var networkRegionState: AccessNetworkRegionResolver.State { networkRegion?.currentState ?? .idle }

    // Reading presentation never adds lookup demand. Reuse the full privacy gate,
    // including private/ineligible tabs, rather than the foreground-only UI warning.
    func networkCountryCode(for tab: BrowserTab) -> String? {
        guard websiteSelection?.usesAutomaticRegion == true,
              canExplicitlyLookupRegion(for: tab),
              geoSiteForegroundWindows.keys.contains(where: {
                  BrowserSession.foregroundStandardTab(in: $0) === tab
              }) else { return nil }
        return networkRegion?.currentCountryCode
    }

    private func networkRegionChanged(_ event: AccessNetworkRegionResolver.Change) {
        if event == .resolved || event == .lookupFailed {
            clearPausedRegionLookups()
            explicitRegionWindows.removeAll()
        }
        if event == .resolved || event == .invalidated,
           websiteSelection?.usesAutomaticRegion == true, let cache = geoSiteCache {
            let region = networkRegion?.appliedRegion
            let changedRegion = cache.automaticRegion != region
            let reconcileRegionalRoutes = websiteSelection?.mode == .smart && websiteSelection?.automaticScope != nil
            if reconcileRegionalRoutes {
                let scope: WebsitePolicyChange = changedRegion ? .mode : .catalogue
                changeWebsitePolicy(scope, regionUpdate: region == nil ? .invalidated : .resolved) {
                    cache.automaticRegion = region
                }
            } else {
                // An explicit retry in manual website mode owns its own authorization.
                cache.automaticRegion = region
                revision &+= 1
            }
            if event == .resolved, let region {
                if let previous = lastDetectedRegion, previous != region,
                   websiteSelection?.mode == .smart, websiteSelection?.automaticScope != nil,
                   regionalRulesApply(in: region),
                   let window = geoSiteForegroundWindows.keys.first(where: { window in
                       guard let tab = BrowserSession.foregroundStandardTab(in: window) else { return false }
                       return canExplicitlyLookupRegion(for: tab)
                   }) {
                    regionChangeNotice = .init(window: window, region: region)
                }
                lastDetectedRegion = region
            }
        } else {
            revision &+= 1
        }
    }

    private func regionalRulesApply(in region: AccessGeoSiteCache.Region) -> Bool {
        guard let view = geoSiteCache?.runtimeView() else { return false }
        return regionalRulesApply(in: region, view: view)
    }

    private func regionalRulesApply(in region: AccessGeoSiteCache.Region, view: AccessGeoSiteCache.View) -> Bool {
        guard view.status == .ready, let selection = view.selection,
              selection.mode == .smart, selection.automaticScope != nil else { return false }
        if region == .mainland {
            let overseas = view.overseas
            guard overseas.ready, overseas.selection.hasEnabledScope, overseas.activeTag != nil,
                  let policy = overseas.policy else { return false }
            if overseas.selection.mode == .categories {
                return overseas.selection.categories.contains { category in
                    overseas.projectedHosts[category]?.contains { host in
                        guard let url = URL(string: "https://\(host)") else { return false }
                        return overseas.route(for: url).grant != nil
                    } == true
                }
            }
            return hasOverseasRegionCoverage(policy, pending: overseas.pendingPolicy, ceiling: overseas.ceiling)
        }
        return selection.selectedMainlandCategories.contains { category in
            guard case .available(let group, _)? = view.groups[category] else { return false }
            return !group.rules.isEmpty
        }
    }

    private func hasOverseasRegionCoverage(_ policy: AccessOverseasCatalogue.Policy,
                                           pending: AccessOverseasCatalogue.Policy?,
                                           ceiling: AccessGeoSiteCache.OverseasView.Ceiling?) -> Bool {
        // The live view checks expiry and holds before consulting this cache.
        // The policy snapshots share immutable rule arrays across navigations.
        if let cached = overseasRegionCoverage, cached.policy == policy, cached.pending == pending,
           cached.ceiling == ceiling { return cached.hasRules }

        let hasRules: Bool = {
            var eligible = policy
            if let ceiling {
                guard let limit = try? ceiling.catalogue.policy(for: ceiling.scope),
                      let intersection = eligible.intersection(with: limit) else { return false }
                eligible = intersection
            }
            if let pending {
                guard let intersection = eligible.intersection(with: pending) else { return false }
                eligible = intersection
            }
            return !eligible.effectiveRules.isEmpty
        }()
        overseasRegionCoverage = (policy, pending, ceiling, hasRules)
        return hasRules
    }

    private func reconcileNetworkRegionDemand(startIfNeeded: Bool = true) {
        for (window, demand) in explicitRegionWindows where demand.eligible?() == false {
            explicitRegionWindows[window] = nil
        }
        networkRegion?.setDemand(startIfNeeded: startIfNeeded) { [weak self] in self?.needsNetworkRegionLookup() == true }
    }

    private func clearPausedRegionLookups() {
        for tab in BrowserSession.openTabs() where tab.hostCoordinator === self { tab.clearPausedRegionLookup() }
    }

    private func hasRegionDependentScopes(_ view: AccessGeoSiteCache.View) -> Bool {
        regionalRulesApply(in: .outsideMainland, view: view) || regionalRulesApply(in: .mainland, view: view)
    }

    private func needsNetworkRegionLookup(from origin: BrowserTab? = nil) -> Bool {
        let status = geoSiteCache?.runtimeStatus
        guard let selection = websiteSelection, selection.usesAutomaticRegion, status == .ready || status == .clockRollback
        else { return false }
        if origin == nil, explicitRegionWindows.contains(where: { window, demand in
            guard geoSiteForegroundWindows[window] != nil,
                  let tab = BrowserSession.foregroundStandardTab(in: window), tab.instanceID == demand.tab else { return false }
            return canExplicitlyLookupRegion(for: tab) && demand.eligible?() != false
        }) { return true }
        guard status == .ready, geoSiteForegroundWindows.keys.contains(where: { window in
            guard let tab = BrowserSession.foregroundStandardTab(in: window), origin == nil || origin === tab else { return false }
            return canLookupRegion(for: tab)
        }), let view = geoSiteCache?.runtimeView() else { return false }
        return hasRegionDependentScopes(view)
    }

    private func canLookupRegion(for tab: BrowserTab) -> Bool {
        guard offersWebsiteAcceleration(for: tab), !tab.hasCommittedLocationProtection else { return false }
        let destinations = [tab.mainFrameRouteTargetURL, tab.activeMainFrameNavigationURL,
                            tab.liveCommittedDocumentURL, tab.pausedRegionLookupURL]
        guard destinations.contains(where: { $0.flatMap(AccessWebsiteRoutePolicy.websiteHost) != nil }) else { return false }
        return !(destinations + [tab.addressBarURL]).compactMap { $0.flatMap(Self.httpHost) }
            .contains { requiresLocationPrivacy(tab: tab, host: $0.rawValue) }
    }

    private func canExplicitlyLookupRegion(for tab: BrowserTab) -> Bool {
        guard offersWebsiteAcceleration(for: tab), !tab.hasCommittedLocationProtection else { return false }
        let urls = [tab.mainFrameRouteTargetURL, tab.activeMainFrameNavigationURL,
                    tab.liveCommittedDocumentURL, tab.pausedRegionLookupURL, tab.addressBarURL]
        return !urls.compactMap { $0.flatMap(Self.httpHost) }
            .contains { requiresLocationPrivacy(tab: tab, host: $0.rawValue) }
    }

    func isRegionDetectionBlockedByLocationProtection(for tab: BrowserTab) -> Bool {
        guard offersWebsiteAcceleration(for: tab), geoSiteForegroundWindows.keys.contains(where: {
            BrowserSession.foregroundStandardTab(in: $0) === tab
        }) else { return false }
        return !canExplicitlyLookupRegion(for: tab)
    }

    func setRegionSettingsVisible(_ visible: Bool, window: UUID) {
        if visible { regionSettingsWindows.insert(window) }
        else {
            regionSettingsWindows.remove(window)
            if explicitRegionWindows[window]?.edit != nil { explicitRegionWindows[window] = nil }
        }
        reconcileNetworkRegionDemand(startIfNeeded: false)
    }

    func foregroundNavigationChanged(tab: BrowserTab?) {
        if (!ruleUpdateRequests.isEmpty || !overseasPreviewRequests.isEmpty || !ruleReviewRequests.isEmpty),
           let geoSiteTransport {
            reconcileGeoSiteRefresh(using: geoSiteTransport)
        }
        guard networkRegion != nil else { return }
        for (window, demand) in explicitRegionWindows {
            guard let active = BrowserSession.foregroundStandardTab(in: window),
                  active.instanceID == demand.tab, canExplicitlyLookupRegion(for: active),
                  demand.eligible?() != false else {
                explicitRegionWindows[window] = nil
                continue
            }
        }
        networkRegion?.validatePreview()
        reconcileNetworkRegionDemand(startIfNeeded: tab.map { needsNetworkRegionLookup(from: $0) } == true)
    }

    func retryNetworkRegion() {
        guard let window = regionSettingsWindows.first(where: { window in
            guard geoSiteForegroundWindows[window] != nil,
                  let tab = BrowserSession.foregroundStandardTab(in: window) else { return false }
            return canExplicitlyLookupRegion(for: tab)
        }), let tab = BrowserSession.foregroundStandardTab(in: window) else { return }
        explicitRegionWindows[window] = (tab.instanceID, nil, nil)
        reconcileNetworkRegionDemand()
        networkRegion?.retry()
    }

    func retryNetworkRegion(for edit: RegionEdit, browser: BrowserSession) {
        guard validRegionEdit(edit, browser: browser), let tab = browser.activeTab,
              canExplicitlyLookupRegion(for: tab) else { return }
        explicitRegionWindows[edit.window] = (tab.instanceID, edit.id, { [weak self, weak browser] in
            guard let self, let browser else { return false }
            return self.validRegionEdit(edit, browser: browser)
        })
        reconcileNetworkRegionDemand()
        networkRegion?.retry()
    }

    struct RegionEdit: Identifiable {
        let id: UUID
        let selection: AccessGeoSiteCache.Selection
        fileprivate let owner: UUID
        fileprivate let window: UUID
        fileprivate var epoch: UUID
        fileprivate let tabID: UUID
        fileprivate let tabRevision: UInt64
    }

    func beginRegionEdit(for browser: BrowserSession) throws -> RegionEdit {
        guard let tab = browser.activeTab, offersWebsiteAcceleration(for: tab),
              let cache = geoSiteCache, let selection = cache.selection, let owner = cache.selectionOwner,
              let epoch = geoSiteForegroundWindows[browser.standardProfileID] else {
            throw AccessGeoSiteCache.Failure.ineligible
        }
        let edit = RegionEdit(id: UUID(), selection: selection, owner: owner, window: browser.standardProfileID,
                              epoch: epoch, tabID: tab.instanceID, tabRevision: browser.tabSelectionRevision)
        regionEdits[edit.id] = edit
        return edit
    }

    private func validRegionEdit(_ edit: RegionEdit, browser: BrowserSession) -> Bool {
        geoSiteForegroundWindows[edit.window] == edit.epoch && regionEditContextMatches(edit, browser: browser)
    }

    private func regionEditContextMatches(_ edit: RegionEdit, browser: BrowserSession) -> Bool {
        regionEdits[edit.id]?.epoch == edit.epoch && browser.standardProfileID == edit.window
            && browser.tabSelectionRevision == edit.tabRevision && browser.activeTab.map { tab in
                tab.instanceID == edit.tabID && offersWebsiteAcceleration(for: tab)
            } == true && geoSiteCache?.selectionOwner == edit.owner && geoSiteCache?.selection == edit.selection
    }

    func revalidateRegionEdit(_ edit: RegionEdit, for browser: BrowserSession) throws -> RegionEdit {
        guard regionEditContextMatches(edit, browser: browser) else { throw AccessGeoSiteCache.Failure.stale }
        guard let epoch = geoSiteForegroundWindows[edit.window] else { throw AccessGeoSiteCache.Failure.ineligible }
        guard edit.epoch != epoch else { return edit }
        var renewed = edit
        renewed.epoch = epoch
        regionEdits[edit.id] = renewed
        return renewed
    }

    func regionPreviewState(for edit: RegionEdit) -> AccessNetworkRegionResolver.State {
        regionPreviews[edit.id] ?? .idle
    }

    func isRegionEditWindowForeground(_ window: UUID) -> Bool {
        geoSiteForegroundWindows[window] != nil
    }

    func previewRegion(for edit: RegionEdit, browser: BrowserSession) {
        guard validRegionEdit(edit, browser: browser), let tab = browser.activeTab,
              geoSiteCache?.runtimeStatus == .ready || geoSiteCache?.runtimeStatus == .clockRollback,
              canExplicitlyLookupRegion(for: tab), let networkRegion else { return }
        networkRegion.preview(id: edit.id, eligible: { [weak self, weak browser] in
            guard let self, let browser, self.validRegionEdit(edit, browser: browser),
                  self.geoSiteCache?.runtimeStatus == .ready || self.geoSiteCache?.runtimeStatus == .clockRollback,
                  let tab = browser.activeTab else { return false }
            return self.canExplicitlyLookupRegion(for: tab)
        }, changed: { [weak self] state in
            guard let self else { return }
            self.regionPreviews[edit.id] = state
            let epoch = UUID()
            self.regionPreviewEpochs[edit.id] = epoch
            if case .resolved = state {
                Task { @MainActor [weak self] in
                    do { try await Task.sleep(for: .seconds(180)) } catch { return }
                    guard let self, self.regionPreviewEpochs[edit.id] == epoch else { return }
                    self.cancelRegionPreview(edit)
                }
            }
        })
    }

    func cancelRegionPreview(_ edit: RegionEdit) {
        networkRegion?.cancelPreview(id: edit.id)
        regionPreviews[edit.id] = nil
        regionPreviewEpochs[edit.id] = nil
    }

    func cancelRegionEdit(_ edit: RegionEdit, for browser: BrowserSession) {
        guard edit.window == browser.standardProfileID else { return }
        cancelRegionPreview(edit)
        if explicitRegionWindows[edit.window]?.edit == edit.id {
            explicitRegionWindows[edit.window] = nil
            reconcileNetworkRegionDemand(startIfNeeded: false)
        }
        regionEdits[edit.id] = nil
    }

    @discardableResult
    func commitRegionEdit(_ edit: RegionEdit, source: AccessGeoSiteCache.RegionSource,
                          region: AccessGeoSiteCache.Region?, for browser: BrowserSession) throws -> AccessGeoSiteCache.Selection {
        guard validRegionEdit(edit, browser: browser), let cache = geoSiteCache else {
            throw AccessGeoSiteCache.Failure.stale
        }
        guard source == .automatic || region != nil else { throw AccessGeoSiteCache.Failure.ineligible }
        var selection = edit.selection
        selection.regionSource = source
        if source == .manual { selection.region = region }
        try cache.setSelection(selection)
        cancelRegionEdit(edit, for: browser)
        if source == .automatic {
            requestCommittedRegionDetection(for: browser)
        }
        return selection
    }

    private func requestCommittedRegionDetection(for browser: BrowserSession) {
        guard geoSiteForegroundWindows[browser.standardProfileID] != nil,
              let tab = browser.activeTab, canExplicitlyLookupRegion(for: tab) else { return }
        explicitRegionWindows[browser.standardProfileID] = (tab.instanceID, nil, nil)
        reconcileNetworkRegionDemand()
    }

    var automaticSelected: Bool {
        websiteAccelerationMode == .smart
            || (websiteSelection?.automaticScope == nil
                && (geoSiteCache == nil ? overseasAccelerationEnabled : overseasSettings.selection.enabled))
    }

    func isRecoveringPage(for tab: BrowserTab) -> Bool {
        switch phases[tab.instanceID.uuidString] {
        case .preparing, .sent: return true
        case .failed, nil: return false
        }
    }

    func showsManualConnectionPrompt(for tab: BrowserTab) -> Bool {
        guard offersWebsiteAcceleration(for: tab) else { return true }
        guard geoSiteCache == nil || websiteSelection != nil else { return false }
        return !automaticSelected
    }

    func chooseRegion(_ region: AccessGeoSiteCache.Region, for tab: BrowserTab) throws {
        guard offersWebsiteAcceleration(for: tab), let cache = geoSiteCache,
              var selection = cache.selection, !selection.usesAutomaticRegion else {
            throw AccessGeoSiteCache.Failure.ineligible
        }
        selection.region = region
        selection.regionSource = .manual
        try cache.setSelection(selection)
    }

    func selectRegionSource(_ source: AccessGeoSiteCache.RegionSource, for tab: BrowserTab) throws {
        guard offersWebsiteAcceleration(for: tab), let cache = geoSiteCache,
              var selection = cache.selection else { throw AccessGeoSiteCache.Failure.ineligible }
        selection.regionSource = source
        try cache.setSelection(selection)
    }

    func selectManual(for tab: BrowserTab) throws {
        guard offersWebsiteAcceleration(for: tab), let cache = geoSiteCache,
              var selection = cache.selection else { throw AccessGeoSiteCache.Failure.ineligible }
        if selection.automaticScope == nil {
            selection.categories = selection.regionalCategoryDraft
            selection.automaticScope = overseasSettings.hasSavedSelection
                ? overseasSettings.selection.mode : (selection.mode == .manual ? .all : .categories)
        }
        selection.mode = .manual
        try cache.setSelection(selection)
    }

    struct RegionalConfirmation: Identifiable {
        let id = UUID()
        let website: AccessGeoSiteCache.Selection
        let overseas: AccessOverseasSelection
        let offer: AccessGeoSiteCache.OverseasConfirmation?
        let domesticVersions: [AccessGeoSiteCategory: String]
        let overseasVersion: String?
        fileprivate let revision: UInt64
        fileprivate let window: UUID
        fileprivate let tabRevision: UInt64
        fileprivate let tabID: UUID
    }

    enum RegionalConfirmationFailure: Error { case rulesUnavailable }

    func regionalConfirmation(_ website: AccessGeoSiteCache.Selection, overseas: AccessOverseasSelection,
                              for browser: BrowserSession, reviewOverseasExpansion: Bool = false) async throws -> RegionalConfirmation {
        guard let origin = ruleUpdateOrigin(for: browser), let cache = geoSiteCache, website.isValid,
              website.mode == .smart, website.automaticScope == overseas.mode else { throw AccessGeoSiteCache.Failure.ineligible }
        let previousWebsite = cache.selection
        let saved = overseasSettings
        func stillEditing() -> Bool {
            !Task.isCancelled && validRuleUpdateOrigin(origin)
                && cache.selection == previousWebsite && overseasSettings.selection == saved.selection
        }
        try Task.checkCancellation()
        let needsApproval = overseas.enabled && (!saved.selection.enabled || saved.selection.scope != overseas.scope)
        if needsApproval {
            try await waitForRegionalRules(origin: origin, website: previousWebsite, overseas: saved.selection)
            guard stillEditing() else { throw AccessGeoSiteCache.Failure.stale }
        }
        let revision = cache.revision
        let versions = website.selectedMainlandCategories.reduce(into: [AccessGeoSiteCategory: String]()) { versions, category in
            if case .available(_, let version) = cache.view.groups[category] {
                versions[category] = version?.release.tag ?? AccessGeoSiteCatalogue.bundled.tag
            }
        }
        var offer: AccessGeoSiteCache.OverseasConfirmation?
        if needsApproval {
            offer = try await cache.overseasConfirmation(for: overseas)
        } else if reviewOverseasExpansion, overseas.enabled, overseasSettings.awaitingExpansion,
                  cache.overseasPreview != nil {
            do {
                offer = try await cache.overseasConfirmation(for: overseas)
            } catch AccessGeoSiteCache.Failure.expansionTooLarge {
                offer = nil
            }
        }
        guard stillEditing(), cache.revision == revision
        else { throw AccessGeoSiteCache.Failure.stale }
        return .init(website: website, overseas: overseas, offer: offer, domesticVersions: versions,
                     overseasVersion: offer?.release ?? overseasSettings.activeTag, revision: revision,
                     window: origin.epoch, tabRevision: origin.tabRevision, tabID: origin.tabID)
    }

    private func waitForRegionalRules(origin: RuleUpdateOrigin, website: AccessGeoSiteCache.Selection?,
                                      overseas: AccessOverseasSelection) async throws {
        guard let cache = geoSiteCache else { throw AccessGeoSiteCache.Failure.ineligible }
        let initial = joinableRuleRefresh
        if initial == nil, cache.overseasPreview != nil { return }
        guard let transport = geoSiteTransport, let owner = cache.ruleUpdateNowContext()?.owner,
              !overseasSettings.remotelyPaused else { throw RegionalConfirmationFailure.rulesUnavailable }

        let id = UUID()
        let (updates, wakeup) = AsyncStream<Void>.makeStream(bufferingPolicy: .bufferingNewest(1))
        let cancelled = OSAllocatedUnfairLock(initialState: false)
        ruleReviewRequests[id] = .init(origin: origin, owner: owner, website: website, overseas: overseas, wakeup: wakeup,
                                     cancelled: cancelled, download: initial.map { .waiting($0.id) } ?? .queued)
        defer { removeRuleReview(id) }

        try await withTaskCancellationHandler {
            var events = updates.makeAsyncIterator()
            @MainActor func waitForDownload() async throws {
                while let request = ruleReviewRequests[id], validRuleReviewRequest(request) {
                    try Task.checkCancellation()
                    if request.download == .finished { return }
                    guard geoSiteRefresh != nil || ruleDownloadCleanup != nil else { break }
                    guard await events.next(isolation: MainActor.shared) != nil else { break }
                }
                try Task.checkCancellation()
                throw AccessGeoSiteCache.Failure.stale
            }
            reconcileGeoSiteRefresh(using: transport)
            try await waitForDownload()
            // Complete a domestic flight first so its verified DAT can satisfy
            // the overseas admission without downloading the file twice.
            if cache.overseasPreview == nil, initial?.includesOverseas == false {
                if let joining = joinableRuleRefresh, joining.includesOverseas {
                    ruleReviewRequests[id]?.download = .waiting(joining.id)
                } else {
                    ruleReviewRequests[id]?.download = .queued
                }
                reconcileGeoSiteRefresh(using: transport)
                try await waitForDownload()
            }
            guard cache.overseasPreview != nil else { throw RegionalConfirmationFailure.rulesUnavailable }
        } onCancel: {
            cancelled.withLock { $0 = true }
            wakeup.finish()
            Task { @MainActor [weak self] in self?.removeRuleReview(id) }
        }
    }

    private func removeRuleReview(_ id: UUID) {
        guard let request = ruleReviewRequests.removeValue(forKey: id) else { return }
        request.wakeup.finish()
        if let transport = geoSiteTransport { reconcileGeoSiteRefresh(using: transport) }
    }

    func confirmRegional(_ confirmation: RegionalConfirmation, for browser: BrowserSession,
                         whileValid: @escaping @MainActor () -> Bool) async throws {
        guard let tab = browser.activeTab, let cache = geoSiteCache else { throw AccessGeoSiteCache.Failure.ineligible }
        let startsAutomaticDetection = cache.selection?.usesAutomaticRegion != true
            && confirmation.website.usesAutomaticRegion
        let valid: @MainActor () -> Bool = {
            self.geoSiteForegroundWindows[browser.standardProfileID] == confirmation.window
                && browser.activeTab === tab && tab.instanceID == confirmation.tabID
                && browser.tabSelectionRevision == confirmation.tabRevision
                && cache.revision == confirmation.revision
                && self.offersWebsiteAcceleration(for: tab) && whileValid()
        }
        guard valid() else { throw AccessGeoSiteCache.Failure.stale }
        if let offer = confirmation.offer {
            try await cache.confirmOverseas(offer, website: confirmation.website, whileValid: valid)
        } else {
            try cache.saveRegionalSelection(confirmation.website, overseas: confirmation.overseas,
                                            expectedRevision: confirmation.revision)
        }
        if startsAutomaticDetection, browser.activeTab === tab,
           browser.tabSelectionRevision == confirmation.tabRevision,
           geoSiteForegroundWindows[browser.standardProfileID] == confirmation.window {
            requestCommittedRegionDetection(for: browser)
        }
    }

    private func ruleUpdateEpoch(for browser: BrowserSession) -> UUID? {
        guard browser.hostCoordinator === self, !browser.isWindowClosed,
              browser.profile == .standard, let tab = browser.activeTab, offersWebsiteAcceleration(for: tab) else { return nil }
        return geoSiteForegroundWindows[browser.standardProfileID]
    }

    private func ruleUpdateOrigin(for browser: BrowserSession) -> RuleUpdateOrigin? {
        guard let epoch = ruleUpdateEpoch(for: browser), let tab = browser.activeTab else { return nil }
        return .init(browser: browser, window: browser.standardProfileID, epoch: epoch,
                     tabRevision: browser.tabSelectionRevision, tabID: tab.instanceID)
    }

    private func validRuleUpdateOrigin(_ origin: RuleUpdateOrigin) -> Bool {
        guard let browser = origin.browser, browser.standardProfileID == origin.window else { return false }
        return ruleUpdateEpoch(for: browser) == origin.epoch
            && browser.tabSelectionRevision == origin.tabRevision && browser.activeTab?.instanceID == origin.tabID
    }

    private func validRuleUpdateRequest(_ request: RuleUpdateRequest) -> Bool {
        guard validRuleUpdateOrigin(request.origin), let cache = geoSiteCache,
              let context = cache.ruleUpdateNowContext() else { return false }
        if request.flight != nil { return request.context == context }
        // A queued request can use a newer verified catalogue, but it cannot
        // move to a different owner or a new saved scope.
        return request.context.owner == context.owner && request.website == cache.selection
            && request.overseas == cache.view.overseas.selection
    }

    private func validRuleReviewRequest(_ request: RuleReviewRequest) -> Bool {
        guard !request.cancelled.withLock({ $0 }), let cache = geoSiteCache else { return false }
        return validRuleUpdateOrigin(request.origin) && cache.ruleUpdateNowContext()?.owner == request.owner
            && !cache.view.overseas.remotelyPaused && cache.selection == request.website
            && cache.view.overseas.selection == request.overseas
    }

    private var joinableRuleRefresh: GeoSiteRefresh? {
        guard let refresh = geoSiteRefresh, !completingRuleRefresh, !refresh.task.isCancelled,
              geoSiteCache?.ruleUpdateNowContext() == refresh.context else { return nil }
        return refresh
    }

    private func pruneRuleUpdateRequests() {
        for (window, request) in ruleUpdateRequests where !validRuleUpdateRequest(request) {
            ruleUpdateRequests[window] = nil
        }
        let previewPaused = geoSiteCache?.view.overseas.remotelyPaused == true
        for (window, request) in overseasPreviewRequests where previewPaused || !validRuleUpdateRequest(request) {
            overseasPreviewRequests[window] = nil
        }
        for (id, request) in ruleReviewRequests where !validRuleReviewRequest(request) {
            ruleReviewRequests[id] = nil
            request.wakeup.finish()
        }
    }

    func canRequestRuleUpdateNow(for browser: BrowserSession) -> Bool {
        geoSiteTransport != nil && ruleUpdateEpoch(for: browser) != nil && geoSiteCache?.ruleUpdateNowContext() != nil
    }

    func requestRuleUpdateNow(for browser: BrowserSession) throws {
        guard let transport = geoSiteTransport, let cache = geoSiteCache, let context = cache.ruleUpdateNowContext(),
              let origin = ruleUpdateOrigin(for: browser) else { throw AccessGeoSiteCache.Failure.ineligible }
        let joining = joinableRuleRefresh.flatMap { $0.includesOverseas || !cache.wantsOverseasRules ? $0.id : nil }
        ruleUpdateRequests[origin.window] = .init(origin: origin, website: cache.selection,
            overseas: cache.view.overseas.selection, context: context, flight: joining)
        reconcileGeoSiteRefresh(using: transport)
    }

    private var canDiscardInterruptedRules: Bool {
        ruleUpdateState.isInterrupted && geoSiteRefresh == nil && ruleUpdateRequests.isEmpty
            && overseasPreviewRequests.isEmpty && ruleReviewRequests.isEmpty
    }

    func canCancelRuleUpdateNow(for browser: BrowserSession) -> Bool {
        guard geoSiteTransport != nil, ruleUpdateEpoch(for: browser) != nil else { return false }
        return ruleUpdateRequests[browser.standardProfileID].map(validRuleUpdateRequest) == true
            || canDiscardInterruptedRules
    }

    func cancelRuleUpdateNow(for browser: BrowserSession) {
        guard canCancelRuleUpdateNow(for: browser), let transport = geoSiteTransport else { return }
        ruleUpdateRequests[browser.standardProfileID] = nil
        reconcileAfterRuleCancellation(using: transport)
    }

    private func reconcileAfterRuleCancellation(using transport: AccessGeoSiteUpdateTransport) {
        if let refresh = geoSiteRefresh {
            if !hasRuleUpdateDemand(refresh), ruleUpdateRequests.isEmpty, overseasPreviewRequests.isEmpty,
               ruleReviewRequests.isEmpty { discardCancelledRuleDownload = true }
        } else if canDiscardInterruptedRules {
            discardRuleDownload()
            ruleUpdateState = .idle
        }
        reconcileGeoSiteRefresh(using: transport)
    }

    var ruleUpdateAwaitsConfirmation: Bool { geoSiteCache?.ruleUpdateAwaitsConfirmation == true }
    var ruleUpdateExpansionTooLarge: Bool { geoSiteCache?.ruleUpdateExpansionTooLarge == true }

    var overseasSettings: AccessGeoSiteCache.OverseasView { geoSiteView?.overseas ?? .init() }
    var geoSiteRefreshDays: Int { geoSiteView?.refreshDays ?? 3 }

    func setGeoSiteRefreshDays(_ days: Int, for tab: BrowserTab) throws {
        guard offersWebsiteAcceleration(for: tab), let geoSiteCache else { throw AccessGeoSiteCache.Failure.ineligible }
        try geoSiteCache.setRefreshInterval(days: days)
        if let geoSiteTransport { reconcileGeoSiteRefresh(using: geoSiteTransport) }
    }
    var overseasPreview: AccessGeoSiteCache.OverseasPreview? { geoSiteCache?.overseasPreview }
    var canFetchOverseasPreview: Bool { geoSiteTransport != nil && geoSiteStatus == .ready }
    var displayedRuleUpdateState: RuleUpdateState {
        switch ruleUpdateState {
        case .current, .updated:
            return overseasPreview?.bundled == false ? ruleUpdateState : .idle
        default:
            return ruleUpdateState
        }
    }
    func canCancelOverseasPreview(for browser: BrowserSession) -> Bool {
        guard geoSiteTransport != nil, ruleUpdateEpoch(for: browser) != nil else { return false }
        return overseasPreviewRequests[browser.standardProfileID].map(validRuleUpdateRequest) == true
            || (canDiscardInterruptedRules && geoSiteCache?.hasAutomaticRefreshDemand == false)
    }

    func requestOverseasPreview(for browser: BrowserSession) throws {
        guard let origin = ruleUpdateOrigin(for: browser), let cache = geoSiteCache, let transport = geoSiteTransport,
              let context = cache.ruleUpdateNowContext(), !cache.view.overseas.remotelyPaused else {
            throw AccessGeoSiteCache.Failure.ineligible
        }
        let joining = joinableRuleRefresh.flatMap { $0.includesOverseas ? $0.id : nil }
        guard joining != nil || ruleUpdateState.isInterrupted || ruleUpdateState == .failed
            || cache.overseasPreview?.bundled != false else { return }
        overseasPreviewRequests[origin.window] = .init(origin: origin, website: cache.selection,
            overseas: cache.view.overseas.selection, context: context, flight: joining)
        reconcileGeoSiteRefresh(using: transport)
    }

    func cancelOverseasPreview(for browser: BrowserSession) {
        guard canCancelOverseasPreview(for: browser), let transport = geoSiteTransport else { return }
        overseasPreviewRequests[browser.standardProfileID] = nil
        reconcileAfterRuleCancellation(using: transport)
    }

    struct OverseasSettingsConfirmation: Identifiable {
        let offer: AccessGeoSiteCache.OverseasConfirmation
        fileprivate let window: UUID
        fileprivate let tabRevision: UInt64
        fileprivate let tabID: UUID
        var id: UUID { offer.id }
    }

    func overseasConfirmation(_ choice: AccessOverseasSelection, for browser: BrowserSession) async throws
        -> OverseasSettingsConfirmation {
        guard let tab = browser.activeTab, offersWebsiteAcceleration(for: tab), let geoSiteCache,
              let epoch = geoSiteForegroundWindows[browser.standardProfileID]
        else { throw AccessGeoSiteCache.Failure.ineligible }
        let tabRevision = browser.tabSelectionRevision
        let offer = try await geoSiteCache.overseasConfirmation(for: choice)
        guard browser.activeTab === tab, browser.tabSelectionRevision == tabRevision,
              geoSiteForegroundWindows[browser.standardProfileID] == epoch, offersWebsiteAcceleration(for: tab)
        else { throw AccessGeoSiteCache.Failure.stale }
        return OverseasSettingsConfirmation(offer: offer, window: epoch, tabRevision: tabRevision, tabID: tab.instanceID)
    }

    func confirmOverseas(_ confirmation: OverseasSettingsConfirmation, for browser: BrowserSession,
                         whileValid: @MainActor () -> Bool) async throws {
        guard let tab = browser.activeTab, let geoSiteCache else { throw AccessGeoSiteCache.Failure.ineligible }
        try await geoSiteCache.confirmOverseas(confirmation.offer) {
            self.geoSiteForegroundWindows[browser.standardProfileID] == confirmation.window
                && browser.activeTab === tab && tab.instanceID == confirmation.tabID
                && browser.tabSelectionRevision == confirmation.tabRevision
                && self.offersWebsiteAcceleration(for: tab) && whileValid()
        }
    }

    func disableOverseas(for tab: BrowserTab) throws {
        guard offersWebsiteAcceleration(for: tab), let geoSiteCache else { throw AccessGeoSiteCache.Failure.ineligible }
        try geoSiteCache.disableOverseas()
    }

    // Ordinary DEV navigation can reach owner-scoped website policy and host stores.
    private func hasValidRouteOwner(for tab: BrowserTab) -> Bool {
        !accelerationAllowed(scopeID: tab.browsingScopeID, isPrivate: tab.profile.isPrivate)
            || offersWebsiteAcceleration(for: tab)
    }

    @discardableResult
    func installOverseasAccelerationList(_ data: Data, for tab: BrowserTab) -> Bool {
        guard geoSiteCache == nil, offersWebsiteAcceleration(for: tab), let rules = AccessOverseasRuleList(data: data)
        else { return false }
        if overseasRules?.canonicalData == rules.canonicalData { return true }
        changeWebsitePolicy(.catalogue) {
            self.overseasRules = rules
            locationPreferences?.set(rules.canonicalData, forKey: Self.overseasListKey)
        }
        return true
    }

    func setOverseasAccelerationEnabled(_ enabled: Bool, for tab: BrowserTab) {
        guard geoSiteCache == nil, offersWebsiteAcceleration(for: tab), overseasAccelerationEnabled != enabled,
              !enabled || overseasRules != nil else { return }
        changeWebsitePolicy(.catalogue) {
            overseasAccelerationEnabled = enabled
            locationPreferences?.set(enabled, forKey: Self.overseasEnabledKey)
        }
    }

    func setWebsiteAccelerationMode(_ mode: AccessWebsiteAccelerationMode, for tab: BrowserTab) {
        guard offersWebsiteAcceleration(for: tab), websiteAccelerationMode != mode else { return }
        if let geoSiteCache {
            guard var selection = geoSiteCache.selection else { return }
            selection.mode = mode
            try? geoSiteCache.setSelection(selection)
            return
        }
        changeWebsitePolicy(.mode) {
            categorySelectionRevision &+= 1
            websiteAccelerationMode = mode
            locationPreferences?.set(mode.rawValue, forKey: Self.accelerationModeKey)
        }
    }

    struct WebsiteCategories {
        let catalogue: AccessGeoSiteCatalogue
        let selected: Set<AccessGeoSiteCategory>
        let scopes: [AccessGeoSiteCategory: AccessGeoSiteCache.Scope]?
        let staged: [AccessGeoSiteCategory: AccessGeoSiteCache.StagedScope]
        fileprivate let owner: UUID
        fileprivate let selectionRevision: UInt64
    }

    func websiteCategories(for tab: BrowserTab) -> WebsiteCategories? {
        guard offersWebsiteAcceleration(for: tab), websiteAccelerationMode == .smart else { return nil }
        if let geoSiteView, geoSiteView.selection == nil || geoSiteView.status != .ready { return nil }
        let catalogue = geoSiteView.map { view in
            let available = view.groups.compactMapValues { scope -> AccessGeoSiteCatalogue.Group? in
                guard case .available(let group, _) = scope else { return nil }
                return group
            }
            let bundle = AccessGeoSiteCatalogue.bundled
            return AccessGeoSiteCatalogue(tag: bundle.tag, publishedAt: bundle.publishedAt,
                                          rawSHA256: bundle.rawSHA256, groups: available)
        } ?? websiteRoutePolicy.catalogue
        return WebsiteCategories(catalogue: catalogue, selected: selectedWebsiteCategories, scopes: geoSiteView?.groups,
                                 staged: geoSiteView?.staged ?? [:],
                                 owner: categoryOwner, selectionRevision: categorySelectionRevision)
    }

    func setWebsiteCategory(_ category: AccessGeoSiteCategory, selected: Bool,
                            from displayed: WebsiteCategories, for tab: BrowserTab) {
        guard let current = websiteCategories(for: tab), displayed.owner == current.owner,
              displayed.selectionRevision == current.selectionRevision, displayed.catalogue == current.catalogue,
              current.scopes != nil || current.catalogue.groups[category] != nil,
              current.selected.contains(category) != selected else { return }
        if let geoSiteCache {
            var categories = selectedWebsiteCategories
            if selected { categories.insert(category) }
            else { categories.remove(category) }
            guard var selection = geoSiteCache.selection else { return }
            selection.categories = categories
            try? geoSiteCache.setSelection(selection)
            return
        }
        changeWebsitePolicy(.catalogue) {
            if selected { selectedWebsiteCategories.insert(category) }
            else { selectedWebsiteCategories.remove(category) }
            categorySelectionRevision &+= 1
            locationPreferences?.set(AccessGeoSiteCategory.allCases.filter { selectedWebsiteCategories.contains($0) }.map(\.rawValue),
                                     forKey: Self.accelerationCategoriesKey)
        }
    }

    func websiteCategoryProposal(_ category: AccessGeoSiteCategory, for browser: BrowserSession) -> AccessGeoSiteCache.Proposal? {
        guard geoSiteForegroundWindows[browser.standardProfileID] != nil, let tab = browser.activeTab,
              websiteCategories(for: tab)?.staged[category] != nil else { return nil }
        return geoSiteCache?.proposal(for: category)
    }

    func confirmWebsiteCategory(_ proposal: AccessGeoSiteCache.Proposal, for browser: BrowserSession) async -> Bool {
        guard let cache = geoSiteCache, let tab = browser.activeTab,
              let window = geoSiteForegroundWindows[browser.standardProfileID],
              websiteCategoryProposal(proposal.category, for: browser) == proposal else { return false }
        let tabRevision = browser.tabSelectionRevision
        do {
            try await cache.confirm(proposal) {
                self.geoSiteForegroundWindows[browser.standardProfileID] == window
                    && browser.tabSelectionRevision == tabRevision && browser.activeTab === tab
                    && self.offersWebsiteAcceleration(for: tab)
            }
            return true
        } catch {
            return false
        }
    }

    func websiteAccelerationHost(for tab: BrowserTab) -> AccessSiteHost? {
        websiteAccelerationSite(for: tab)?.host
    }

    private func websiteAccelerationSite(for tab: BrowserTab) -> (url: URL, host: AccessSiteHost)? {
        guard offersWebsiteAcceleration(for: tab), let url = tab.websiteRouteControlURL,
              let host = AccessWebsiteRoutePolicy.websiteHost(url),
              AccessLocalSite.classify(host.rawValue) == nil else { return nil }
        return (url, host)
    }

    func websiteRouteChoice(for tab: BrowserTab) -> AccessWebsiteRouteChoice? {
        websiteAccelerationHost(for: tab).flatMap { websiteRouteChoices[$0] }
    }

    func websiteRouteSelection(for tab: BrowserTab) -> AccessWebsiteRouteChoice? {
        guard let (url, host) = websiteAccelerationSite(for: tab) else { return nil }
        let key = AccessHostStoreKey(scopeID: tab.browsingScopeID, host: host, isPrivate: false)
        if requiresProxy(tab: tab, url: url) { return .service }
        if websiteRoute(tab: tab, url: url, key: key) == .original || explicitDirect.contains(key) { return .original }
        return nil
    }

    func setWebsiteRouteChoice(_ choice: AccessWebsiteRouteChoice?, for tab: BrowserTab, displayedHost: AccessSiteHost) {
        guard websiteAccelerationHost(for: tab) == displayedHost,
              websiteRouteChoices[displayedHost] != choice || (choice == .original && requiresLocationPrivacy(tab: tab, host: displayedHost.rawValue)) else { return }
        changeWebsitePolicy(.exact(displayedHost)) {
            websiteRouteChoices[displayedHost] = choice
            if choice == .original {
                protectedSites.remove(.init(scopeID: "ordinary", host: displayedHost, isPrivate: false))
            }
            saveSiteChoices()
            if choice == .original {
                let key = AccessHostStoreKey(scopeID: "ordinary", host: displayedHost, isPrivate: false)
                executing.remove(key)
                executingTabs = executingTabs.filter { $0.value != key }
            }
        }
    }

    private enum WebsitePolicyChange: Equatable {
        case mode
        case exact(AccessSiteHost)
        case catalogue
    }

    private enum NetworkRegionUpdate: Equatable { case invalidated, resolved }

    private struct WebsitePolicySnapshot {
        let view: AccessGeoSiteCache.View?
        let boundRegion: AccessGeoSiteCache.Region?
        let currentRegion: AccessGeoSiteCache.Region?
    }

    private func boundWebsiteRouteURL(for tab: BrowserTab) -> URL? {
        guard let boundHost = tab.boundHostName else { return nil }
        return [tab.liveCommittedDocumentURL, tab.addressBarURL, tab.requestedURL].compactMap { $0 }
            .first { Self.httpHost($0)?.rawValue == boundHost } ?? URL(string: "https://\(boundHost)/")
    }

    private func changeWebsitePolicy(_ scope: WebsitePolicyChange, regionUpdate: NetworkRegionUpdate? = nil, _ change: () -> Void) {
        let priorSnapshot = websitePolicySnapshot
        defer { websitePolicySnapshot = priorSnapshot }
        websitePolicySnapshot = .init(view: geoSiteView, boundRegion: geoSiteCache?.automaticRegion,
                                      currentRegion: networkRegion?.currentRegion)
        let tabs = BrowserSession.openTabs().filter { offersWebsiteAcceleration(for: $0) }
        let wasRequired = Set<UUID>(tabs.compactMap { tab in
            tab.addressBarURL.map { precludesOriginal(tab: tab, url: $0) } == true ? tab.instanceID : nil
        })
        let catalogueChange = scope == .catalogue
        let mayProtectOriginal = catalogueChange || scope == .mode
        var protectedBindings: Set<UUID> = []
        var originalNavigations: [UUID: Set<URL>] = [:]
        if mayProtectOriginal {
            for tab in tabs {
                if tab.boundHostName != nil {
                    if let url = boundWebsiteRouteURL(for: tab), requiresProxy(tab: tab, url: url) {
                        protectedBindings.insert(tab.instanceID)
                    }
                } else if tab.websiteDataStore === tab.originalWebsiteDataStore {
                    let urls = Set([tab.liveCommittedDocumentURL, tab.activeMainFrameNavigationURL]
                        .compactMap { $0 }.filter { Self.httpHost($0) != nil })
                    originalNavigations[tab.instanceID] = urls.filter {
                        // A same-region result can require acceleration for a page that opened during detection.
                        regionUpdate != nil || !mandatoryWebsitePolicyBlocksOriginal(tab: tab, url: $0)
                    }
                }
            }
        }
        change()
        // Capture the send-time rules once. Changes to the regional scopes can
        // keep a committed route using the last region on this network.
        let currentRegion = networkRegion?.currentRegion
        let boundRegion: AccessGeoSiteCache.Region?
        if case .exact = scope { boundRegion = currentRegion }
        else { boundRegion = geoSiteCache?.automaticRegion }
        websitePolicySnapshot = .init(view: geoSiteCache?.runtimeView(),
                                      boundRegion: boundRegion,
                                      currentRegion: currentRegion)
        let preservesNetworkChangeTarget = regionUpdate == .invalidated && websitePolicySnapshot?.view?.status == .ready
        let preservesClockHeldTarget: Bool
        if case .exact = scope {
            preservesClockHeldTarget = websitePolicySnapshot?.view?.status == .clockRollback
        } else {
            preservesClockHeldTarget = false
        }
        let preserveLookupTargets = websitePolicySnapshot?.view.map { view in
            guard let selection = view.selection, selection.usesAutomaticRegion else { return false }
            if preservesClockHeldTarget {
                // Keep the held navigation available after the clock recovers.
                // The live approval check still gates any subsequent lookup.
                return selection.mode == .smart && selection.automaticScope != nil
                    && (!selection.selectedMainlandCategories.isEmpty || view.overseas.selection.hasEnabledScope)
            }
            return preservesNetworkChangeTarget && hasRegionDependentScopes(view)
        } == true
        // Keep equivalent preparations live on catalogue changes, including
        // a host still protected by another category or an independent grant.
        if scope == .mode { policyEpoch &+= 1 }
        let tabsByID = Dictionary(uniqueKeysWithValues: tabs.map { ($0.instanceID.uuidString, $0) })
        var invalidatedTabs: Set<String> = []
        var affectedKeys: Set<AccessHostStoreKey> = []
        for (id, operation) in operations where accelerationAllowed(for: operation.key) {
            switch scope {
            case .mode, .catalogue: break
            case .exact(let editedHost):
                guard operation.key.host == editedHost || operation.landingParent?.host == editedHost else { continue }
            }
            if let tab = tabsByID[operation.tabID] {
                var checked = operation
                if scope == .mode, !checked.oneShot, checked.policyEpoch != nil { checked.policyEpoch = policyEpoch }
                if authorizationStillValid(checked, tab: tab) {
                    operations[id] = checked
                    continue
                }
            }
            operations.removeValue(forKey: id)
            timeoutTasks.removeValue(forKey: id)?.cancel()
            publisher.cancel(operationID: id)
            affectedKeys.insert(operation.key)
            if operation.state == .preparing || operation.state == .sent {
                phases[operation.tabID] = nil
                let currentHost = tabsByID[operation.tabID]?.addressBarURL.flatMap(Self.httpHost)
                // A sent parent request can already have handed off to a
                // different host under its own policy.
                if operation.state == .preparing || currentHost == operation.key.host {
                    invalidatedTabs.insert(operation.tabID)
                }
            }
        }
        for key in affectedKeys { releaseUnstoredConsumerIfUnused(key) }
        for tab in tabs {
            let tabID = tab.instanceID.uuidString
            if case .exact(let host) = scope, !invalidatedTabs.contains(tabID),
               tab.boundHostName != host.rawValue, tab.proxyLandingParent != host.rawValue,
               tab.addressBarURL.flatMap(Self.httpHost) != host { continue }
            let required = tab.addressBarURL.map { precludesOriginal(tab: tab, url: $0) } ?? false
            let boundURL = boundWebsiteRouteURL(for: tab)
            let mustDetach = tab.boundHostName != nil && (!catalogueChange || protectedBindings.contains(tab.instanceID))
                && !(boundURL.map { requiresProxy(tab: tab, url: $0) } ?? false)
            let keepsProtectedHold = required && tab.pendingAddressNavigation.map { pending in
                operations.values.contains { $0.tabID == tabID && $0.state == .preparing && $0.addressNavigation == pending }
            } == true
            let interrupted = tab.isLoading && (invalidatedTabs.contains(tabID)
                || (required != wasRequired.contains(tab.instanceID) && !keepsProtectedHold && !tab.isWaitingForRoutePolicy))
            let retireOriginal = originalNavigations[tab.instanceID]?.contains {
                mandatoryWebsitePolicyBlocksOriginal(tab: tab, url: $0)
            } == true
            // The address bar can show a pending request while the landing is still displayed.
            let landingURL = [tab.liveCommittedDocumentURL, boundURL].compactMap { $0 }
                .first { tab.parentForProxyLanding($0) != nil }
            if let landingURL, let host = Self.httpHost(landingURL), host.rawValue == tab.boundHostName {
                let key = AccessHostStoreKey(scopeID: tab.browsingScopeID, host: host, isPrivate: false)
                switch websiteRoute(tab: tab, url: landingURL, key: key) {
                case .landing: break
                case .service where landingRoute(tab: tab, url: landingURL, destination: key) != nil:
                    // A service choice can supersede the route while the inherited grant remains valid.
                    break
                default:
                    tab.clearProxyLanding()
                    landingBindings.removeValue(forKey: tab.instanceID.uuidString)
                }
            }
            guard mustDetach || interrupted || retireOriginal else { continue }
            let keepLookup = preserveLookupTargets && canLookupRegion(for: tab)
            if mustDetach, let bound = tab.boundHostName.flatMap({ try? AccessSiteHost($0) }) {
                let key = AccessHostStoreKey(scopeID: tab.browsingScopeID, host: bound, isPrivate: false)
                let release = registry.retainRetiringDocument(scopeID: key.scopeID, host: bound, isPrivate: false)
                registry.unbind(tab.instanceID.uuidString)
                if let release {
                    tab.afterCurrentDocumentBecomesInert { [weak self] in
                        release()
                        guard let self, !self.operations.values.contains(where: { $0.key == key }) else { return }
                        self.registry.releaseIdleStore(for: key)
                    }
                }
                websiteBindings.removeValue(forKey: tab.instanceID.uuidString)
                landingBindings.removeValue(forKey: tab.instanceID.uuidString)
                if !interrupted, let pending = tab.pendingAddressNavigation,
                   tab.detachStoreDuringProxyHold(pending) { continue }
            }
            if retireOriginal, !interrupted, let pending = tab.pendingAddressNavigation,
               tab.retireOriginalDocumentDuringProxyHold(pending) { continue }
            tab.pauseAfterWebsiteRouteChange(detachStore: mustDetach, retireOriginalDocument: retireOriginal,
                                             keepRegionLookupTarget: keepLookup)
        }
        revision &+= 1
    }

    func setProxyEnabled(
        _ enabled: Bool,
        host: AccessSiteHost,
        scopeID: String,
        isPrivate: Bool
    ) {
        let key = AccessHostStoreKey(scopeID: scopeID, host: host, isPrivate: isPrivate)
        let wasOn = intents[key] == .on
        intents[key] = enabled ? .on : .off
        if enabled, wasOn {
            revision &+= 1
            return
        }
        if enabled {
            if explicitDirect.remove(key) != nil { saveDirectSites(afterChanging: key) }
            registry.setProxyEnabled(true, scopeID: scopeID, host: host, isPrivate: isPrivate)
            revision &+= 1
            return
        }
        if protectedSites.contains(key) || websiteChoice(for: key) == .service || (groupStillLists(key) && !explicitDirect.contains(key)) {
            revision &+= 1
            return
        }
        releaseBinding(key)
        revision &+= 1
    }

    func setProxyEnabled(_ enabled: Bool, for tab: BrowserTab) {
        guard hasValidRouteOwner(for: tab), let host = host(for: tab) else { return }
        if enabled {
            if tab.loadingErrorAllowsProxyRetry {
                _ = startRecovery(tab: tab, trigger: .userToggle)
            } else {
                let key = AccessHostStoreKey(
                    scopeID: tab.browsingScopeID,
                    host: host,
                    isPrivate: tab.profile.isPrivate
                )
                _ = beginPrepare(for: tab, key: key, failure: nil, trigger: .userToggle)
            }
        } else {
            setProxyEnabled(false, host: host, scopeID: tab.browsingScopeID, isPrivate: tab.profile.isPrivate)
        }
    }

    private func saveSiteChoices() {
        var choices = Dictionary(uniqueKeysWithValues: websiteRouteChoices.map { ($0.key.rawValue, $0.value.rawValue) })
        for key in protectedSites where !key.isPrivate && key.scopeID == "ordinary" {
            choices[key.host.rawValue] = websiteRouteChoices[key.host] == .service ? "privacy+service" : "privacy"
        }
        locationPreferences?.set(choices, forKey: Self.accelerationChoicesKey)
    }

    func requiresLocationPrivacy(tab: BrowserTab, host: String) -> Bool {
        guard let host = try? AccessSiteHost(host) else { return false }
        return protectedSites.contains(.init(scopeID: tab.browsingScopeID, host: host, isPrivate: tab.profile.isPrivate))
    }

    private func setLocationPrivacy(_ enabled: Bool, key: AccessHostStoreKey) {
        guard protectedSites.contains(key) != enabled,
              !enabled || (BrowserTab.supportsSiteLocationPrivacy && offersLocationService && AccessLocalSite.classify(key.host.rawValue) == nil)
        else { return }
        if enabled {
            protectedSites.insert(key)
            if !key.isPrivate, websiteRouteChoices[key.host] == .original { websiteRouteChoices[key.host] = nil }
        } else { protectedSites.remove(key) }
        if !key.isPrivate { saveSiteChoices() }
        reconcileNetworkRegionDemand()
        for current in BrowserSession.openTabs() where current.hostCoordinator === self && current.browsingScopeID == key.scopeID
            && current.profile.isPrivate == key.isPrivate {
            let target = current.addressBarURL.flatMap(Self.httpHost)
            guard target == key.host || current.liveCommittedDocumentURL.flatMap(Self.httpHost) == key.host else { continue }
            let request = current.safeRouteReloadRequest
            pendingRecoveryInvalidated(tab: current)
            current.pauseAfterWebsiteRouteChange(detachStore: current.boundHostName != nil, retireOriginalDocument: true)
            if let request, request.url.flatMap(Self.httpHost) == target { current.load(request) }
        }
        revision &+= 1
    }

    /// An explicit page route has priority over optional automatic recovery.
    /// Revalidate the host shown by the control before changing any shared state.
    func setSiteProxyEnabled(_ enabled: Bool, for tab: BrowserTab, displayedHost: AccessSiteHost, forLocationControl: Bool = false) {
        let currentHost = forLocationControl ? locationControlHost(for: tab) : host(for: tab)
        guard !tab.isDisposed, hasValidRouteOwner(for: tab), currentHost == displayedHost else { return }
        let key = AccessHostStoreKey(scopeID: tab.browsingScopeID, host: displayedHost, isPrivate: tab.profile.isPrivate)
        if forLocationControl {
            setLocationPrivacy(enabled, key: key)
            return
        }
        let affected = BrowserSession.openTabs().filter { current in
            // A committed document may remain visible while a different host is
            // loading or held for proxy preparation. Its new navigation is not
            // owned by the previous document's site toggle.
            let targetHost = current.isLoading
                ? current.addressBarURL.flatMap(Self.httpHost) : host(for: current)
            return current.hostCoordinator === self && !current.isDisposed
                && current.browsingScopeID == key.scopeID && current.profile.isPrivate == key.isPrivate
                && targetHost == key.host
        }
        let reloads = affected.compactMap { current -> (BrowserTab, URLRequest)? in
            guard let request = current.safeRouteReloadRequest, let url = request.url,
                  Self.httpHost(url) == key.host else { return nil }
            return (current, request)
        }
        if !enabled, explicitDirect.insert(key).inserted { saveDirectSites(afterChanging: key) }
        setProxyEnabled(enabled, host: key.host, scopeID: key.scopeID, isPrivate: key.isPrivate)
        for current in affected where !reloads.contains(where: { $0.0 === current }) {
            current.pauseAfterRouteChange()
        }
        for (current, request) in reloads { current.load(request) }
        revision &+= 1
    }

    func requiresProxy(tab: BrowserTab, url: URL) -> Bool {
        guard let host = Self.httpHost(url) else { return false }
        let key = AccessHostStoreKey(scopeID: tab.browsingScopeID, host: host, isPrivate: tab.profile.isPrivate)
        let route = websiteRoute(tab: tab, url: url, key: key)
        return navigationIntent(tab: tab, key: key, route: route) == .on
    }

    func isMainFrameRouteIndeterminate(tab: BrowserTab, url: URL) -> Bool {
        guard let host = Self.httpHost(url), tab.hostCoordinator === self else { return false }
        let key = AccessHostStoreKey(scopeID: tab.browsingScopeID, host: host, isPrivate: tab.profile.isPrivate)
        return websiteRoute(tab: tab, url: url, key: key) == .indeterminate
    }

    private func precludesOriginal(tab: BrowserTab, url: URL) -> Bool {
        guard let host = Self.httpHost(url) else { return false }
        let key = AccessHostStoreKey(scopeID: tab.browsingScopeID, host: host, isPrivate: tab.profile.isPrivate)
        let route = websiteRoute(tab: tab, url: url, key: key, useCurrentRegion: tab.boundHostName == nil)
        return route == .indeterminate || navigationIntent(tab: tab, key: key, route: route) == .on
    }

    // A warm optional endpoint may affect the next request without changing
    // the policy governing an original document or an in-flight original load.
    private func mandatoryWebsitePolicyBlocksOriginal(tab: BrowserTab, url: URL) -> Bool {
        guard let host = Self.httpHost(url) else { return false }
        let key = AccessHostStoreKey(scopeID: tab.browsingScopeID, host: host, isPrivate: tab.profile.isPrivate)
        let route = websiteRoute(tab: tab, url: url, key: key, useCurrentRegion: true)
        return route == .indeterminate || route.requiredPreparation != nil
    }

    private func websiteChoice(for key: AccessHostStoreKey) -> AccessWebsiteRouteChoice? {
        accelerationAllowed(for: key) ? websiteRouteChoices[key.host] : nil
    }

    private enum WebsiteRoute: Equatable {
        case legacy
        case original
        case indeterminate
        case service
        case overseas(AccessGeoSiteCache.OverseasView.Grant?)
        case landing(LandingRoute)

        var isOverseas: Bool {
            if case .overseas = self { return true }
            return false
        }

        var isExactHostService: Bool { self == .service || isOverseas }

        var requiredPreparation: RoutePreparation? {
            switch self {
            case .service, .overseas, .landing: .website(self)
            case .legacy, .original, .indeterminate: nil
            }
        }
    }

    private struct LandingRoute: Equatable {
        let parent: AccessHostStoreKey
        let destination: AccessHostStoreKey
        let parentRevision: UInt64
        // The grant survives idle retirement of the parent and a mode change
        // suppressing new default preparations.
        let inheritsDefaultPrivacy: Bool
    }

    private func websiteRoute(tab: BrowserTab, url: URL, key: AccessHostStoreKey, allowLanding: Bool = true,
                              useCurrentRegion: Bool = false) -> WebsiteRoute {
        guard hasValidRouteOwner(for: tab) else { return .original }
        if protectedSites.contains(key) { return BrowserTab.supportsSiteLocationPrivacy ? .service : .indeterminate }
        if let choice = websiteChoice(for: key) {
            return choice == .service ? .service : .original
        }
        if let id = tab.activeRecoveryOperationID, let operation = operations[id],
           operation.oneShot, operation.state == .sent, operation.key == key,
           operation.tabID == tab.instanceID.uuidString, tab.authorizesOneShotRequest(to: url),
           authorizationStillValid(operation, tab: tab) { return .service }
        if explicitDirect.contains(key) || intents[key] == .off {
            // Legacy .off still permits an independently authorized recovery group.
            if accelerationAllowed(for: key), websiteAccelerationMode == .smart {
                return legacyRouteIntent(tab: tab, key: key) == .on ? .legacy : .original
            }
            return .legacy
        }
        if intents[key] == .on { return .legacy }
        if allowLanding, let landing = landingRoute(tab: tab, url: url, destination: key) {
            return .landing(landing)
        }
        guard accelerationAllowed(for: key) else { return .legacy }
        let smart = smartMatch(url, useCurrentRegion: useCurrentRegion)
        if smart == .managed { return .service }
        let overseas = overseasRoute(url, useCurrentRegion: useCurrentRegion)
        if overseas.match == .managed { return .overseas(overseas.grant) }
        // A one-shot address action, explicit recovery group, or an already
        // protected document retains its independent authorization.
        if legacyRouteIntent(tab: tab, key: key) == .on { return .legacy }
        if smart == .indeterminate || overseas.match == .indeterminate { return .indeterminate }
        return websiteAccelerationMode == .smart ? .original : .legacy
    }

    private func overseasRoute(_ url: URL, useCurrentRegion: Bool = false)
        -> (match: AccessGeoSiteCache.Match, grant: AccessGeoSiteCache.OverseasView.Grant?) {
        if let geoSiteCache {
            let view = websitePolicyView(using: geoSiteCache)
            return view?.overseasRoute(url, automaticRegion: routingRegion(useCurrent: useCurrentRegion)) ?? (.indeterminate, nil)
        }
        guard overseasAccelerationEnabled, let host = AccessWebsiteRoutePolicy.websiteHost(url),
              AccessLocalSite.classify(host.rawValue) == nil else { return (.original, nil) }
        guard let rules = overseasRules else { return (.indeterminate, nil) }
        return (rules.contains(host) ? .managed : .original, nil)
    }

    private func boundOverseasGrant(_ route: WebsiteRoute, destination: URL) -> AccessGeoSiteCache.OverseasView.Grant? {
        switch route {
        case .overseas(let grant): grant
        case .service, .landing, .legacy: overseasRoute(destination).grant
        case .original, .indeterminate: nil
        }
    }

    private func smartMatch(_ url: URL, useCurrentRegion: Bool = false) -> AccessGeoSiteCache.Match {
        if let geoSiteCache {
            let view = websitePolicyView(using: geoSiteCache)
            return view?.match(url, automaticRegion: routingRegion(useCurrent: useCurrentRegion)) ?? .indeterminate
        }
        return websiteAccelerationMode == .smart && websiteRoutePolicy.matches(url, categories: selectedWebsiteCategories)
            ? .managed : .original
    }

    private func routingRegion(useCurrent: Bool) -> AccessGeoSiteCache.Region? {
        guard let snapshot = websitePolicySnapshot else { return networkRegion?.currentRegion }
        return useCurrent ? snapshot.currentRegion : snapshot.boundRegion
    }

    private func websitePolicyView(using cache: AccessGeoSiteCache) -> AccessGeoSiteCache.View? {
        if let snapshot = websitePolicySnapshot { return snapshot.view }
        return cache.runtimeView()
    }

    private func landingRoute(tab: BrowserTab, url: URL, destination: AccessHostStoreKey) -> LandingRoute? {
        guard !tab.isDisposed, tab.hostCoordinator === self,
              let rawParent = tab.parentForProxyLanding(url), let parentHost = try? AccessSiteHost(rawParent),
              let parentURL = URL(string: "https://\(parentHost.rawValue)/"),
              let boundHost = tab.boundHostName.flatMap({ try? AccessSiteHost($0) }),
              registry.store(scopeID: destination.scopeID, host: boundHost, isPrivate: destination.isPrivate)
                  === tab.websiteDataStore else { return nil }
        let parent = AccessHostStoreKey(scopeID: destination.scopeID, host: parentHost, isPrivate: destination.isPrivate)
        let bound = AccessHostStoreKey(scopeID: destination.scopeID, host: boundHost, isPrivate: destination.isPrivate)
        guard bound == parent || bound == destination ||
            RegisteredDomain.isCanonicalLandingHost(boundHost.rawValue, for: parentHost.rawValue) else { return nil }

        let tabID = tab.instanceID.uuidString
        let parentRevision = hostRevisions[parent] ?? 0
        let fromParent = bound == parent && registry.isBound(tabID, to: parent)
        let inherited = landingBindings[tabID].flatMap { landing -> LandingRoute? in
            // Store selection can reserve the destination before WebKit swaps views.
            guard landing.parent == parent, landing.parentRevision == parentRevision,
                  landing.destination == bound || landing.destination == destination,
                  registry.isBound(tabID, to: landing.destination) else { return nil }
            return landing
        }
        guard fromParent || inherited != nil else { return nil }

        let websiteOnlyParent = websiteBindings[tabID].map { $0.key == parent && !$0.reusesLegacyStore } == true
        let inheritsDefault = inherited?.inheritsDefaultPrivacy == true || (fromParent
            && !websiteOnlyParent && !websiteOnlyEndpoints.contains(parent)
            && defaultProtectedHosts.contains(parent))
        let parentRoute = websiteRoute(tab: tab, url: parentURL, key: parent, allowLanding: false)
        if parentRoute != .service {
            guard websiteChoice(for: parent) != .original, !explicitDirect.contains(parent),
                  intents[parent] == .on || (intents[parent] == nil && inheritsDefault)
                    || (executingTabs[tabID] == parent && groupStillLists(parent)) else { return nil }
        }
        return LandingRoute(parent: parent, destination: destination, parentRevision: parentRevision,
                            inheritsDefaultPrivacy: inheritsDefault)
    }

    private func endpoint(for key: AccessHostStoreKey) -> AccessManagedProxyEndpoint? {
        registry.endpoint(scopeID: key.scopeID, host: key.host, isPrivate: key.isPrivate)
    }

    private func readyWebsiteEndpoint(for key: AccessHostStoreKey) -> AccessManagedProxyEndpoint? {
        guard let endpoint = endpoint(for: key), endpoint.state == .ready,
              publisher.currentEndpoint == endpoint else { return nil }
        return endpoint
    }

    private func readyLandingEndpoint(_ landing: LandingRoute, tab: BrowserTab) -> AccessManagedProxyEndpoint? {
        let key = landing.destination
        if let ready = readyWebsiteEndpoint(for: key) { return ready }
        guard let bound = tab.boundHostName.flatMap({ try? AccessSiteHost($0) }), bound != key.host,
              let ready = readyWebsiteEndpoint(for: .init(scopeID: key.scopeID, host: bound, isPrivate: key.isPrivate)),
              ready.generation >= (endpoint(for: key)?.generation ?? 0) else { return nil }
        return ready
    }

    private func legacyStoreBinding(tab: BrowserTab, key: AccessHostStoreKey) -> WKWebsiteDataStore? {
        let binding = websiteBindings[tab.instanceID.uuidString]
        if binding?.key == key, binding?.reusesLegacyStore == false { return nil }
        guard ownsHostStore(tab: tab, key: key) else { return nil }
        return tab.websiteDataStore
    }

    private func navigationIntent(tab: BrowserTab, key: AccessHostStoreKey, route: WebsiteRoute) -> AccessProxyIntentState {
        switch route {
        case .original, .indeterminate: .off
        case .service, .overseas, .landing: .on
        case .legacy: legacyRouteIntent(tab: tab, key: key)
        }
    }

    private enum RoutePreparation: Equatable {
        case website(WebsiteRoute)
        case legacyRequired
        case legacyOptional

        var isWebsite: Bool {
            if case .website = self { return true }
            return false
        }
    }

    private func routePreparation(tab: BrowserTab, url: URL, key: AccessHostStoreKey) -> RoutePreparation? {
        let route = websiteRoute(tab: tab, url: url, key: key)
        switch route {
        case .original, .indeterminate:
            return nil
        case .service, .overseas:
            return readyWebsiteEndpoint(for: key) == nil ? route.requiredPreparation : nil
        case .landing(let landing):
            return readyLandingEndpoint(landing, tab: tab) == nil ? route.requiredPreparation : nil
        case .legacy:
            guard endpoint(for: key)?.state != .ready ||
                (websiteOnlyEndpoints.contains(key) && legacyRouteIntent(tab: tab, key: key) != .on) else { return nil }
            if intents[key] == .on { return .legacyRequired }
            let bound = tab.boundHostName == key.host.rawValue
            if bound && legacyRouteIntent(tab: tab, key: key) == .on && hasIndependentRoute(key) {
                return .legacyRequired
            }
            guard usesDefaultRoute(key), bound || tab.canTryDefaultRoute(for: url) else { return nil }
            return bound ? .legacyRequired : .legacyOptional
        }
    }

    func requiresProxyPreparation(tab: BrowserTab, url: URL) -> Bool {
        guard let host = Self.httpHost(url) else { return false }
        let key = AccessHostStoreKey(scopeID: tab.browsingScopeID, host: host, isPrivate: tab.profile.isPrivate)
        return routePreparation(tab: tab, url: url, key: key) != nil
    }

    func canSendMainFrame(tab: BrowserTab, url: URL) -> Bool {
        guard hasValidRouteOwner(for: tab) else { return false }
        guard let host = Self.httpHost(url) else { return true }
        let key = AccessHostStoreKey(scopeID: tab.browsingScopeID, host: host, isPrivate: tab.profile.isPrivate)
        switch websiteRoute(tab: tab, url: url, key: key) {
        case .service, .overseas, .landing:
            return readyWebsiteEndpoint(for: key) != nil && ownsHostStore(tab: tab, key: key)
        case .indeterminate:
            return false
        case .original, .legacy:
            // A deferred landing must realign before it can use another route.
            return tab.parentForProxyLanding(url) == nil
        }
    }

    func prepareProxyNavigation(tab: BrowserTab, request: URLRequest) -> Bool {
        guard let url = request.url, let host = Self.httpHost(url) else { return false }
        let key = AccessHostStoreKey(scopeID: tab.browsingScopeID, host: host, isPrivate: tab.profile.isPrivate)
        guard let preparation = routePreparation(tab: tab, url: url, key: key) else { return false }
        let optional = preparation == .legacyOptional
        // Website and optional holds keep the previous document until store
        // alignment. Required legacy holds retire it before preparation.
        let pending = preparation == .legacyRequired ? tab.holdForProxy(request) : tab.holdForOptionalProxy(request)
        guard let pending else { return false }
        _ = beginPrepare(for: tab, key: key, failure: nil, trigger: optional ? .automatic : .userRetry,
                         addressNavigation: pending, routePreparation: preparation)
        return true
    }

    func pendingRoutePolicyLoad(tab: BrowserTab, url: URL) -> Task<Void, Never>? {
        guard geoSiteCache?.status == .loading, isMainFrameRouteIndeterminate(tab: tab, url: url) else { return nil }
        return geoSiteRestoreTask
    }

    func attachment(tab: BrowserTab, host: AccessSiteHost) -> AccessProxyAttachment {
        guard tab.boundHostName == host.rawValue else { return .notAttached }
        let endpoint = registry.endpoint(
            scopeID: tab.browsingScopeID,
            host: host,
            isPrivate: tab.profile.isPrivate
        )?.state ?? .unavailable
        if endpoint == .ready { return .ready }
        return .attachedUnavailable
    }

    func snapshot(for tab: BrowserTab, forLocationControl: Bool = false) -> AccessSiteProxyToggleSnapshot {
        _ = revision
        let displayedHost = forLocationControl ? locationControlHost(for: tab) : host(for: tab)
        guard let host = displayedHost else {
            var snapshot = AccessSiteProxyToggleSnapshot()
            snapshot.intentStatus = .noTrustedSite
            return snapshot
        }
        let key = AccessHostStoreKey(
            scopeID: tab.browsingScopeID,
            host: host,
            isPrivate: tab.profile.isPrivate
        )
        let inherited = tab.boundHostName == host.rawValue && tab.proxyLandingParent != nil
        let attachment = attachment(tab: tab, host: host)
        var snapshot = AccessSiteProxyToggleSnapshot()
        snapshot.hasTrustedSite = true
        snapshot.host = host
        let autoListed = !ruleGroups.groups(
            containing: host,
            scopeID: key.scopeID,
            isPrivate: key.isPrivate
        ).isEmpty
        let boundUnavailable = attachment == .attachedUnavailable
        let activeWebsiteRoute = [tab.addressBarURL, tab.lastMainFrameFailure?.url, tab.committedMainFrameURL]
            .compactMap { $0 }.first { Self.httpHost($0) == host }.map { websiteRoute(tab: tab, url: $0, key: key) }
        let requiresOverseas = activeWebsiteRoute?.isOverseas == true
        if let receipt = committedOverseasGrants[tab.instanceID.uuidString], receipt.key == key,
           receipt.sequence == tab.liveCommittedDocumentSequence, receipt.store == ObjectIdentifier(tab.websiteDataStore),
           ownsHostStore(tab: tab, key: key) {
            snapshot.overseasGrant = receipt.grant
        }
        let attachedDefault = usesDefaultRoute(key) && attachment != .notAttached
            && (!requiresOverseas || !websiteOnlyEndpoints.contains(key))
        let intentOn = (!requiresOverseas && websitePrivacyEnabled(for: key)) || inherited || attachedDefault
        let failedOverseasPreparation = requiresOverseas && tab.lastMainFrameFailure.map { failure in
            operations.values.contains {
                $0.tabID == tab.instanceID.uuidString && $0.key == key && $0.state == .failed
                    && ($0.addressNavigation?.navigationID ?? $0.navigationID) == failure.navigationID
                    && ($0.addressNavigation?.url ?? $0.ticket?.url) == failure.url
            }
        } == true
        snapshot.intent = intentOn ? .allow : .off
        snapshot.toggleEnabled = true
        snapshot.toggleOn = intentOn
        // Bound-but-failed auto recovery must not look idle just because manual intent is off.
        if attachment == .ready {
            snapshot.connection = .ready
        } else if operations.values.contains(where: {
            $0.tabID == tab.instanceID.uuidString && $0.key == key && $0.state == .preparing
        }) {
            snapshot.connection = .connecting
        } else if intentOn || failedOverseasPreparation
            || (boundUnavailable && (requiresOverseas || autoListed || executingTabs[tab.instanceID.uuidString] == key)) {
            snapshot.connection = .unavailable
        } else {
            snapshot.connection = .idle
        }
        snapshot.connectionStatus = AccessSiteProxyToggleModel.connectionStatus(snapshot.connection)
        snapshot.intentStatus = AccessSiteProxyToggleModel.intentStatus(
            intent: snapshot.intent,
            connection: snapshot.connection,
            attachment: attachment
        )
        if requiresOverseas, !intentOn {
            switch snapshot.connection {
            case .unavailable: snapshot.intentStatus = .overseasUnavailable
            case .idle: snapshot.intentStatus = .overseasOnNextOpen
            default: snapshot.intentStatus = .overseasProtected
            }
        } else if activeWebsiteRoute == .service, snapshot.intentStatus == .automaticConnected,
                  !(autoListed && executingTabs[tab.instanceID.uuidString] == key && tab.proxyRecoveryCommitted) {
            snapshot.intentStatus = .allowConnected
        }
        snapshot.attachment = attachment
        if boundUnavailable, intentOn || autoListed || executingTabs[tab.instanceID.uuidString] == key {
            // Auto-bound failures must still explain the broken proxy path when
            // manual intent is off (attachmentLine used to no-op on `.off`).
            snapshot.failureReason = AccessSiteProxyToggleModel.attachmentLine(
                for: .attachedUnavailable,
                intent: intentOn ? .allow : .off
            )
        }
        let listed = ruleGroups.groups(
            containing: host,
            scopeID: key.scopeID,
            isPrivate: key.isPrivate
        )
        snapshot.autoRecoveryEnabled = !listed.isEmpty
        snapshot.autoRecoveryLine = autoRecoveryLine(for: tab, host: host, listed: listed)
        snapshot.showsDebugSiteGroupDetails = showsDebugSiteGroupDetails
        if showsDebugSiteGroupDetails {
            snapshot.debugMemberHosts = listed.first?.memberHosts.map(\.rawValue) ?? []
            let tabID = tab.instanceID.uuidString
            if probeSiteHosts[tabID] == host {
                snapshot.probeSuggestionLines = probeLines[tabID] ?? []
            } else {
                snapshot.probeSuggestionLines = []
            }
            snapshot.probeBusy = probeBusyTabs.contains(tabID)
                && (probeSiteHosts[tabID] == nil || probeSiteHosts[tabID] == host)
        }
        if forLocationControl {
            let requested = protectedSites.contains(key)
            snapshot.toggleOn = requested
            snapshot.toggleEnabled = requested || (BrowserTab.supportsSiteLocationPrivacy && offersLocationService
                && AccessLocalSite.classify(host.rawValue) == nil)
            snapshot.locationBlockingActive = requested && tab.hasCommittedLocationProtection
                && tab.liveCommittedDocumentURL.flatMap(Self.httpHost) == host
            snapshot.locationProtected = snapshot.locationBlockingActive && readyWebsiteEndpoint(for: key) != nil
                && ownsHostStore(tab: tab, key: key)
            if !snapshot.toggleEnabled || !BrowserTab.supportsSiteLocationPrivacy {
                snapshot.locationStatus = "位置保护不可用"
            } else if snapshot.locationProtected {
                snapshot.locationStatus = "已隐藏 IP 位置并阻止网页定位"
            } else if requested {
                if tab.loadingError != nil || attachment == .attachedUnavailable {
                    snapshot.locationStatus = "位置保护已中断"
                } else {
                    snapshot.locationStatus = "位置保护尚未就绪"
                }
            } else {
                snapshot.locationStatus = "未启用"
            }
        }
        return snapshot
    }

    /// Preflight body-less writes before touching the registry or releasing the live document.
    func wouldSwitchStore(tab: BrowserTab, url: URL) -> Bool {
        guard hasValidRouteOwner(for: tab) else { return false }
        guard let host = Self.httpHost(url) else { return tab.boundHostName != nil }
        let key = AccessHostStoreKey(scopeID: tab.browsingScopeID, host: host, isPrivate: tab.profile.isPrivate)
        let bound = tab.boundHostName == host.rawValue
        let route = websiteRoute(tab: tab, url: url, key: key)
        let intent = navigationIntent(tab: tab, key: key, route: route)
        if bound {
            return intent != .on
        }
        if tab.boundHostName != nil { return true }
        return intent == .on
    }

    func dataStoreForMainFrame(tab: BrowserTab, url: URL) -> WKWebsiteDataStore? {
        guard !tab.isDisposed, hasValidRouteOwner(for: tab) else { return nil }
        let bound = tab.boundHostName.flatMap { try? AccessSiteHost($0) }
        let tabID = tab.instanceID.uuidString
        guard let host = Self.httpHost(url) else {
            if let bound, let release = registry.retainRetiringDocument(scopeID: tab.browsingScopeID,
                host: bound, isPrivate: tab.profile.isPrivate) {
                tab.afterCurrentDocumentBecomesInert(release)
            }
            registry.unbind(tabID)
            websiteBindings.removeValue(forKey: tabID)
            landingBindings.removeValue(forKey: tabID)
            return nil
        }
        let key = AccessHostStoreKey(
            scopeID: tab.browsingScopeID,
            host: host,
            isPrivate: tab.profile.isPrivate
        )
        let route = websiteRoute(tab: tab, url: url, key: key)
        guard route != .indeterminate else { return nil }
        let intent = navigationIntent(tab: tab, key: key, route: route)
        if route.isExactHostService, readyWebsiteEndpoint(for: key) == nil { return nil }
        if case .landing(let landing) = route {
            // Leave the displayed store alone until the destination owns a ready entry.
            guard let ready = readyLandingEndpoint(landing, tab: tab),
                  ready == endpoint(for: key) || retainLandingEndpoint(ready, for: key) else { return nil }
            if accelerationAllowed(for: key), !defaultProtectedHosts.contains(key) {
                websiteOnlyEndpoints.insert(key)
            }
        } else if route != .service || bound != host || landingRoute(tab: tab, url: url, destination: key) == nil {
            tab.clearProxyLanding()
            landingBindings.removeValue(forKey: tabID)
        }
        if let bound, bound != host || intent != .on,
           let release = registry.retainRetiringDocument(scopeID: key.scopeID, host: bound, isPrivate: key.isPrivate) {
            tab.afterCurrentDocumentBecomesInert(release)
        }
        // Store selection can attach a new tab to an existing host store.
        let previousLegacyStore = route.requiredPreparation == nil ? nil : legacyStoreBinding(tab: tab, key: key)
        let store = registry.storeForTab(
            tabID: tabID,
            scopeID: tab.browsingScopeID,
            isPrivate: tab.profile.isPrivate,
            targetHost: host,
            boundHost: bound,
            intent: intent
        )
        if let store {
            if case .landing(let landing) = route { landingBindings[tabID] = landing }
            switch route {
            case .service, .overseas, .landing:
                if accelerationAllowed(for: key) {
                    let reusesLegacy = store === previousLegacyStore
                    let grant = boundOverseasGrant(route, destination: url)
                    websiteBindings[tabID] = reusesLegacy && grant == nil ? nil
                        : WebsiteBinding(key: key, overseasGrant: grant, reusesLegacyStore: reusesLegacy)
                }
            case .legacy:
                let grant = accelerationAllowed(for: key) ? boundOverseasGrant(route, destination: url) : nil
                websiteBindings[tabID] = grant.map { WebsiteBinding(key: key, overseasGrant: $0, reusesLegacyStore: true) }
            default:
                websiteBindings.removeValue(forKey: tabID)
            }
            if route == .legacy, usesDefaultRoute(key), !websiteOnlyEndpoints.contains(key),
               endpoint(for: key)?.state == .ready {
                defaultProtectedHosts.insert(key)
            }
        } else {
            websiteBindings.removeValue(forKey: tabID)
            landingBindings.removeValue(forKey: tabID)
        }
        return store
    }

    func mainFrameRouteApproved(tab: BrowserTab, url: URL, sequence: UInt64) {
        foregroundNavigationChanged(tab: tab)
        let id = tab.instanceID.uuidString
        guard let binding = websiteBindings[id], binding.key.host == Self.httpHost(url),
              let grant = binding.overseasGrant, ownsHostStore(tab: tab, key: binding.key) else {
            approvedOverseasGrants.removeValue(forKey: id)
            return
        }
        approvedOverseasGrants[id] = OverseasNavigationGrant(destination: url, sequence: sequence,
            key: binding.key, store: ObjectIdentifier(tab.websiteDataStore), grant: grant)
    }

    func mainFrameRouteCommitted(tab: BrowserTab, url: URL, sequence: UInt64) {
        let id = tab.instanceID.uuidString
        // Subresources retain the committed document's store. The next top-level
        // request has to qualify under its own authorization.
        finishOneShotRecovery(tab: tab, operationID: tab.activeRecoveryOperationID)
        let previous = committedOverseasGrants.removeValue(forKey: id)
        if let receipt = approvedOverseasGrants[id], receipt.sequence == sequence {
            approvedOverseasGrants.removeValue(forKey: id)
            if receipt.destination == url, receipt.store == ObjectIdentifier(tab.websiteDataStore),
               ownsHostStore(tab: tab, key: receipt.key) {
                committedOverseasGrants[id] = receipt
            }
        }
        if previous != nil || committedOverseasGrants[id] != nil || tab.hasCommittedLocationProtection { revision &+= 1 }
        foregroundNavigationChanged(tab: tab)
    }

    /// A landing store owns its entry independently of the idle redirect source.
    func retainLandingEndpoint(_ endpoint: AccessManagedProxyEndpoint, for key: AccessHostStoreKey) -> Bool {
        guard endpoint.state == .ready, endpoint.hasAdmittedBinding else { return false }
        if let current = registry.endpoint(scopeID: key.scopeID, host: key.host, isPrivate: key.isPrivate),
           current.generation > endpoint.generation { return false }
        return publisher.retain(endpoint, for: key) {
            registry.setEndpoint(endpoint, scopeID: key.scopeID, host: key.host, isPrivate: key.isPrivate)
        }
    }

    @discardableResult
    func setAutoRecoveryEnabled(
        _ enabled: Bool,
        for tab: BrowserTab,
        members: [AccessSiteHost] = []
    ) -> AccessAutoRecoveryChange {
        guard tab.hostCoordinator === self, !tab.isDisposed, let host = host(for: tab) else {
            return .rejected(.noTrustedHost)
        }
        let scopeID = tab.browsingScopeID
        let isPrivate = tab.profile.isPrivate
        if !enabled {
            if let own = ruleGroups.group(primaryHost: host, scopeID: scopeID, isPrivate: isPrivate) {
                revokeGroup(own)
            } else {
                for group in ruleGroups.groups(containing: host, scopeID: scopeID, isPrivate: isPrivate) {
                    _ = removeMember(host, from: group)
                }
            }
            // Auto-recovery off must not revoke an independently armed manual proxy.
            revision &+= 1
            return .revoked
        }
        let prior = ruleGroups.group(primaryHost: host, scopeID: scopeID, isPrivate: isPrivate)
        switch publishGroup(
            scopeID: scopeID,
            isPrivate: isPrivate,
            primary: host,
            members: members,
            prior: prior
        ) {
        case .rejected(let reason):
            return .rejected(reason)
        case .armed(let group):
            revision &+= 1
            guard tab.loadingErrorAllowsProxyRetry,
                  let failure = tab.lastMainFrameFailure,
                  let failedHost = Self.httpHost(failure.url),
                  group.contains(failedHost),
                  let operationID = beginPrepare(
                    for: tab,
                    key: AccessHostStoreKey(scopeID: scopeID, host: failedHost, isPrivate: isPrivate),
                    failure: failure,
                    trigger: .userToggle,
                    authorization: AccessAutoRecoveryGrant(groupID: group.groupID, generation: group.generation)
                  )
            else {
                return .armed(group)
            }
            return .recovering(operationID)
        case .recovering, .revoked, .unchanged:
            return .unchanged
        }
    }

    @discardableResult
    func appendAutoRecoveryMember(_ member: AccessSiteHost, for tab: BrowserTab) -> AccessAutoRecoveryChange {
        guard tab.hostCoordinator === self, !tab.isDisposed, let host = host(for: tab) else {
            return .rejected(.noTrustedHost)
        }
        guard let prior = ruleGroups.group(
            primaryHost: host,
            scopeID: tab.browsingScopeID,
            isPrivate: tab.profile.isPrivate
        ) else {
            return .rejected(.noTrustedHost)
        }
        let change = publishGroup(
            scopeID: prior.scopeID,
            isPrivate: prior.isPrivate,
            primary: prior.primaryHost,
            members: prior.memberHosts + [member],
            prior: prior
        )
        if case .armed = change { revision &+= 1 }
        return change
    }

    /// Keeps a previously published group, including one that is too wide for the current channel.
    func preserveAutoRecoveryGroup(_ group: AccessSiteRuleGroup) {
        _ = ruleGroups.publish(group)
        revision &+= 1
    }

    func autoRecoveryGroups(for tab: BrowserTab) -> [AccessSiteRuleGroup] {
        guard tab.hostCoordinator === self, !tab.isDisposed, let host = host(for: tab) else { return [] }
        return ruleGroups.groups(
            containing: host,
            scopeID: tab.browsingScopeID,
            isPrivate: tab.profile.isPrivate
        )
    }

    /// DEV/Alpha suggestion only. Does not prepare an entry, open a store, or run during navigation.
    func suggestProbe(
        candidates: [AccessSiteHost],
        scopeID: String? = nil,
        isPrivate: Bool? = nil
    ) -> AccessSiteProbePlan? {
        probeInvocationCount += 1
        // Keep every candidate in the plan; per-request recheck (scoped) decides skips.
        // Do not leak another browsing scope's proxy arm into this suggestion set.
        _ = scopeID
        _ = isPrivate
        return AccessSiteProbePlan.make(
            candidates: candidates,
            alreadyRequiringProxy: [],
            channel: releaseChannel
        )
    }

    /// DEV/Alpha manual probe. Suggestions only; does not publish groups or prepare entries.
    @discardableResult
    func runProbe(for tab: BrowserTab, candidates: [AccessSiteHost]? = nil) -> Bool {
        guard !tab.isDisposed, tab.hostCoordinator === self, showsDebugSiteGroupDetails else { return false }
        let tabID = tab.instanceID.uuidString
        let currentHost = host(for: tab)
        if probeBusyTabs.contains(tabID) {
            // Busy only blocks another probe of the same site. A new host may start.
            if probeSiteHosts[tabID] == nil || probeSiteHosts[tabID] == currentHost {
                return false
            }
            probeTasks[tabID]?.cancel()
            probeBusyTabs.remove(tabID)
        }
        let groups = autoRecoveryGroups(for: tab)
        let plannedCandidates: [AccessSiteHost]
        if let candidates, !candidates.isEmpty {
            plannedCandidates = candidates
        } else if let members = groups.first?.memberHosts, !members.isEmpty {
            plannedCandidates = members
        } else if let host = host(for: tab) {
            plannedCandidates = [host]
        } else {
            return false
        }
        let scopeID = tab.browsingScopeID
        let isPrivate = tab.profile.isPrivate
        guard let plan = suggestProbe(
            candidates: plannedCandidates,
            scopeID: scopeID,
            isPrivate: isPrivate
        ) else { return false }
        probeBusyTabs.insert(tabID)
        let generation = (probeGenerations[tabID] ?? 0) + 1
        probeGenerations[tabID] = generation
        let siteHost = host(for: tab)
        probeLines[tabID] = nil
        probeSiteHosts[tabID] = siteHost
        revision &+= 1
        let runner = probeRunner
        probeTasks[tabID]?.cancel()
        probeTasks[tabID] = Task { @MainActor [weak self] in
            guard let self else { return }
            let report = await runner.run(
                plan: plan,
                alreadyRequiringProxy: [],
                requiresProxy: { [weak self] host in
                    await MainActor.run {
                        // 任务已撤销或窗口已换站时，也禁止探测器走直连。
                        guard let self, self.probeGenerations[tabID] == generation, !tab.isDisposed,
                              tab.hostCoordinator === self, tab.browsingScopeID == scopeID,
                              self.host(for: tab) == siteHost else { return true }
                        return self.hostRequiresProxy(host, scopeID: scopeID, isPrivate: isPrivate)
                    }
                }
            )
            guard !Task.isCancelled else { return }
            guard self.probeGenerations[tabID] == generation else { return }
            if tab.isDisposed || tab.hostCoordinator !== self || tab.browsingScopeID != scopeID
                || self.host(for: tab) != siteHost {
                // 探测结果只属于发起时的标签、站点及代理会话。
                self.probeLines[tabID] = nil
                self.probeSiteHosts[tabID] = nil
            } else {
                self.probeLines[tabID] = report.suggestionLines { AegisLocalization.additional(String.LocalizationValue($0)) }
                if let siteHost {
                    self.probeSiteHosts[tabID] = siteHost
                }
            }
            self.probeBusyTabs.remove(tabID)
            self.probeTasks[tabID] = nil
            self.revision &+= 1
        }
        return true
    }

    private func hostRequiresProxy(
        _ host: AccessSiteHost,
        scopeID: String,
        isPrivate: Bool
    ) -> Bool {
        let key = AccessHostStoreKey(scopeID: scopeID, host: host, isPrivate: isPrivate)
        if protectedSites.contains(key) { return true }
        if let choice = websiteChoice(for: key) { return choice == .service }
        if accelerationAllowed(for: key), intents[key] != .off, !explicitDirect.contains(key),
           let url = URL(string: "https://\(host.rawValue)/"),
           overseasRoute(url).match != .original || (websiteAccelerationMode == .smart && smartMatch(url) == .managed) { return true }
        if BrowserSession.openTabs().contains(where: {
            $0.hostCoordinator === self && !$0.isDisposed && $0.browsingScopeID == scopeID && $0.profile.isPrivate == isPrivate &&
                $0.boundHostName == host.rawValue && $0.proxyLandingParent != nil
        }) { return true }
        if websitePrivacyEnabled(for: key) { return true }
        if executing.contains(key) { return true }
        if executingTabs.values.contains(key) { return true }
        return operations.values.contains {
            $0.key == key && ($0.state == .preparing || $0.state == .sent)
        }
    }

    private func cancelProbes(scopeID: String? = nil, isPrivate: Bool? = nil, tabID: String? = nil) {
        if let tabID {
            probeTasks[tabID]?.cancel()
            probeTasks[tabID] = nil
            probeBusyTabs.remove(tabID)
            probeLines[tabID] = nil
            probeSiteHosts[tabID] = nil
            probeGenerations[tabID, default: 0] += 1
            return
        }
        let open = Dictionary(uniqueKeysWithValues: BrowserSession.openTabs().map { ($0.instanceID.uuidString, $0) })
        for id in Array(probeBusyTabs) + Array(probeTasks.keys) + Array(probeLines.keys) {
            if let tab = open[id] {
                if let scopeID, tab.browsingScopeID != scopeID { continue }
                if let isPrivate, tab.profile.isPrivate != isPrivate { continue }
            } else if scopeID != nil || isPrivate != nil {
                // Closed tab results still clear when ending a private scope.
                if isPrivate != true { continue }
            }
            probeTasks[id]?.cancel()
            probeTasks[id] = nil
            probeBusyTabs.remove(id)
            probeLines[id] = nil
            probeSiteHosts[id] = nil
            probeGenerations[id, default: 0] += 1
        }
    }

    var showsDebugSiteGroupDetails: Bool {
        releaseChannel == .dev || releaseChannel == .alpha
    }

    func mainFrameFailed(tab: BrowserTab, failure: BrowserMainFrameFailure, error: NSError) {
        guard !tab.isDisposed, hasValidRouteOwner(for: tab) else { return }
        finishOneShotRecovery(tab: tab, operationID: failure.recoveryOperationID)
        guard BrowserNavigationFailure.isRecoverableNetworkFailure(error) else { return }
        guard failure.recoveryOperationID == nil else { return }
        guard !failure.hasReplayableBody else { return }
        guard let host = Self.httpHost(failure.url) else { return }
        let method = failure.method.uppercased()
        guard method == "GET" || method == "HEAD" else { return }
        let key = AccessHostStoreKey(
            scopeID: tab.browsingScopeID,
            host: host,
            isPrivate: tab.profile.isPrivate
        )
        // Consumed / in-flight / finished tickets for the same failure must not re-arm.
        guard websiteChoice(for: key) != .original, !explicitDirect.contains(key) else { return }
        let route = websiteRoute(tab: tab, url: failure.url, key: key)
        if route.requiredPreparation != nil { return }
        if operations.values.contains(where: {
            $0.tabID == tab.instanceID.uuidString && $0.failureID == failure.failureID
        }) {
            return
        }
        if operations.values.contains(where: {
            $0.tabID == tab.instanceID.uuidString
                && $0.navigationID == failure.navigationID
                && ($0.state == .preparing || $0.state == .sent || $0.state == .completed)
        }) {
            return
        }
        let operationID = UUID()
        var ticket = AccessNavigationRetryTicket(
            tabID: tab.instanceID.uuidString,
            scopeID: tab.browsingScopeID,
            navigationID: failure.navigationID,
            host: host,
            url: failure.url,
            method: method,
            hasReplayableBody: failure.hasReplayableBody,
            switchGeneration: registry.switchGeneration,
            failureID: failure.failureID,
            operationID: operationID,
            trigger: .automatic
        )
        let ready = registry.endpoint(
            scopeID: key.scopeID,
            host: key.host,
            isPrivate: key.isPrivate
        )?.state == .ready && intents[key] == .on
        let decision = AccessNavigationRetryPolicy.evaluate(
            ticket: ticket,
            currentTabID: tab.instanceID.uuidString,
            currentNavigationID: failure.navigationID,
            currentSwitchGeneration: registry.switchGeneration,
            endpointReady: ready,
            currentFailureID: failure.failureID
        )
        guard decision == .consumeAndRetry else {
            if let group = executableGroup(containing: key) {
                _ = beginPrepare(
                    for: tab,
                    key: key,
                    failure: failure,
                    trigger: .automatic,
                    authorization: AccessAutoRecoveryGrant(groupID: group.groupID, generation: group.generation)
                )
                return
            }
            guard route != .original else { return }
            operations[operationID] = RecoveryOperation(
                id: operationID,
                key: key,
                hostRevision: hostRevisions[key] ?? 0,
                tabID: tab.instanceID.uuidString,
                failureID: failure.failureID,
                navigationID: failure.navigationID,
                deadline: clock.now,
                state: .failed,
                ticket: ticket,
                authorization: nil
            )
            return
        }
        ticket = AccessNavigationRetryPolicy.consume(ticket)
        operations[operationID] = RecoveryOperation(
            id: operationID,
            key: key,
            hostRevision: hostRevisions[key] ?? 0,
            tabID: tab.instanceID.uuidString,
            failureID: failure.failureID,
            navigationID: failure.navigationID,
            deadline: clock.now,
            state: .sent,
            ticket: ticket,
            authorization: nil
        )
        phases[tab.instanceID.uuidString] = .sent
        send(ticket, to: tab)
    }

    enum FailureProxyRetry: Equatable {
        case unavailable
        case optional
        case required
    }

    func failureProxyRetry(for tab: BrowserTab) -> FailureProxyRetry {
        guard let (failure, key) = failedProxyTarget(for: tab),
              let route = manualProxyRoute(tab: tab, url: failure.url, key: key) else { return .unavailable }
        if navigationIntent(tab: tab, key: key, route: route) == .on { return .required }
        return offersLocationService ? .optional : .unavailable
    }

    @discardableResult
    func retryViaProxy(tab: BrowserTab) -> UUID? {
        startRecovery(tab: tab, trigger: .userRetry)
    }

    enum PendingAddressProxyState: Equatable {
        case unavailable
        case available
        case preparing
    }

    func pendingAddressProxyState(tab: BrowserTab, pending: BrowserPendingAddressNavigation) -> PendingAddressProxyState {
        if tab.isWaitingForRoutePolicy, tab.matchesPendingAddressNavigation(pending) { return .preparing }
        return switch pendingAddressProxyAction(tab: tab, pending: pending) {
        case .prepare: .available
        case .reuse: .preparing
        case nil: .unavailable
        }
    }

    func isPreparingAddressProxy(tab: BrowserTab) -> Bool {
        guard let pending = tab.pendingAddressNavigation else { return false }
        return pendingAddressProxyState(tab: tab, pending: pending) == .preparing
    }

    /// A visible address choice authorizes only this safe, still-pending target.
    /// No failed-navigation ticket or trusted committed host is synthesized.
    @discardableResult
    func openPendingAddressViaProxy(tab: BrowserTab, pending: BrowserPendingAddressNavigation) -> UUID? {
        switch pendingAddressProxyAction(tab: tab, pending: pending) {
        case .reuse(let operationID):
            return operationID
        case .prepare(let key, let preparation):
            guard tab.ensureProxyHold(pending) else { return nil }
            return beginPrepare(for: tab, key: key, failure: nil, trigger: .userRetry, addressNavigation: pending,
                                routePreparation: preparation)
        case nil:
            return nil
        }
    }

    private enum PendingAddressProxyAction {
        case prepare(AccessHostStoreKey, RoutePreparation?)
        case reuse(UUID)
    }

    private func pendingAddressProxyAction(tab: BrowserTab, pending: BrowserPendingAddressNavigation) -> PendingAddressProxyAction? {
        guard tab.hostCoordinator === self, !tab.isWaitingForRoutePolicy, tab.matchesPendingAddressNavigation(pending),
              let host = Self.httpHost(pending.url) else { return nil }
        let key = AccessHostStoreKey(scopeID: tab.browsingScopeID, host: host, isPrivate: tab.profile.isPrivate)
        let tabID = tab.instanceID.uuidString
        // An authorized hold can already be preparing a safe HEAD or a required route.
        if let existing = operations.values.first(where: {
            $0.tabID == tabID && $0.addressNavigation == pending && $0.state == .preparing
        }) {
            guard existing.key == key, existing.hostRevision == (hostRevisions[key] ?? 0),
                  clock.now < existing.deadline, authorizationStillValid(existing, tab: tab) else { return nil }
            return .reuse(existing.id)
        }
        guard offersLocationService, tab.safeRouteReloadRequest?.httpMethod == "GET",
              let route = manualProxyRoute(tab: tab, url: pending.url, key: key) else { return nil }
        return .prepare(key, route.requiredPreparation)
    }

    private func failedProxyTarget(for tab: BrowserTab) -> (BrowserMainFrameFailure, AccessHostStoreKey)? {
        guard tab.hostCoordinator === self, !tab.isLoading, tab.loadingErrorAllowsProxyRetry,
              let failure = tab.lastMainFrameFailure, let request = tab.safeRouteReloadRequest,
              request.url == failure.url, request.httpMethod == failure.method,
              let host = Self.httpHost(failure.url) else { return nil }
        let key = AccessHostStoreKey(
            scopeID: tab.browsingScopeID,
            host: host,
            isPrivate: tab.profile.isPrivate
        )
        return (failure, key)
    }

    private func manualProxyRoute(tab: BrowserTab, url: URL, key: AccessHostStoreKey, useCurrentRegion: Bool = false) -> WebsiteRoute? {
        // A Smart-mode miss can still opt into location privacy. An exact original choice takes precedence.
        guard hasValidRouteOwner(for: tab), websiteChoice(for: key) != .original else { return nil }
        let route = websiteRoute(tab: tab, url: url, key: key, useCurrentRegion: useCurrentRegion)
        // An inherited landing can retry or resume only through an authorized route.
        guard route != .indeterminate, route.requiredPreparation != nil || tab.parentForProxyLanding(url) == nil else { return nil }
        return route
    }

    private func startRecovery(tab: BrowserTab, trigger: AccessNavigationRetryTrigger) -> UUID? {
        guard let (failure, key) = failedProxyTarget(for: tab) else { return nil }
        return beginPrepare(for: tab, key: key, failure: failure, trigger: trigger)
    }

    func retryReadyTabs(operationID: UUID) {
        guard var operation = operations[operationID], operation.state == .preparing || operation.state == .sent else { return }
        guard var ticket = operation.ticket else { return }
        guard let tab = tabOwning(operation) else { return }
        guard let failure = tab.lastMainFrameFailure, failure.failureID == ticket.failureID else { return }
        guard failure.navigationID == ticket.navigationID else { return }
        guard hostRevisions[operation.key] ?? 0 == operation.hostRevision else { return }
        guard authorizationStillValid(operation, tab: tab) else { return }
        let ready = if operation.oneShot || operation.routePreparation?.isWebsite == true {
            readyWebsiteEndpoint(for: operation.key) != nil
        } else {
            endpoint(for: operation.key)?.state == .ready
        }
        let decision = AccessNavigationRetryPolicy.evaluate(
            ticket: ticket,
            currentTabID: tab.instanceID.uuidString,
            currentNavigationID: failure.navigationID,
            currentSwitchGeneration: registry.switchGeneration,
            endpointReady: ready,
            currentFailureID: failure.failureID
        )
        guard decision == .consumeAndRetry else { return }
        ticket = AccessNavigationRetryPolicy.consume(ticket)
        operation.ticket = ticket
        operation.state = .sent
        operations[operationID] = operation
        timeoutTasks.removeValue(forKey: operationID)?.cancel()
        if operation.authorization != nil || intents[operation.key] == .on {
            executing.insert(operation.key)
            executingTabs[operation.tabID] = operation.key
        }
        phases[operation.tabID] = .sent
        send(ticket, to: tab)
        publisher.cancel(operationID: operationID)
    }

    func pendingRecoveryInvalidated(tab: BrowserTab) {
        let tabID = tab.instanceID.uuidString
        let affectedKeys = Set(operations.values.filter { $0.tabID == tabID }.map(\.key))
        for (id, operation) in operations where operation.tabID == tabID {
            operations.removeValue(forKey: id)
            timeoutTasks.removeValue(forKey: id)?.cancel()
            publisher.cancel(operationID: id)
        }
        for key in affectedKeys { releaseUnstoredConsumerIfUnused(key) }
        tab.invalidateDeferredDocumentLoad()
        // 新窗口构造首个标签时也走到这里。没有待恢复状态就不触发界面更新。
        let clearsPhase = phases[tabID] == .preparing || phases[tabID] == .sent
        guard clearsPhase || !affectedKeys.isEmpty else { return }
        if clearsPhase { phases[tabID] = nil }
        revision &+= 1
    }

    private func releaseUnstoredConsumerIfUnused(_ key: AccessHostStoreKey) {
        guard registry.store(scopeID: key.scopeID, host: key.host, isPrivate: key.isPrivate) == nil,
              !operations.values.contains(where: { $0.key == key && ($0.state == .preparing || $0.state == .sent) })
        else { return }
        registry.removeUnstoredEndpoint(for: key)
        websiteOnlyEndpoints.remove(key)
        publisher.release(for: key)
    }

    func tabClosed(_ tab: BrowserTab) {
        pendingRecoveryInvalidated(tab: tab)
        registry.unbind(tab.instanceID.uuidString)
        executingTabs.removeValue(forKey: tab.instanceID.uuidString)
        websiteBindings.removeValue(forKey: tab.instanceID.uuidString)
        approvedOverseasGrants.removeValue(forKey: tab.instanceID.uuidString)
        committedOverseasGrants.removeValue(forKey: tab.instanceID.uuidString)
        landingBindings.removeValue(forKey: tab.instanceID.uuidString)
        cancelProbes(tabID: tab.instanceID.uuidString)
        phases.removeValue(forKey: tab.instanceID.uuidString)
        probeGenerations.removeValue(forKey: tab.instanceID.uuidString)
    }

    func willRestoreOriginalStore(tab: BrowserTab) {
        guard let finish = registry.detachTab(tab.instanceID.uuidString, from: tab.websiteDataStore)
        else { return }
        tab.afterCurrentDocumentBecomesInert(finish)
    }

    func ordinaryHostStores() -> [WKWebsiteDataStore] {
        registry.ordinaryStores()
    }

    func endPrivateSession(scopeID: String) {
        func belongsToSession(_ key: AccessHostStoreKey) -> Bool { key.isPrivate && key.scopeID == scopeID }
        protectedSites = protectedSites.filter { !belongsToSession($0) }
        websiteOnlyEndpoints = websiteOnlyEndpoints.filter { !belongsToSession($0) }
        defaultProtectedHosts = defaultProtectedHosts.filter { !belongsToSession($0) }
        websiteBindings = websiteBindings.filter { !belongsToSession($0.value.key) }
        landingBindings = landingBindings.filter { !belongsToSession($0.value.parent) && !belongsToSession($0.value.destination) }
        approvedOverseasGrants = approvedOverseasGrants.filter { !belongsToSession($0.value.key) }
        committedOverseasGrants = committedOverseasGrants.filter { !belongsToSession($0.value.key) }
        for group in ruleGroups.revokeAll(scopeID: scopeID, isPrivate: true) {
            invalidateOperations(groupID: group.groupID)
        }
        executing = executing.filter { !($0.isPrivate && $0.scopeID == scopeID) }
        executingTabs = executingTabs.filter { !($0.value.isPrivate && $0.value.scopeID == scopeID) }
        for key in hostRevisions.keys where key.isPrivate && key.scopeID == scopeID {
            hostRevisions[key, default: 0] += 1
        }
        // Release every private consumer for this scope, including already-sent ones.
        var releasedKeys = Set<AccessHostStoreKey>()
        for (id, operation) in operations where operation.key.isPrivate && operation.key.scopeID == scopeID {
            if operation.state == .preparing || operation.state == .sent {
                var cancelled = operation
                cancelled.state = .cancelled
                operations[id] = cancelled
                publisher.cancel(operationID: id)
            }
            if releasedKeys.insert(operation.key).inserted {
                publisher.release(for: operation.key)
            }
            executingTabs.removeValue(forKey: operation.tabID)
            if let tab = tabOwning(operation) {
                tab.invalidateDeferredDocumentLoad()
            }
        }
        cancelProbes(scopeID: scopeID, isPrivate: true)
        registry.endPrivateSession(scopeID: scopeID)
        intents = intents.filter { !($0.key.isPrivate && $0.key.scopeID == scopeID) }
        explicitDirect = explicitDirect.filter { !($0.isPrivate && $0.scopeID == scopeID) }
        for (id, operation) in operations where operation.key.isPrivate && operation.key.scopeID == scopeID {
            operations.removeValue(forKey: id)
            timeoutTasks.removeValue(forKey: id)?.cancel()
            phases.removeValue(forKey: operation.tabID)
        }
        hostRevisions = hostRevisions.filter { !($0.key.isPrivate && $0.key.scopeID == scopeID) }
        revision &+= 1
    }

    private func beginPrepare(
        for tab: BrowserTab,
        key: AccessHostStoreKey,
        failure: BrowserMainFrameFailure?,
        trigger: AccessNavigationRetryTrigger,
        authorization: AccessAutoRecoveryGrant? = nil,
        addressNavigation: BrowserPendingAddressNavigation? = nil,
        routePreparation: RoutePreparation? = nil
    ) -> UUID? {
        guard !tab.isDisposed, hasValidRouteOwner(for: tab) else { return nil }
        let method = (failure?.method ?? "GET").uppercased()
        let preparation: RoutePreparation?
        if let failure {
            guard !failure.hasReplayableBody, method == "GET" || method == "HEAD",
                  let route = manualProxyRoute(tab: tab, url: failure.url, key: key) else { return nil }
            if let existing = operations.values.first(where: {
                $0.tabID == tab.instanceID.uuidString && $0.failureID == failure.failureID && $0.state == .preparing
            }) { return existing.id }
            preparation = route.requiredPreparation
        } else {
            guard websiteChoice(for: key) != .original else { return nil }
            preparation = routePreparation
        }
        for (id, operation) in operations where operation.tabID == tab.instanceID.uuidString && operation.state != .preparing {
            operations.removeValue(forKey: id)
            timeoutTasks.removeValue(forKey: id)?.cancel()
        }
        let operationID = UUID()
        let deadline = clock.now + prepareBudget
        let oneShot = trigger == .userRetry && failure != nil && authorization == nil && preparation == nil && intents[key] != .on
        if !oneShot, addressNavigation == nil, authorization == nil, preparation == nil, intents[key] != .on {
            setProxyEnabled(true, host: key.host, scopeID: key.scopeID, isPrivate: key.isPrivate)
        }
        var ticket: AccessNavigationRetryTicket?
        if let failure {
            ticket = AccessNavigationRetryTicket(
                tabID: tab.instanceID.uuidString,
                scopeID: key.scopeID,
                navigationID: failure.navigationID,
                host: key.host,
                url: failure.url,
                method: method,
                hasReplayableBody: failure.hasReplayableBody,
                switchGeneration: registry.switchGeneration,
                failureID: failure.failureID,
                operationID: operationID,
                trigger: trigger
            )
        }
        operations[operationID] = RecoveryOperation(
            id: operationID,
            key: key,
            hostRevision: hostRevisions[key] ?? 0,
            tabID: tab.instanceID.uuidString,
            failureID: failure?.failureID,
            navigationID: failure?.navigationID,
            deadline: deadline,
            state: .preparing,
            ticket: ticket,
            authorization: authorization,
            addressNavigation: addressNavigation,
            routePreparation: preparation,
            oneShot: oneShot,
            policyEpoch: accelerationAllowed(for: key) ? policyEpoch : nil
        )
        phases[tab.instanceID.uuidString] = .preparing
        armTimeout(operationID: operationID, deadline: deadline)
        tab.afterProxyHoldDocumentStops { [weak self] in
            guard let self else { return }
            let publisher = self.publisher
            Task { @MainActor [weak self] in
                // A synchronous Stop/Off may run before this task gets its first turn.
                guard let operation = self?.operations[operationID], operation.state == .preparing else { return }
                if case .website? = operation.routePreparation, self?.tabOwning(operation) == nil {
                    self?.fail(operationID, reason: AegisLocalization.additional("这次准备已经失效"))
                    return
                }
                // Cancellation or owner teardown can race the awaited preparation.
                // The task must remove its own waiter even when no operation survives.
                defer { publisher.cancel(operationID: operationID) }
                do {
                    let result = try await publisher.prepare(
                        AccessProxyEntryPrepareRequest(operationID: operationID, deadline: deadline)
                    )
                    self?.finishPrepare(operationID, result: result)
                } catch {
                    self?.fail(operationID, reason: (error as? AccessSiteSessionError)?.readableMessage ?? AegisLocalization.additional("代理没有就绪"))
                }
            }
        }
        revision &+= 1
        return operationID
    }

    private func finishPrepare(_ operationID: UUID, result: AccessProxyEntryPrepareResult) {
        guard var operation = operations[operationID], operation.state == .preparing else { return }
        guard clock.now < operation.deadline else {
            fail(operationID, reason: AegisLocalization.additional("代理在 15 秒内没有就绪"))
            return
        }
        guard hostRevisions[operation.key] ?? 0 == operation.hostRevision else {
            fail(operationID, reason: AegisLocalization.additional("这次准备已经失效"))
            return
        }
        guard let tab = tabOwning(operation), authorizationStillValid(operation, tab: tab) else {
            fail(operationID, reason: AegisLocalization.additional("这次准备已经失效"))
            return
        }
        if let pending = operation.addressNavigation, !tab.matchesPendingAddressNavigation(pending) {
            pendingRecoveryInvalidated(tab: tab)
            return
        }
        if let failureID = operation.failureID,
           (tab.lastMainFrameFailure?.failureID != failureID || tab.lastMainFrameFailure?.navigationID != operation.navigationID) {
            pendingRecoveryInvalidated(tab: tab)
            return
        }
        guard result.operationID == operationID,
              result.endpoint.generation >= (endpoint(for: operation.key)?.generation ?? 0),
              publisher.validateReady(result), retainLandingEndpoint(result.endpoint, for: operation.key) else {
            fail(operationID, reason: AegisLocalization.additional("代理入口还不能使用"))
            return
        }
        if operation.routePreparation?.isWebsite == true || operation.oneShot {
            if (operation.oneShot || accelerationAllowed(for: operation.key)), !defaultProtectedHosts.contains(operation.key) {
                websiteOnlyEndpoints.insert(operation.key)
            }
        } else {
            websiteOnlyEndpoints.remove(operation.key)
        }
        if let pending = operation.addressNavigation {
            if operation.routePreparation == nil {
                // A user-invoked legacy address action keeps its established behavior.
                setProxyEnabled(true, host: operation.key.host, scopeID: operation.key.scopeID, isPrivate: operation.key.isPrivate)
                executing.insert(operation.key)
                executingTabs[operation.tabID] = operation.key
            }
            operation.state = .sent
            operations[operationID] = operation
            timeoutTasks.removeValue(forKey: operationID)?.cancel()
            phases[operation.tabID] = .sent
            _ = tab.openPendingAddressViaProxy(pending, recoveryOperationID: operationID)
            publisher.cancel(operationID: operationID)
        } else if operation.ticket != nil {
            retryReadyTabs(operationID: operationID)
        } else {
            operation.state = .completed
            operations[operationID] = operation
            timeoutTasks.removeValue(forKey: operationID)?.cancel()
            phases[operation.tabID] = nil
            publisher.cancel(operationID: operationID)
        }
        revision &+= 1
    }

    private func armTimeout(operationID: UUID, deadline: Duration) {
        let clock = self.clock
        timeoutTasks[operationID] = Task { @MainActor [weak self] in
            do {
                try await clock.sleep(until: deadline)
            } catch {
                return
            }
            guard let self, self.operations[operationID]?.state == .preparing else { return }
            self.fail(operationID, reason: AegisLocalization.additional("代理在 15 秒内没有就绪"))
            self.publisher.cancel(operationID: operationID)
        }
    }

    private func tabOwning(_ operation: RecoveryOperation) -> BrowserTab? {
        BrowserSession.openTabs().first {
            $0.instanceID.uuidString == operation.tabID && $0.hostCoordinator === self && !$0.isDisposed
                && $0.browsingScopeID == operation.key.scopeID && $0.profile.isPrivate == operation.key.isPrivate
        }
    }

    private func fail(_ operationID: UUID, reason: String) {
        timeoutTasks.removeValue(forKey: operationID)?.cancel()
        guard var operation = operations[operationID], operation.state == .preparing else { return }
        operation.state = .failed
        operations[operationID] = operation
        phases[operation.tabID] = .failed
        lastRecoveryFailure = reason
        if let pending = operation.addressNavigation, let tab = tabOwning(operation) {
            if operation.automaticFirstVisit, authorizationStillValid(operation, tab: tab),
               tab.boundHostName != operation.key.host.rawValue {
                tab.continueWithoutDefaultRoute(pending)
            } else {
                tab.failPendingProxyNavigation(pending)
            }
        }
        publisher.cancel(operationID: operationID)
        releaseUnstoredConsumerIfUnused(operation.key)
        revision &+= 1
    }

    private func cancelOperations(for key: AccessHostStoreKey, preservingDefaultPreparation: Bool) {
        for (id, operation) in operations where operation.key == key && operation.state == .preparing {
            if preservingDefaultPreparation && operation.automaticFirstVisit {
                // Group revocation only invalidates requests authorized by that group.
                // A held first visit keeps its own deadline and navigation identity.
                operations[id]?.hostRevision = hostRevisions[key, default: 0]
                continue
            }
            var cancelled = operation
            cancelled.state = .cancelled
            operations[id] = cancelled
            timeoutTasks.removeValue(forKey: id)?.cancel()
            publisher.cancel(operationID: id)
            phases[operation.tabID] = nil
            if let pending = operation.addressNavigation, let tab = tabOwning(operation),
               tab.matchesPendingAddressNavigation(pending) {
                // The original navigation was retired by holdForProxy. Cancelling
                // its preparation and deadline must also settle that UI hold.
                tab.failPendingProxyNavigation(pending)
                phases[operation.tabID] = .failed
            }
        }
    }

    private func applySharedState(_ endpoint: AccessManagedProxyEndpoint) {
        guard endpoint.state == .failed else { return }
        for (key, current) in registry.endpointSnapshot where current.identity == endpoint.identity && current.generation == endpoint.generation {
            registry.setEndpoint(
                endpoint,
                scopeID: key.scopeID,
                host: key.host,
                isPrivate: key.isPrivate
            )
            // Auto-group hosts must leave the "opened" product line when the entry fails.
            for (tabID, phase) in phases where phase == .sent {
                if let tab = BrowserSession.openTabs().first(where: { $0.instanceID.uuidString == tabID }),
                   let host = host(for: tab),
                   host == key.host,
                   tab.browsingScopeID == key.scopeID,
                   tab.profile.isPrivate == key.isPrivate {
                    phases[tabID] = .failed
                }
            }
            lastRecoveryFailure = AccessAutoRecoveryCopy.unavailable
        }
        revision &+= 1
    }

    func retireManagedDocuments(identity: String, finish: @escaping @MainActor () -> Void) {
        if var endpoint = registry.endpointSnapshot.values.first(where: { $0.identity == identity && $0.state == .ready }) {
            endpoint.state = .failed
            applySharedState(endpoint)
        }
        let bound = registry.retireListener(identity: identity, finish: finish)
        let tabs = BrowserSession.openTabs()
        for (key, tabIDs) in bound {
            guard let store = registry.store(scopeID: key.scopeID, host: key.host, isPrivate: key.isPrivate) else { continue }
            for tab in tabs where tab.websiteDataStore === store && tabIDs.contains(tab.instanceID.uuidString) {
                let tabID = tab.instanceID.uuidString
                tab.retireFailedProxyDocument { [registry] in
                    registry.acknowledgeRetiredTab(tabID, key: key, identity: identity)
                }
            }
        }
    }

    private func publishGroup(
        scopeID: String,
        isPrivate: Bool,
        primary: AccessSiteHost,
        members: [AccessSiteHost],
        prior: AccessSiteRuleGroup?
    ) -> AccessAutoRecoveryChange {
        let generation = (prior?.generation ?? 0) + 1
        let built: AccessSiteRuleGroup
        do {
            built = try AccessSiteRuleGroup(
                scopeID: scopeID,
                isPrivate: isPrivate,
                primaryHost: primary,
                memberHosts: members,
                generation: generation,
                channel: releaseChannel
            )
        } catch AccessSiteRuleGroupError.tooManyMembers {
            return .rejected(.tooManyMembers)
        } catch {
            return .rejected(.noTrustedHost)
        }
        guard built.isExecutable(on: releaseChannel) else {
            return .rejected(.notExecutable)
        }
        switch ruleGroups.publish(built, expectedPriorGeneration: prior?.generation ?? 0) {
        case .published:
            return .armed(built)
        case .rejectedStale:
            return .rejected(.staleCatalog)
        }
    }

    private func removeMember(
        _ host: AccessSiteHost,
        from group: AccessSiteRuleGroup
    ) -> AccessAutoRecoveryChange {
        let remaining = group.memberHosts.filter { $0 != host && $0 != group.primaryHost }
        let change = publishGroup(
            scopeID: group.scopeID,
            isPrivate: group.isPrivate,
            primary: group.primaryHost,
            members: remaining,
            prior: group
        )
        let key = AccessHostStoreKey(scopeID: group.scopeID, host: host, isPrivate: group.isPrivate)
        withdrawGroupExecution(for: key)
        return change
    }

    private func revokeGroup(_ group: AccessSiteRuleGroup) {
        guard let removed = ruleGroups.remove(groupID: group.groupID) else { return }
        invalidateOperations(groupID: removed.groupID)
        for host in removed.memberHosts {
            let key = AccessHostStoreKey(scopeID: removed.scopeID, host: host, isPrivate: removed.isPrivate)
            withdrawGroupExecution(for: key)
        }
    }

    private func withdrawGroupExecution(for key: AccessHostStoreKey) {
        guard !groupStillLists(key) else { return }
        if !hasIndependentRoute(key) {
            releaseBinding(key, preservingDefaultPreparation: true)
        } else if intents[key] != .on {
            let clearExecution = {
                self.executing.remove(key)
                self.executingTabs = self.executingTabs.filter { $0.value != key }
                if self.accelerationAllowed(for: key), !self.defaultProtectedHosts.contains(key) {
                    self.websiteOnlyEndpoints.insert(key)
                    for tab in BrowserSession.openTabs() where tab.hostCoordinator === self
                        && self.ownsHostStore(tab: tab, key: key) {
                        self.websiteBindings[tab.instanceID.uuidString] = WebsiteBinding(key: key, overseasGrant: nil, reusesLegacyStore: false)
                    }
                }
            }
            if accelerationAllowed(for: key) {
                changeWebsitePolicy(.exact(key.host), clearExecution)
            } else {
                clearExecution()
            }
        }
    }

    private func invalidateOperations(groupID: UUID) {
        for (id, operation) in operations where operation.authorization?.groupID == groupID {
            let priorState = operation.state
            guard priorState == .preparing || priorState == .sent else { continue }
            var cancelled = operation
            cancelled.state = .cancelled
            operations[id] = cancelled
            if priorState == .preparing {
                publisher.cancel(operationID: id)
            }
            if executingTabs[operation.tabID] == operation.key {
                executingTabs.removeValue(forKey: operation.tabID)
            }
            if !groupStillLists(operation.key), intents[operation.key] != .on {
                executing.remove(operation.key)
            }
            if phases[operation.tabID] == .preparing || phases[operation.tabID] == .sent {
                phases[operation.tabID] = nil
            }
        }
    }

    private func groupStillLists(_ key: AccessHostStoreKey) -> Bool {
        !ruleGroups.groups(containing: key.host, scopeID: key.scopeID, isPrivate: key.isPrivate).isEmpty
    }

    private func executableGroup(containing key: AccessHostStoreKey) -> AccessSiteRuleGroup? {
        ruleGroups.groups(containing: key.host, scopeID: key.scopeID, isPrivate: key.isPrivate)
            .first { $0.isExecutable(on: releaseChannel) }
    }

    private func authorizationStillValid(_ operation: RecoveryOperation, tab: BrowserTab? = nil) -> Bool {
        if let epoch = operation.policyEpoch, epoch != policyEpoch { return false }
        guard websiteChoice(for: operation.key) != .original else { return false }
        if operation.oneShot {
            guard let tab, tab.instanceID.uuidString == operation.tabID,
                  operation.hostRevision == (hostRevisions[operation.key] ?? 0) else { return false }
            return operation.state == .sent
                ? tab.activeRecoveryOperationID == operation.id
                : tab.lastMainFrameFailure?.failureID == operation.failureID
        }
        if let preparation = operation.routePreparation {
            guard let tab, let url = operation.addressNavigation?.url ?? operation.ticket?.url else { return false }
            let route = websiteRoute(tab: tab, url: url, key: operation.key, useCurrentRegion: operation.state == .preparing)
            switch preparation {
            case .website(let authorized):
                if route == authorized || (route.isExactHostService && authorized.isExactHostService) { return true }
                let activeGroupGrant = executingTabs[operation.tabID] == operation.key
                    && executableGroup(containing: operation.key) != nil
                return route == .legacy && authorized.isExactHostService
                    && (hasIndependentRoute(operation.key) || activeGroupGrant)
                    && ownsHostStore(tab: tab, key: operation.key) && legacyRouteIntent(tab: tab, key: operation.key) == .on
            case .legacyRequired:
                if route == .legacy { return legacyRouteIntent(tab: tab, key: operation.key) == .on }
                return route.isExactHostService && ownsHostStore(tab: tab, key: operation.key)
            case .legacyOptional:
                if route == .legacy { return usesDefaultRoute(operation.key) }
                return route.isExactHostService && operation.state == .sent && ownsHostStore(tab: tab, key: operation.key)
            }
        }
        if let pending = operation.addressNavigation {
            guard let tab, let route = manualProxyRoute(tab: tab, url: pending.url, key: operation.key,
                                                       useCurrentRegion: operation.state == .preparing) else { return false }
            // An existing explicit address action already authorizes this exact
            // protected request. An additional exact-host grant shares its hold.
            return route.requiredPreparation == nil || route.isExactHostService
        }
        guard let grant = operation.authorization else {
            return intents[operation.key] == .on
        }
        guard let group = ruleGroups.group(groupID: grant.groupID) else { return false }
        return group.generation == grant.generation
            && group.scopeID == operation.key.scopeID
            && group.isPrivate == operation.key.isPrivate
            && group.contains(operation.key.host)
            && group.isExecutable(on: releaseChannel)
    }

    private func ownsHostStore(tab: BrowserTab, key: AccessHostStoreKey) -> Bool {
        tab.boundHostName == key.host.rawValue && registry.isBound(tab.instanceID.uuidString, to: key)
            && registry.store(scopeID: key.scopeID, host: key.host, isPrivate: key.isPrivate) === tab.websiteDataStore
    }

    private func hasIndependentRoute(_ key: AccessHostStoreKey) -> Bool {
        if protectedSites.contains(key) { return true }
        if let choice = websiteChoice(for: key) { return choice == .service }
        if explicitDirect.contains(key) || intents[key] == .off { return false }
        if accelerationAllowed(for: key), let url = URL(string: "https://\(key.host.rawValue)/"),
           overseasRoute(url).match == .managed || (websiteAccelerationMode == .smart && smartMatch(url) == .managed) { return true }
        return intents[key] == .on || defaultProtectedHosts.contains(key)
    }

    private func releaseBinding(_ key: AccessHostStoreKey, preservingDefaultPreparation: Bool = false) {
        defaultProtectedHosts.remove(key)
        executing.remove(key)
        hostRevisions[key, default: 0] += 1
        cancelOperations(for: key, preservingDefaultPreparation: preservingDefaultPreparation)
        let tabs = BrowserSession.openTabs().filter { $0.hostCoordinator === self && !$0.isDisposed }
        for tab in tabs where tab.browsingScopeID == key.scopeID && tab.profile.isPrivate == key.isPrivate
            && tab.boundHostName == key.host.rawValue {
            if let release = registry.retainRetiringDocument(scopeID: key.scopeID, host: key.host, isPrivate: key.isPrivate) {
                tab.afterCurrentDocumentBecomesInert(release)
            }
        }
        registry.setProxyEnabled(false, scopeID: key.scopeID, host: key.host, isPrivate: key.isPrivate)
        let bound = registry.revoke(scopeID: key.scopeID, host: key.host, isPrivate: key.isPrivate)
        publisher.release(for: key)
        for tab in tabs where bound.contains(tab.instanceID.uuidString)
            || (tab.hostCoordinator === self && tab.browsingScopeID == key.scopeID
                && tab.profile.isPrivate == key.isPrivate && tab.proxyLandingParent == key.host.rawValue) {
            let tabID = tab.instanceID.uuidString
            let inheritsRevokedRoute = tab.proxyLandingParent == key.host.rawValue
            let interruptsLanding = tab.isLoading && operations.values.contains {
                $0.tabID == tabID && $0.landingParent == key && ($0.state == .preparing || $0.state == .sent)
            }
            if inheritsRevokedRoute, let rawHost = tab.boundHostName,
               let host = try? AccessSiteHost(rawHost), host != key.host {
                tab.clearProxyLanding()
                landingBindings.removeValue(forKey: tabID)
                let landing = AccessHostStoreKey(scopeID: key.scopeID, host: host, isPrivate: key.isPrivate)
                // Reevaluate this tab after withdrawing its inherited grant.
                let independentlyProtected = if accelerationAllowed(for: landing),
                    let url = URL(string: "https://\(host.rawValue)/") {
                    requiresProxy(tab: tab, url: url)
                } else {
                    hasIndependentRoute(landing) || executingTabs[tabID] == landing
                }
                if independentlyProtected {
                    if interruptsLanding { tab.pauseAfterWebsiteRouteChange(detachStore: false) }
                    continue
                }
                // The child owns a different store from the parent being revoked.
                if let release = registry.retainRetiringDocument(scopeID: key.scopeID, host: host, isPrivate: key.isPrivate) {
                    tab.afterCurrentDocumentBecomesInert(release)
                }
            }
            registry.unbind(tabID)
            websiteBindings.removeValue(forKey: tabID)
            landingBindings.removeValue(forKey: tabID)
            if executingTabs[tabID] == key { executingTabs.removeValue(forKey: tabID) }
            if !interruptsLanding, let pending = tab.pendingAddressNavigation, let target = Self.httpHost(pending.url),
               target != key.host, tab.detachStoreDuringProxyHold(pending) { continue }
            if inheritsRevokedRoute {
                tab.pauseAfterWebsiteRouteChange(detachStore: true)
            } else {
                tab.invalidateDeferredDocumentLoad()
                tab.rebindWebsiteDataStore(tab.originalWebsiteDataStore, host: nil)
            }
        }
        for operation in operations.values where operation.key == key {
            if executingTabs[operation.tabID] == key {
                executingTabs.removeValue(forKey: operation.tabID)
            }
        }
    }

    private func autoRecoveryLine(
        for tab: BrowserTab,
        host: AccessSiteHost,
        listed: [AccessSiteRuleGroup]
    ) -> String? {
        guard !listed.isEmpty else { return nil }
        switch phases[tab.instanceID.uuidString] {
        case .preparing:
            return AccessAutoRecoveryCopy.preparing
        case .failed:
            return AccessAutoRecoveryCopy.unavailable
        case .sent, nil:
            break
        }
        if tab.proxyRecoveryCommitted, tab.boundHostName == host.rawValue {
            let isPrimary = listed.contains { $0.primaryHost == host }
            return isPrimary ? AccessAutoRecoveryCopy.opened : AccessAutoRecoveryCopy.openedMember
        }
        if phases[tab.instanceID.uuidString] == .sent {
            return AccessAutoRecoveryCopy.preparing
        }
        return tab.boundHostName == host.rawValue ? AccessAutoRecoveryCopy.armedOnCurrentConnection : AccessAutoRecoveryCopy.armed
    }

    private func saveDirectSites(afterChanging key: AccessHostStoreKey) {
        guard !key.isPrivate, key.scopeID == "ordinary", let locationPreferences else { return }
        let names = explicitDirect.filter { !$0.isPrivate && $0.scopeID == "ordinary" }.map { $0.host.rawValue }
        locationPreferences.set(names.sorted(), forKey: Self.directSitesKey)
    }

    private func websitePrivacyEnabled(for key: AccessHostStoreKey) -> Bool {
        if explicitDirect.contains(key) { return false }
        if let intent = intents[key] { return intent == .on }
        return usesDefaultRoute(key) && !websiteOnlyEndpoints.contains(key) &&
            registry.endpoint(scopeID: key.scopeID, host: key.host, isPrivate: key.isPrivate)?.state == .ready
    }

    private func usesDefaultRoute(_ key: AccessHostStoreKey) -> Bool {
        defaultLocationPrivacy && intents[key] == nil && !explicitDirect.contains(key)
            && AccessLocalSite.classify(key.host.rawValue) == nil
            && (!accelerationAllowed(for: key) || websiteAccelerationMode != .smart)
    }

    func canManageRecovery(for tab: BrowserTab, displayedHost: AccessSiteHost?) -> Bool {
        guard let displayedHost, !tab.isDisposed, tab.hostCoordinator === self else { return false }
        return displayedHost == host(for: tab)
    }

    private func locationControlHost(for tab: BrowserTab) -> AccessSiteHost? {
        guard let url = tab.addressBarURL, let target = Self.httpHost(url) else { return nil }
        // A user may change their choice while the visible GET/HEAD is still loading.
        if tab.isLoading, tab.safeRouteReloadRequest?.url == url { return target }
        return target == host(for: tab) ? target : nil
    }

    private func host(for tab: BrowserTab) -> AccessSiteHost? {
        if let failure = tab.lastMainFrameFailure,
           let host = Self.httpHost(failure.url) {
            return host
        }
        return tab.committedMainFrameURL.flatMap(Self.httpHost)
    }

    private static func httpHost(_ url: URL) -> AccessSiteHost? {
        let scheme = url.scheme?.lowercased() ?? ""
        guard ["http", "https"].contains(scheme), let raw = url.host else { return nil }
        return AccessWebsiteRoutePolicy.websiteHost(url) ?? (try? AccessSiteHost.normalize(raw))
    }

    private func send(_ ticket: AccessNavigationRetryTicket, to tab: BrowserTab) {
        var request = URLRequest(url: ticket.url)
        request.httpMethod = ticket.method
        _ = tab.retryFailedNavigation(
            request,
            expectedNavigationID: ticket.navigationID,
            recoveryOperationID: ticket.operationID,
            oneShot: operations[ticket.operationID]?.oneShot == true
        )
    }

    private func finishOneShotRecovery(tab: BrowserTab, operationID: UUID?) {
        guard let operationID, let operation = operations[operationID], operation.oneShot,
              operation.tabID == tab.instanceID.uuidString else { return }
        operations.removeValue(forKey: operationID)
        phases[operation.tabID] = nil
        revision &+= 1
    }

    private struct RecoveryOperation {
        var id: UUID
        var key: AccessHostStoreKey
        var hostRevision: UInt64
        var tabID: String
        var failureID: UUID?
        var navigationID: String?
        var deadline: Duration
        var state: RecoveryState
        var ticket: AccessNavigationRetryTicket?
        var authorization: AccessAutoRecoveryGrant?
        var addressNavigation: BrowserPendingAddressNavigation? = nil
        var routePreparation: RoutePreparation? = nil
        var oneShot = false
        var policyEpoch: UInt64? = nil
        var automaticFirstVisit: Bool { routePreparation == .legacyOptional }

        var landingParent: AccessHostStoreKey? {
            guard case .website(.landing(let landing))? = routePreparation else { return nil }
            return landing.parent
        }
    }

    private enum RecoveryState {
        case preparing
        case sent
        case failed
        case cancelled
        case completed
    }

    private enum RecoveryPhase: Equatable {
        case preparing
        case sent
        case failed
    }

    private func legacyRouteIntent(tab: BrowserTab, key: AccessHostStoreKey) -> AccessProxyIntentState {
        if explicitDirect.contains(key) { return .off }
        let tabID = tab.instanceID.uuidString
        let legacyBound = if accelerationAllowed(for: key) {
            legacyStoreBinding(tab: tab, key: key) != nil
        } else {
            tab.boundHostName == key.host.rawValue
        }
        if websitePrivacyEnabled(for: key) { return .on }
        if legacyBound, intents[key] == nil, !websiteOnlyEndpoints.contains(key),
           usesDefaultRoute(key) || defaultProtectedHosts.contains(key) { return .on }
        // Only the tab that recovered this exact host may keep using its host store.
        if executingTabs[tabID] == key, groupStillLists(key) || intents[key] == .on || executing.contains(key) {
            return .on
        }
        if legacyBound, groupStillLists(key) || executing.contains(key) { return .on }
        if operations.values.contains(where: {
            $0.tabID == tabID
                && $0.key == key
                && $0.addressNavigation == nil
                && ($0.state == .preparing || $0.state == .sent)
                && authorizationStillValid($0)
        }) {
            return .on
        }
        return .off
    }
}

struct AccessAutoRecoveryGrant: Equatable {
    var groupID: UUID
    var generation: UInt64
}

enum AccessAutoRecoveryRejection: Equatable {
    case noTrustedHost
    case tooManyMembers
    case staleCatalog
    case notExecutable
}

enum AccessAutoRecoveryChange: Equatable {
    case armed(AccessSiteRuleGroup)
    case recovering(UUID)
    case revoked
    case unchanged
    case rejected(AccessAutoRecoveryRejection)

    var isArmed: Bool {
        if case .armed = self { return true }
        return false
    }

    var isRecovering: Bool {
        if case .recovering = self { return true }
        return false
    }
}

enum AccessAutoRecoveryCopy {
    static let toggleTitle = "本站打不开时自动重试"
    static let explanation = "先用当前连接打开网站；加载失败时尝试隐藏地理位置。"
    static let scopeWarning = "恢复后的页面及其资源会使用该页的专用存储，可能包括第三方域名。"
    static let armed = "使用浏览器原有连接"
    static let armedOnCurrentConnection = "网站打不开时将自动重试"
    static let preparing = "正在准备连接"
    static let opened = "已通过服务连接打开"
    static let openedMember = "登录页已通过服务连接打开"
    static let unavailable = "连接暂不可用"
}

/// Product channel for site-group capacity. Independent of the Firebase telemetry switch.
enum AccessProductChannel {
    static let infoDictionaryKey = "AegisAccessReleaseChannel"

    static func resolve(infoValue: String?) -> AccessReleaseChannel {
        let parsed = AccessReleaseChannel.parse(infoValue)
        return parsed == .unknown ? .release : parsed
    }

    static func resolve(bundle: Bundle = .main) -> AccessReleaseChannel {
        let raw = bundle.object(forInfoDictionaryKey: infoDictionaryKey) as? String
        return resolve(infoValue: raw)
    }
}

enum AccessProxyAttachment: Equatable {
    case notAttached
    case attachedUnavailable
    case ready
}
