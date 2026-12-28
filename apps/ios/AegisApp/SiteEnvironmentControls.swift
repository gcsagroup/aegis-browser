import BrowserKit
import SwiftUI

private func environmentText(_ key: String) -> String {
  AegisLocalization.string(LocalizedStringResource(stringLiteral: key))
}

private func displayCity(_ name: String) -> String {
  SiteEnvironmentCity.all.contains { $0.cityName == name } ? environmentText(name) : name
}

func siteLanguageDisplay(_ code: String, locale: Locale) -> String {
  guard !code.isEmpty else { return environmentText("设备语言") }
  guard let name = locale.localizedString(forIdentifier: code), name != code else { return code }
  return name + " · " + code
}

private struct EnvironmentSummary: View {
  let environment: SiteEnvironment
  @Environment(\.locale) private var locale

  var body: some View {
    let lang = environment.language
    let language = siteLanguageDisplay(lang, locale: locale)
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
  @Environment(\.locale) private var locale
  private static let languages = Set(SiteEnvironmentCity.all.map(\.language)).sorted()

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
      SettingsField("语言") {
        HStack(spacing: 4) {
          TextField("语言", text: $draft.language, prompt: Text("设备语言"))
            .textInputAutocapitalization(.never).autocorrectionDisabled().keyboardType(.asciiCapable)
            .textFieldStyle(.roundedBorder).accessibilityIdentifier("env-language")
          Menu {
            Button("设备语言") { draft.language = "" }
            ForEach(Self.languages, id: \.self) { tag in
              Button { draft.language = tag } label: {
                Text(verbatim: locale.localizedString(forIdentifier: tag).map { tag + " · " + $0 } ?? tag)
              }
            }
          } label: {
            Image(systemName: "chevron.down.circle").frame(width: 44, height: 44).contentShape(Rectangle())
          }
          .accessibilityLabel("语言").accessibilityIdentifier("env-language-options")
        }
      }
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

struct SitePanelActions<Content: View>: View {
  @Environment(\.dynamicTypeSize) private var typeSize
  @ViewBuilder let content: () -> Content

  var body: some View {
    SettingsColumns(content: content)
      .overlay {
        if !typeSize.isAccessibilitySize {
          Rectangle().fill(Color(uiColor: .separator)).frame(width: 0.6, height: 18)
        }
      }
      .font(.subheadline.weight(.medium)).buttonStyle(.plain)
  }
}

struct SiteQuickField: View {
  let label: LocalizedStringKey
  let value: String
  var valueLines = 1

  var body: some View {
    VStack(alignment: .leading, spacing: 4) {
      Text(label).font(.caption).foregroundStyle(.secondary).lineLimit(2)
      HStack(spacing: 2) {
        Text(verbatim: value).font(.footnote.weight(.medium)).foregroundStyle(.primary)
          .lineLimit(valueLines).multilineTextAlignment(.leading)
        Spacer(minLength: 0)
        Image(systemName: "chevron.down").font(.caption2.weight(.semibold)).foregroundStyle(.secondary)
      }
    }
    .lineLimit(1).minimumScaleFactor(0.76)
    .padding(.horizontal, 9).frame(maxWidth: .infinity, minHeight: 60, alignment: .leading)
    .background(Color.siteField, in: RoundedRectangle(cornerRadius: 13))
    .contentShape(Rectangle())
  }
}

struct SiteEnvironmentControls: View {
  @ObservedObject var preferences: BrowserPreferences
  let url: URL
  var inSettings = false
  let reload: () -> Void
  @State private var library = false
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

  @Environment(\.colorScheme) private var colorScheme
  @Environment(\.dynamicTypeSize) private var typeSize
  @Environment(\.locale) private var locale
  @State private var pendingReload = false
  @State private var confirmReload = false

  private var title: String {
    if selection == "device" { return environmentText("跟随设备") }
    if let preset = preferences.environmentPresets.first(where: { $0.id.uuidString == selection }) {
      return preset.name
    }
    if selection == "custom" { return environmentText("自定义环境") }
    return environment.city.isEmpty ? environmentText("自定义环境") : displayCity(environment.city)
  }

  private var language: String {
    let code = environment.language
    return code.isEmpty ? environmentText("设备语言") : code
  }

  private var zone: String {
    environment.timeZone.isEmpty ? environmentText("设备时区") : environment.timeZone
  }

  private var scene: String {
    // 只允许打包的城市标识参与路径拼接，自定义名称只作显示。
    let city = SiteEnvironmentCity.all.first { $0.environment == environment }
    return "site-panel/" + (city?.id ?? "device") + (colorScheme == .dark ? "-dark" : "-light")
  }

  private var cityCard: some View {
    let localizedZone = TimeZone(identifier: environment.timeZone)?.localizedName(for: .generic, locale: locale) ?? zone
    let dark = colorScheme == .dark
    let sky = dark ? Color(red: 0.11, green: 0.20, blue: 0.31) : Color(red: 0.93, green: 0.96, blue: 1)
    let ink = dark ? Color.white : Color(red: 0.07, green: 0.18, blue: 0.33)
    return VStack(alignment: .leading, spacing: 5) {
      Label("城市设置", systemImage: "mappin.and.ellipse")
        .font(.footnote.weight(.medium)).opacity(0.82)
      HStack(spacing: 8) {
        Text(verbatim: title).font(.title2.weight(.semibold)).lineLimit(2).truncationMode(.middle)
        Image(systemName: "chevron.down").font(.subheadline.weight(.semibold))
      }
      Text(verbatim: siteLanguageDisplay(environment.language, locale: locale) + " · " + localizedZone)
        .font(.footnote).opacity(0.85).fixedSize(horizontal: false, vertical: true)
    }
    .foregroundStyle(ink)
    .padding(.vertical, 14).padding(.leading, 16)
    .containerRelativeFrame(.horizontal, alignment: .leading) { width, _ in
      typeSize.isAccessibilitySize ? min(width, 460) - 68 : min(width, 460) * 0.49
    }
    .frame(maxWidth: .infinity, minHeight: 116, alignment: .leading)
    .background {
      if let image = UIImage(named: scene) {
        Image(uiImage: image).resizable().renderingMode(.original).accessibilityHidden(true)
          .overlay {
            if typeSize.isAccessibilitySize { sky.opacity(0.88) }
            else {
              LinearGradient(stops: [.init(color: sky, location: 0.35),
                                     .init(color: sky.opacity(0.7), location: 0.48),
                                     .init(color: .clear, location: 0.62)],
                             startPoint: .leading, endPoint: .trailing)
            }
          }
      }
    }
    .background(sky)
    .contentShape(Rectangle())
  }

  private func showAdvanced() {
    draft = EnvironmentDraft(environment)
    message = ""
    advanced = true
  }

  private var cityMenu: some View {
    Menu {
      if !inSettings {
        Button("我的预设", systemImage: "bookmark") { library = true }
          .accessibilityIdentifier("site-environment-presets")
        Button("高级选项", systemImage: "slider.horizontal.3", action: showAdvanced)
          .accessibilityIdentifier("site-environment-advanced")
      }
      Picker("按城市快速设置", selection: Binding(get: { selection }, set: choose)) {
        Text("跟随设备").tag("device")
        if selection == "custom" {
          Text(verbatim: title).tag("custom").disabled(true)
        }
        if !preferences.environmentPresets.isEmpty {
          Section("我的预设") {
            ForEach(preferences.environmentPresets) { p in
              let code = p.environment.language
              Text(verbatim: code.isEmpty ? p.name : p.name + " · " + code).tag(p.id.uuidString)
            }
          }
        }
        ForEach(SiteEnvironmentPreset.regions, id: \.self) { region in
          let cities = SiteEnvironmentCity.all.filter { $0.regionName == region }
          if !cities.isEmpty {
            Section {
              ForEach(cities) { city in
                Text(verbatim: displayCity(city.cityName) + " · " + city.language).tag(city.id)
              }
            }
              header: { Text(verbatim: environmentText(region)) }
          }
        }
      }
    } label: {
      if inSettings { cityCard }
      else { SiteQuickField(label: "城市", value: title) }
    }
    .buttonStyle(.plain)
    .accessibilityLabel(Text("城市设置"))
    .accessibilityValue(Text(verbatim: [title, language, zone].joined(separator: " · ")))
    .accessibilityIdentifier("site-environment")
  }

  private var languageMenu: some View {
    let tags = Set(SiteEnvironmentCity.all.map(\.language)).sorted()
    return Menu {
      Picker("语言", selection: Binding(get: { environment.language }, set: changeLanguage)) {
        Text("设备语言").tag("")
        if !environment.language.isEmpty && !tags.contains(environment.language) {
          Text(verbatim: environment.language).tag(environment.language)
        }
        ForEach(tags, id: \.self) { tag in
          Text(verbatim: locale.localizedString(forIdentifier: tag).map { tag + " · " + $0 } ?? tag).tag(tag)
        }
      }
      Button("高级选项", systemImage: "slider.horizontal.3", action: showAdvanced)
    } label: {
      SiteQuickField(label: "语言", value: siteLanguageDisplay(environment.language, locale: locale), valueLines: 3)
    }
    .accessibilityLabel("语言").accessibilityValue(Text(verbatim: language))
    .accessibilityIdentifier("site-language")
  }

  private func changeLanguage(_ tag: String) {
    guard tag != environment.language else { return }
    var next = environment
    next.language = tag
    do { try preferences.applyEnvironment(next, to: url); applied() }
    catch { message = error.localizedDescription }
  }

  @State private var editingAgent = false
  @State private var agentDraft = ""

  private func saveAgent(_ value: String?) {
    let original = site
    var next = original
    next.userAgent = value
    do {
      try preferences.saveSiteChanges(next, since: original, for: url)
      editingAgent = false
      applied()
    } catch { message = error.localizedDescription }
  }

  private var agentControl: some View {
    Button {
      agentDraft = site.userAgent ?? ""
      editingAgent = true
    } label: {
      let value = site.userAgent ?? environmentText("跟随默认设置")
      if inSettings {
        HStack {
          Text(verbatim: "User Agent").font(.subheadline)
          Spacer(minLength: 8)
          Text(verbatim: value)
            .lineLimit(1).truncationMode(.middle).foregroundStyle(.secondary).font(.footnote)
          Image(systemName: "chevron.right").font(.caption).foregroundStyle(.secondary)
        }
        .padding(.horizontal, 10).frame(minHeight: 44).contentShape(Rectangle())
      } else {
        SiteQuickField(label: "User Agent", value: site.userAgent == nil ? value : interfaceText("自定义"))
          .accessibilityValue(Text(verbatim: value))
      }
    }
    .buttonStyle(.plain).accessibilityIdentifier("site-user-agent")
    .sheet(isPresented: $editingAgent) {
      NavigationStack {
        Form {
          Section {
            TextField(text: $agentDraft, axis: .vertical) { Text(verbatim: "User Agent") }
              .lineLimit(3...6).textInputAutocapitalization(.never).autocorrectionDisabled()
              .accessibilityIdentifier("site-user-agent-input")
          } footer: {
            Text(verbatim: "ASCII 32–126 · " + String(agentDraft.utf8.count) + "/256")
          }
          Button("跟随默认设置") { saveAgent(nil) }
          if !message.isEmpty { Text(verbatim: message).foregroundStyle(.red) }
        }
        .navigationTitle(Text(verbatim: "User Agent")).navigationBarTitleDisplayMode(.inline)
        .toolbar {
          ToolbarItem(placement: .cancellationAction) { Button("取消") { editingAgent = false } }
          ToolbarItem(placement: .confirmationAction) {
            Button("保存") { saveAgent(agentDraft) }.disabled(!SitePreferences.acceptsUserAgent(agentDraft))
          }
        }
      }
      .presentationDetents([.medium, .large])
    }
  }

  private var fingerprintMenu: some View {
    let value = site.strictFingerprinting == true ? environmentText("严格指纹限制") : site.fingerprintMode.title
    return Menu {
      Picker("指纹防护", selection: Binding(get: { site.strictFingerprinting == true ? nil : Optional(site.fingerprintMode) }, set: { choice in
        guard let choice else { return }
        let original = site
        var next = original
        next.fingerprintMode = choice
        do { try preferences.saveSiteChanges(next, since: original, for: url); applied() }
        catch { message = error.localizedDescription }
      })) {
        ForEach(SiteFingerprintMode.allCases, id: \.self) { mode in
          Text(verbatim: mode.title).tag(Optional(mode))
        }
      }
    } label: { SiteQuickField(label: "指纹防护", value: value) }
    .accessibilityLabel("指纹防护").accessibilityValue(Text(verbatim: value))
    .accessibilityIdentifier("site-fingerprint")
  }

  var body: some View {
    Group {
      if inSettings {
        VStack(spacing: 0) {
          cityMenu
          agentControl
          SitePanelActions {
            Button { library = true } label: {
              HStack(spacing: 6) {
                Label("我的预设", systemImage: "bookmark")
                if !preferences.environmentPresets.isEmpty { Text(verbatim: "(\(preferences.environmentPresets.count))") }
              }
              .frame(maxWidth: .infinity, minHeight: 46).contentShape(Rectangle())
            }.accessibilityIdentifier("site-environment-presets")
            Button(action: showAdvanced) {
              Label("高级选项", systemImage: "slider.horizontal.3")
                .frame(maxWidth: .infinity, minHeight: 46).contentShape(Rectangle())
            }.accessibilityIdentifier("site-environment-advanced")
          }
        }
        .clipShape(RoundedRectangle(cornerRadius: 14))
      } else {
        let layout = typeSize.isAccessibilitySize ? AnyLayout(VStackLayout(spacing: 6)) : AnyLayout(HStackLayout(spacing: 6))
        layout {
          cityMenu
          languageMenu
          fingerprintMenu.frame(minWidth: 111)
        }
        .buttonStyle(.plain)
        .tint(.primary)
        layout {
          Button(action: showAdvanced) {
            SiteQuickField(label: "时区", value: zone.replacingOccurrences(of: "/", with: "/\u{200B}").replacingOccurrences(of: "_", with: "_\u{200B}"), valueLines: 3)
          }
          .accessibilityLabel("时区").accessibilityValue(Text(verbatim: zone))
          .accessibilityIdentifier("site-time-zone")
          let source = environmentText(environment.latitude == nil ? "跟随设备" : "指定坐标")
          Button(action: showAdvanced) {
            SiteQuickField(label: "位置来源", value: source)
          }
          .accessibilityLabel("位置来源").accessibilityValue(Text(verbatim: source))
          .accessibilityIdentifier("site-location-source")
          agentControl.frame(minWidth: 111)
        }
        .padding(.top, 6)
        .buttonStyle(.plain)
        .tint(.primary)
      }
    }
    .sheet(isPresented: $advanced) {
      NavigationStack {
        advancedControls.toolbar {
          ToolbarItem(placement: .cancellationAction) { Button("取消") { advanced = false } }
        }
      }
    }
    .sheet(isPresented: $library) {
      NavigationStack {
        EnvironmentLibrary(preferences: preferences, url: url, applied: applied)
          .toolbar { ToolbarItem(placement: .confirmationAction) { Button("完成") { library = false } } }
      }
    }
    if !message.isEmpty && !advanced { Text(verbatim: message).font(.footnote).foregroundStyle(.red) }
    if pendingReload {
      HStack {
        Text("已保存，重新载入后生效。").font(.footnote).foregroundStyle(.secondary)
        Spacer()
        Button("重新加载本站") { confirmReload = true }
          .font(.subheadline.weight(.medium)).foregroundStyle(.blue)
          .frame(minHeight: 44).accessibilityIdentifier("site-environment-reload")
      }
      .alert("重新载入当前页面？", isPresented: $confirmReload) {
        Button("重新载入") { pendingReload = false; reload() }
        Button("取消", role: .cancel) {}
      } message: { Text("当前页尚未提交的输入可能丢失。") }
    }
  }

  private var advancedControls: some View {
    Form {
      Section {
        EnvironmentFields(draft: $draft)
      } footer: { Text("网页获取位置仍需本站定位权限。") }
      if !message.isEmpty { Text(verbatim: message).font(.footnote).foregroundStyle(.red) }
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
      }
    }
    .localizedNavigationTitle("高级选项").navigationBarTitleDisplayMode(.inline)
    .sheet(item: $editor) { EnvironmentPresetEditor(preferences: preferences, item: $0) }
  }

  private func applied() {
    message = ""
    pendingReload = true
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
