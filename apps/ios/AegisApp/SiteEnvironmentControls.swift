import BrowserKit
import SwiftUI

private func environmentText(_ key: String) -> String {
  AegisLocalization.string(LocalizedStringResource(stringLiteral: key))
}

private func displayCity(_ name: String) -> String {
  SiteEnvironmentCity.all.contains { $0.cityName == name } ? environmentText(name) : name
}

private struct EnvironmentSummary: View {
  let environment: SiteEnvironment
  @Environment(\.locale) private var locale

  var body: some View {
    let lang = environment.language
    let language = lang.isEmpty ? environmentText("设备语言") : locale.localizedString(forIdentifier: lang) ?? lang
    let zone = environment.timeZone.isEmpty ? environmentText("设备时区") : environment.timeZone
    VStack(alignment: .leading, spacing: 6) {
      SettingsColumns {
        SettingsField("语言") { Text(verbatim: language) }
        SettingsField("时区") { Text(verbatim: zone) }
      }
      Divider()
      LabeledContent("位置") {
        if let lat = environment.latitude, let lon = environment.longitude {
          Text(verbatim: String(lat) + ", " + String(lon))
        } else {
          Text("跟随设备")
        }
      }
    }
    .font(.subheadline)
    .accessibilityElement(children: .combine)
  }
}

private struct EnvironmentDraft {
  var city: String
  var language: String
  var zone: String
  var coordinates: Bool
  var latitude: String
  var longitude: String

  init(_ environment: SiteEnvironment) {
    city = environment.city
    language = environment.language
    zone = environment.timeZone
    coordinates = environment.latitude != nil
    latitude = environment.latitude.map { String($0) } ?? ""
    longitude = environment.longitude.map { String($0) } ?? ""
  }

  func snapshot() throws -> SiteEnvironment {
    let lat = Double(latitude.replacingOccurrences(of: ",", with: ".").trimmingCharacters(in: .whitespaces))
    let lon = Double(longitude.replacingOccurrences(of: ",", with: ".").trimmingCharacters(in: .whitespaces))
    if coordinates && (lat == nil || lon == nil) { throw EnvironmentError.invalidValues }
    return try SiteEnvironment(city: city, language: language, timeZone: zone,
                               latitude: coordinates ? lat : nil, longitude: coordinates ? lon : nil).validated()
  }
}

private struct EnvironmentFields: View {
  @Binding var draft: EnvironmentDraft

  private func field(_ title: LocalizedStringKey, _ value: Binding<String>, _ identifier: String,
                     keyboard: UIKeyboardType = .default, placeholder: LocalizedStringKey? = nil) -> some View {
    SettingsField(title) {
      TextField(title, text: value, prompt: placeholder.map { Text($0) }).labelsHidden()
        .textInputAutocapitalization(.never).autocorrectionDisabled().keyboardType(keyboard)
        .textFieldStyle(.roundedBorder).accessibilityIdentifier(identifier)
    }
  }

  var body: some View {
    SettingsColumns {
      field("城市", $draft.city, "env-city", placeholder: "跟随设备")
      field("语言", $draft.language, "env-language", keyboard: .asciiCapable, placeholder: "设备语言")
    }
    SettingsColumns {
      field("时区", $draft.zone, "env-zone", keyboard: .asciiCapable, placeholder: "设备时区")
      SettingsField("位置来源") {
        Picker("位置来源", selection: $draft.coordinates) {
          Text("跟随设备").tag(false)
          Text("指定坐标").tag(true)
        }.labelsHidden().pickerStyle(.menu).accessibilityIdentifier("env-location")
      }
    }
    if draft.coordinates {
      SettingsColumns {
        field("纬度", $draft.latitude, "env-latitude", keyboard: .numbersAndPunctuation)
        field("经度", $draft.longitude, "env-longitude", keyboard: .numbersAndPunctuation)
      }
    }
  }
}

private struct PresetEditorItem: Identifiable {
  let id = UUID()
  let stored: SiteEnvironmentPreset?
  let initial: SiteEnvironment
}

private struct EnvironmentPresetEditor: View {
  @ObservedObject var preferences: BrowserPreferences
  let item: PresetEditorItem
  @Environment(\.dismiss) private var dismiss
  @State private var draft: EnvironmentDraft
  @State private var name: String
  @State private var region: String
  @State private var error = ""

