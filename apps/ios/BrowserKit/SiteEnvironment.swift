import Foundation

/// 保存到网站的是一份值；编辑、删除模板不能回写已应用的网站。
public struct SiteEnvironment: Codable, Equatable, Sendable {
    public var city = ""
    public var language = ""
    public var timeZone = ""
    public var latitude: Double?
    public var longitude: Double?
    public init(city: String = "", language: String = "", timeZone: String = "",
                latitude: Double? = nil, longitude: Double? = nil) {
        self.city = city
        self.language = language
        self.timeZone = timeZone
        self.latitude = latitude
        self.longitude = longitude
    }

    public func validated() throws -> Self {
        var copy = self
        copy.city = city.trimmingCharacters(in: .whitespacesAndNewlines)
        copy.language = language.trimmingCharacters(in: .whitespacesAndNewlines)
        copy.timeZone = timeZone.trimmingCharacters(in: .whitespacesAndNewlines)
        let languagePattern = #"^[A-Za-z]{2,8}(-[A-Za-z]{4})?(-([A-Za-z]{2}|[0-9]{3}))?(-([0-9][A-Za-z0-9]{3}|[A-Za-z0-9]{5,8}))*(-[0-9A-WY-Za-wy-z](-[A-Za-z0-9]{2,8})+)*(-[xX](-[A-Za-z0-9]{1,8})+)?$"#
        guard copy.city.count <= 120, copy.language.count <= 128,
              copy.language.isEmpty || copy.language.range(of: languagePattern, options: .regularExpression) != nil,
              copy.timeZone.isEmpty || TimeZone.knownTimeZoneIdentifiers.contains(copy.timeZone) ||
              (TimeZone(identifier: copy.timeZone) != nil && (copy.timeZone.contains("/") || ["UTC","GMT"].contains(copy.timeZone))),
              (latitude == nil) == (longitude == nil),
              latitude.map({ $0.isFinite && (-90...90).contains($0) }) ?? true,
              longitude.map({ $0.isFinite && (-180...180).contains($0) }) ?? true else {
            throw EnvironmentError.invalidValues
        }
        return copy
    }
}

public enum EnvironmentError: LocalizedError {
    case invalidValues, invalidName, missingPreset
    public var errorDescription: String? {
        switch self {
        case .invalidValues: AegisLocalization.string("请检查语言、时区和坐标。")
        case .invalidName: AegisLocalization.string("请输入唯一的预设名称。")
        case .missingPreset: AegisLocalization.string("此预设已被删除。")
        }
    }
}

public struct SiteEnvironmentPreset: Codable, Equatable, Identifiable, Sendable {
    public let id: UUID
    public var name: String
    public var region: String
    public var environment: SiteEnvironment
    public static let regions = ["亚洲", "欧洲", "非洲", "北美洲", "南美洲", "大洋洲"]

    public init(id: UUID = UUID(), name: String, region: String, environment: SiteEnvironment) {
        self.id = id
        self.name = name
        self.region = region
        self.environment = environment
    }
}

extension SitePreferences {
    public var resolvedEnvironment: SiteEnvironment? {
        environment ?? SiteEnvironmentCity.find(privacyCity)?.environment
    }
}

extension SiteEnvironmentCity {
    public var environment: SiteEnvironment {
        .init(city: cityName, language: language, timeZone: timeZone, latitude: latitude, longitude: longitude)
    }
}

private extension BrowserPreferenceValues {
    mutating func detachPreset(_ id: UUID) {
        for origin in sites.keys where sites[origin]?.environmentPresetID == id {
            sites[origin]?.environmentPresetID = nil
        }
    }
}

extension BrowserPreferences {
    public var environmentPresets: [SiteEnvironmentPreset] { values.environmentPresets ?? [] }

    public func storePreset(_ proposed: SiteEnvironmentPreset, replacing: Bool) throws {
        var items = environmentPresets
        var preset = proposed
        preset.environment = try proposed.environment.validated()
        preset.name = proposed.name.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !preset.name.isEmpty, preset.name.count <= 120, SiteEnvironmentPreset.regions.contains(preset.region),
              !items.contains(where: { $0.id != preset.id && $0.name.localizedCaseInsensitiveCompare(preset.name) == .orderedSame }) else {
            throw EnvironmentError.invalidName
        }
        var next = values
        if let index = items.firstIndex(where: { $0.id == preset.id }) {
            guard replacing else { throw EnvironmentError.invalidName }
            if items[index] != preset { next.detachPreset(preset.id) }
            items[index] = preset
        } else {
            guard !replacing else { throw EnvironmentError.missingPreset }
            items.append(preset)
        }
        next.environmentPresets = items
        try save(next)
    }

    public func deletePreset(_ id: UUID) throws {
        var next = values
        next.environmentPresets = environmentPresets.filter { $0.id != id }
        // 网站继续持有已应用的快照。仅去除指向已删除模板的标记。
        next.detachPreset(id)
        try save(next)
    }

    public func applyEnvironment(_ environment: SiteEnvironment?, presetID: UUID? = nil, to url: URL) throws {
        var site = site(for: url)
        let snapshot = try environment?.validated()
        if let presetID, !environmentPresets.contains(where: { $0.id == presetID && $0.environment == snapshot }) {
            throw EnvironmentError.missingPreset
        }
        site.privacyCity = nil
        site.environment = presetID == nil && snapshot == SiteEnvironment() ? nil : snapshot
        site.environmentPresetID = presetID
        try setSite(site == SitePreferences() ? nil : site, for: url)
    }
}