  init(preferences: BrowserPreferences, item: PresetEditorItem) {
    self.preferences = preferences
    self.item = item
    _draft = State(initialValue: EnvironmentDraft(item.initial))
    _name = State(initialValue: item.stored?.name ?? "")
    _region = State(initialValue: item.stored?.region ??
      SiteEnvironmentCity.all.first(where: { $0.cityName == item.initial.city })?.regionName ?? "亚洲")
  }

  var body: some View {
    NavigationStack {
      Form {
        Section {
          TextField("预设名称", text: $name).accessibilityIdentifier("preset-name")
          Picker("大洲", selection: $region) {
            ForEach(SiteEnvironmentPreset.regions, id: \.self) { region in
              Text(verbatim: environmentText(region)).tag(region)
            }
          }
        }
        Section {
          EnvironmentFields(draft: $draft)
        } footer: { Text("网页获取位置仍需本站定位权限。") }
        if !error.isEmpty { Text(verbatim: error).foregroundStyle(.red) }
        Button("保存预设", action: save).accessibilityIdentifier("preset-save")
      }
      .localizedNavigationTitle(item.stored == nil ? "添加预设" : "编辑预设")
      .navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .cancellationAction) { Button("取消") { dismiss() } }
      }
    }
  }

  private func save() {
    do {
      let preset = SiteEnvironmentPreset(id: item.stored?.id ?? item.id, name: name, region: region,
                                        environment: try draft.snapshot())
      try preferences.storePreset(preset, replacing: item.stored != nil)
      dismiss()
    } catch { self.error = error.localizedDescription }
  }
}

private struct EnvironmentLibrary: View {
  @ObservedObject var preferences: BrowserPreferences
  let url: URL
  let applied: () -> Void
  @Environment(\.dismiss) private var dismiss
  @State private var editor: PresetEditorItem?
  @State private var deleting: SiteEnvironmentPreset?
  @State private var error = ""

  var body: some View {
    Form {
      Section {
        Button("添加预设", systemImage: "plus") {
          editor = .init(stored: nil, initial: preferences.site(for: url).resolvedEnvironment ?? .init())
        }.accessibilityIdentifier("preset-add")
      }
      Section {
        if preferences.environmentPresets.isEmpty {
          Text("还没有自定义预设").foregroundStyle(.secondary)
        }
        ForEach(preferences.environmentPresets) { preset in
          VStack(alignment: .leading, spacing: 6) {
            Text(verbatim: preset.name).font(.headline)
            Text(verbatim: environmentText(preset.region) + " · " + displayCity(preset.environment.city))
              .font(.footnote).foregroundStyle(.secondary)
            EnvironmentSummary(environment: preset.environment)
            Divider()
            SettingsColumns(minimumWidth: 87) {
              Button("应用到本站") {
                do {
                  try preferences.applyEnvironment(preset.environment, presetID: preset.id, to: url)
                  applied()
                  dismiss()
                } catch { self.error = error.localizedDescription }
              }
              Button("编辑") { editor = .init(stored: preset, initial: preset.environment) }
                .accessibilityIdentifier("preset-edit-" + preset.id.uuidString)
              Button("删除", role: .destructive) { deleting = preset }
                .accessibilityIdentifier("preset-delete-" + preset.id.uuidString)
            }.buttonStyle(SettingsRowActionStyle())
          }.padding(.vertical, 3)
        }
      }
      if !error.isEmpty { Text(verbatim: error).foregroundStyle(.red) }
    }
    .localizedNavigationTitle("我的预设").navigationBarTitleDisplayMode(.inline)
    .sheet(item: $editor) { EnvironmentPresetEditor(preferences: preferences, item: $0) }
    .alert("删除此预设？", isPresented: Binding(get: { deleting != nil }, set: { if !$0 { deleting = nil } }),
           presenting: deleting) { preset in
      Button("删除预设", role: .destructive) {
        do { try preferences.deletePreset(preset.id) } catch { self.error = error.localizedDescription }
      }
      Button("取消", role: .cancel) {}
    } message: { preset in
      Text(verbatim: preset.name + "\n" + environmentText("已应用到网站的设置会保留。"))
    }
  }
}

struct SiteEnvironmentControls: View {
  @ObservedObject var preferences: BrowserPreferences
  let url: URL
  let reload: () -> Void
  @State private var advanced = false
  @State private var draft = EnvironmentDraft(.init())
  @State private var editor: PresetEditorItem?
  @State private var message = ""

  private var site: SitePreferences { preferences.site(for: url) }
  private var environment: SiteEnvironment { site.resolvedEnvironment ?? .init() }
  private var selection: String {
    if let id = site.privacyCity, SiteEnvironmentCity.find(id) != nil { return id }
    if let id = site.environmentPresetID,
       preferences.environmentPresets.contains(where: { $0.id == id && $0.environment == site.environment }) {
      return id.uuidString
    }
    return site.environment == nil ? "device" : "custom"
  }

  var body: some View {
    Section {
      Picker("按城市快速设置", selection: Binding(get: { selection }, set: choose)) {
        Text("跟随设备").tag("device")
        if selection == "custom" {
          let label = environmentText("自定义环境") + (environment.city.isEmpty ? "" : " · " + displayCity(environment.city))
          Text(verbatim: label).tag("custom").disabled(true)
        }
        if !preferences.environmentPresets.isEmpty {
          Section("我的预设") {
            ForEach(preferences.environmentPresets) { p in Text(verbatim: p.name).tag(p.id.uuidString) }
          }
        }
        ForEach(SiteEnvironmentPreset.regions, id: \.self) { region in
          let cities = SiteEnvironmentCity.all.filter { $0.regionName == region }
          if !cities.isEmpty {
            Section { ForEach(cities) { city in Text(verbatim: displayCity(city.cityName)).tag(city.id) } }
              header: { Text(verbatim: environmentText(region)) }
          }
        }
      }.pickerStyle(.menu).accessibilityIdentifier("site-environment")
      EnvironmentSummary(environment: environment).accessibilityIdentifier("site-environment-summary")
    } header: { Text(verbatim: BrowserPreferences.origin(url) ?? "") }

    Section {
      SettingsColumns {
        NavigationLink {
          EnvironmentLibrary(preferences: preferences, url: url, applied: applied)
        } label: { SettingsTileLabel("我的预设", detail: String(preferences.environmentPresets.count)) }
          .accessibilityIdentifier("site-environment-presets")
        Button {
          if !advanced { draft = EnvironmentDraft(environment) }
          advanced.toggle()
        } label: { SettingsTileLabel("高级设置", symbol: advanced ? "chevron.up" : "chevron.down") }
          .accessibilityIdentifier("site-environment-advanced")
      }.buttonStyle(.plain)
    }

    if advanced {
      Section {
        EnvironmentFields(draft: $draft)
      } footer: { Text("网页获取位置仍需本站定位权限。") }
      Section {
        SettingsColumns {
          Button("应用到本站") {
            do { try preferences.applyEnvironment(draft.snapshot(), to: url); advanced = false; applied() }
            catch { message = error.localizedDescription }
          }.accessibilityIdentifier("site-environment-apply")
          Button("存为我的预设") {
            do { editor = .init(stored: nil, initial: try draft.snapshot()) }
            catch { message = error.localizedDescription }
          }.accessibilityIdentifier("site-environment-copy")
        }.buttonStyle(SettingsRowActionStyle())
      }.sheet(item: $editor) { EnvironmentPresetEditor(preferences: preferences, item: $0) }
    }
    if !message.isEmpty { Text(verbatim: message).font(.footnote).foregroundStyle(.secondary) }
  }

  private func applied() {
    draft = EnvironmentDraft(environment)
    message = environmentText("已应用到本站")
    reload()
  }

  private func choose(_ key: String) {
    do {
      if key == "device" { try preferences.applyEnvironment(nil, to: url) }
      else if SiteEnvironmentCity.find(key) != nil { try preferences.setPrivacyCity(key, for: url) }
      else if let p = preferences.environmentPresets.first(where: { $0.id.uuidString == key }) {
        try preferences.applyEnvironment(p.environment, presetID: p.id, to: url)
      } else { return }
      applied()
    } catch { message = error.localizedDescription }
  }
}
