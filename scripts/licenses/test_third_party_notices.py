import io
import hashlib
import json
import os
import re
import shutil
import subprocess
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
import warnings
import zipfile

import third_party_notices as notices


def swift_driver_path():
    selected = shutil.which("swift")
    if not selected:
        raise ValueError("Swift driver is unavailable")
    # Preserve argv[0]: Xcode's swift symlink selects driver behavior, whereas
    # invoking its resolved swift-frontend target selects frontend behavior.
    driver = Path(os.path.abspath(selected))
    target = driver.resolve(strict=True)
    if driver.name != "swift" or not target.is_file() or not os.access(target, os.X_OK):
        raise ValueError("Expected an executable Swift driver target")
    return driver


class NoticePackageTests(unittest.TestCase):
    def archive(self, *, missing=None, replaced=None, duplicate=None):
        buffer = io.BytesIO()
        with zipfile.ZipFile(buffer, "w") as archive:
            for name, data in notices.ipa_members().items():
                if name != missing:
                    archive.writestr(name, (replaced or {}).get(name, data))
            if duplicate:
                with warnings.catch_warnings():
                    warnings.simplefilter("ignore", UserWarning)
                    archive.writestr(duplicate, b"ambiguous alternate notice")
        return zipfile.ZipFile(io.BytesIO(buffer.getvalue()))

    def test_generated_files_match_current_licenses_and_swift_package_pins(self):
        notices.check_outputs()

    def test_access_runtime_keeps_additional_terms_with_their_components(self):
        expected = {
            "github.com/apernet/quic-go ": [b"Ross Oreto"],
            "github.com/juju/ratelimit ": [
                notices.read(notices.ROOT, "scripts/licenses/geosite/xtls-gpl-3.0.txt").rstrip(),
                b"GNU LESSER GENERAL PUBLIC LICENSE",
            ],
            "github.com/klauspost/compress ": [b"Yann Collet", b"Finite State Entropy (BSD terms)"],
            "github.com/refraction-networking/utls ": [
                b"Psiphon Inc.", b"Copyright 2024 The quic-go Authors", b"quic-go (MIT terms)",
                b"Copyright 2022 uTLS Authors", b"Copyright 2023 The uTLS Authors", b"Copyright 2017 Google Inc.",
            ],
            "golang.zx2c4.com/wireguard ": [b"WireGuard LLC"],
            "google.golang.org/protobuf ": [
                b"Copyright 2008 Google Inc.", b"Redistributions in binary form",
                b"Copyright 2008 Google LLC", b"Copyright 2023 Google Inc.",
            ],
            "Go ": [b"Sun Microsystems", b"Lucent Technologies", b"Vita Nuova Holdings"],
        }
        delimiter = "\n" + "=" * 72 + "\n"
        for platform in ("ios", "macos"):
            sections = notices.render_access_runtime(platform).split(delimiter)[1:]
            for name, texts in expected.items():
                with self.subTest(platform=platform, component=name):
                    section = next(part for part in sections if part.startswith(name)).encode()
                    for license_text in texts:
                        self.assertIn(license_text, section)

    def test_historical_ipa_notice_supplement_stays_bound_to_its_published_digest(self):
        path = "scripts/licenses/history/ios-1.0.4-9-access.txt"
        report = notices.read(notices.ROOT, "THIRD_PARTY_NOTICES.md").decode()
        pinned_digest = re.search(rf"\({re.escape(path)}\)\.\nThe supplement has SHA-256 `([0-9a-f]{{64}})`", report)
        self.assertIsNotNone(pinned_digest)
        supplement = notices.read(notices.ROOT, path)
        self.assertEqual(hashlib.sha256(supplement).hexdigest(), pinned_digest[1])
        self.assertIn(b"51122e62d34f09248140e364416d1251dbfa3cb5e6bbd609d85e890c6a60ce40", supplement)

    def test_ios_geosite_notices_distinguish_data_from_encoder_license(self):
        generated = notices.render("ios").decode("utf-8")
        self.assertIn("GeoSite standard data — sources and licenses", generated)
        self.assertIn("GFWList data — LGPL-2.1", generated)
        self.assertIn("https://github.com/gfwlist/gfwlist", generated)
        self.assertNotIn("GeoSite — MIT", generated)

    @unittest.skipUnless(shutil.which("swift"), "Swift is required to exercise the iOS notice parser")
    def test_ios_component_parser_preserves_every_section_and_byte(self):
        # Compile the actual Foundation-only model from the view file, avoiding
        # an Xcode project change or a second implementation of its parser.
        view = (notices.ROOT / "apps/ios/AegisApp/ThirdPartyNoticesView.swift").read_text()
        model = view.split("struct ThirdPartyNoticesDocument {", 1)[1].split(
            "\nstruct ThirdPartyNoticesView:", 1)[0]
        generated = notices.render("ios")
        expected_sources = re.findall(rb"^Source file: (.+)$", generated, re.MULTILINE)
        self.assertIn(b"scripts/licenses/sdk-licenses/mbprogresshud.txt", expected_sources)
        inherited = notices.read(notices.ROOT, f"{notices.ACCESS}/v2fly-domain-list-community.txt")
        self.assertEqual(hashlib.sha256(inherited).hexdigest(), "b9d84a22870d3f21c91a4c6e410c9cc51d00902f5233ad0c84011479244bf7d2")
        self.assertIn(b"LICENSE-inherited\n\n" + inherited.rstrip() + b"\n", generated)
        program = "import Foundation\nstruct ThirdPartyNoticesDocument {" + model + r'''
let data = try Data(contentsOf: URL(fileURLWithPath: CommandLine.arguments[1]))
let text = String(decoding: data, as: UTF8.self)
let document = ThirdPartyNoticesDocument(text: text)
precondition(Data(document.fullText.utf8) == data, "Full notice bytes changed")
precondition(document.notices.count == Int(CommandLine.arguments[2])!, "Missing generated sections")
precondition(document.introduction.contains("Third-party works retain their own licenses."))
for (index, notice) in document.notices.enumerated() {
    precondition(notice.id == index && !notice.title.isEmpty)
    precondition(notice.body.contains("Source file: "))
    precondition(notice.title + notice.body == notice.text)
    let paragraphs = notice.body.components(separatedBy: "\n\n")
    precondition(paragraphs.joined(separator: "\n\n") == notice.body)
}
// Only the exact first generated title is omitted from the footer projection.
let generatedTitle = "GCSA Aegis — Third-party licenses and acknowledgements\n"
let rights = "Third-party works retain their own licenses. These notices do not change those licenses."
precondition(document.introduction.hasPrefix(generatedTitle))
precondition(document.presentedIntroduction == String(document.introduction.dropFirst(generatedTitle.count)))
precondition(document.presentedIntroduction.contains(rights))
precondition(!document.presentedIntroduction.contains("Third-party licenses and acknowledgements"))
let extraIntroduction = "\nAdditional attribution and source-offer terms.\n" + generatedTitle
let expandedIntroduction = document.introduction + extraIntroduction
let expandedText = ([expandedIntroduction] + document.notices.map(\.text))
    .joined(separator: ThirdPartyNoticesDocument.sectionDelimiter)
let expanded = ThirdPartyNoticesDocument(text: expandedText)
precondition(expanded.introduction == expandedIntroduction && expanded.fullText == expandedText)
precondition(expanded.presentedIntroduction == document.presentedIntroduction + extraIntroduction)
precondition(expanded.presentedNotices.count == document.notices.count - 1)
for unfamiliar in ["Custom introduction\n\n" + rights,
                   "GCSA Aegis — Third-party licenses and acknowledgements (additional terms)\n" + rights,
                   "Before the title\n" + generatedTitle + rights, ""] {
    let unknown = ThirdPartyNoticesDocument(text: unfamiliar)
    precondition(unknown.presentedIntroduction == unfamiliar && unknown.fullText == unfamiliar)
}

// Presentation is a projection; all legal bytes survive header removal.
let presented = document.presentedNotices
precondition(presented.count == document.notices.count - 1)
let identities = ["markdown-it", "DOMPurify", "markdown-it-task-lists", "acorn", "highlight.js"]
let inventory = document.notices[0].generatedHeader!.content
let entries = inventory.components(separatedBy: "\n").dropFirst().prefix(5)
for (index, entry) in entries.enumerated() {
    let fields = entry.components(separatedBy: " — ")
    let item = presented[index]
    precondition(item.title == identities[index])
    precondition(item.title + " " + item.version! == fields[0])
    precondition(item.license == fields[1] && item.website!.absoluteString == fields[2])
    precondition(item.subtitle == item.version! + " · " + fields[1])
    let raw = document.notices[index + 1]
    let legal = raw.body.components(separatedBy: "\n\n").dropFirst().joined(separator: "\n\n")
    precondition(item.body == legal && !legal.isEmpty, "Legal body changed")
    for engineering in ["Source file:", "manifest.json", "CDN", "网页增强内置资源"] {
        precondition(!item.body.contains(engineering))
    }
}
precondition(presented[0].body.contains("Copyright (c) 2014 Vitaly Puzrin, Alex Kocharin."))
precondition(presented[0].body.contains("OTHER DEALINGS IN THE SOFTWARE."))
for notice in document.notices.dropFirst(6) {
    let item = presented.first { $0.id == notice.id }!
    precondition(item.title == notice.title)
    precondition(item.body == notice.generatedHeader!.content)
}
precondition(presented.contains { $0.body.contains("Source snapshot: https://github.com/publicsuffix/list/blob/") })
precondition(presented.contains { $0.title.contains("Xray-core") && $0.body.contains("Mozilla Public License Version 2.0") })
precondition(presented.contains { $0.title.contains("libXray") && $0.body.contains("MIT License") })
precondition(presented.contains {
    $0.title == "google.golang.org/protobuf v1.36.12"
        && $0.body.contains("Copyright (c) 2018 The Go Authors.")
})
precondition(presented.contains {
    $0.title.hasPrefix("github.com/xtls/reality ")
        && $0.body.contains("https://github.com/XTLS/REALITY/tree/")
        && $0.body.contains("Upstream LICENSE-Go:")
})
precondition(presented.contains {
    $0.title == "GeoSite standard data — sources and licenses"
        && $0.body.contains("The unmodified standard geosite.dat is shipped in the iOS app.")
        && $0.body.contains("https://github.com/XTLS/Xray-rules-dat/releases/tag/20261203192555")
        && $0.body.contains("GFWList data — LGPL-2.1")
})
precondition(presented.contains {
    $0.title == "V2Fly Domain List Community and inherited GeoSite tools — MIT"
        && $0.body.contains("71449413dd268821143695c5bf3720545f392e63/LICENSE-inherited")
        && $0.body.contains("Copyright (c) 2018-2019 V2Ray")
})
precondition(presented.contains {
    $0.title == "GFWList data — LGPL-2.1" && $0.body.contains("GNU LESSER GENERAL PUBLIC LICENSE")
})
precondition(!presented.contains { $0.body.contains("Source file:") })

func replacingSection(_ index: Int, with replacement: String) -> String {
    var sections = document.notices.map(\.text)
    sections[index] = replacement
    return ([document.introduction] + sections).joined(separator: ThirdPartyNoticesDocument.sectionDelimiter)
}
func assertFallback(_ input: String) {
    let parsed = ThirdPartyNoticesDocument(text: input)
    precondition(parsed.fullText == input)
    precondition(parsed.presentedNotices.count == parsed.notices.count)
    for (raw, shown) in zip(parsed.notices, parsed.presentedNotices) {
        precondition(shown.id == raw.id && shown.title == raw.title)
        precondition(shown.body == (raw.generatedHeader?.content ?? raw.body))
    }
}
let originalInventory = document.notices[0].text
assertFallback(replacingSection(0, with: originalInventory.replacingOccurrences(of: "markdown-it 15.0.2", with: "unknown 15.0.2")))
assertFallback(replacingSection(0, with: originalInventory + "\nAdditional legal obligation.\n"))
assertFallback(replacingSection(0, with: originalInventory.replacingOccurrences(of: "acorn 8.15.0", with: "markdown-it 8.15.0")))
assertFallback(replacingSection(0, with: originalInventory.replacingOccurrences(of: "https://github.com/acornjs/acorn", with: "invalid URL")))
assertFallback(replacingSection(1, with: "Missing license\nSource file: fixture\n\nKeep me."))
assertFallback(text + ThirdPartyNoticesDocument.sectionDelimiter + document.notices[1].text)
assertFallback(text + ThirdPartyNoticesDocument.sectionDelimiter + originalInventory)
assertFallback(replacingSection(1, with: document.notices[1].text.components(separatedBy: "\n\n")[0] + "\n\n"))
let updated = ThirdPartyNoticesDocument(text: replacingSection(0, with: originalInventory
    .replacingOccurrences(of: "markdown-it 15.0.2 — MIT", with: "markdown-it 99.1 — Future-License")))
precondition(updated.presentedNotices[0].subtitle == "99.1 · Future-License", "Metadata was hardcoded")
// Header-shaped lines in legal content, including URLs and source offers, stay verbatim.
let extraLegal = "\n\nSource file: substantive attribution\nhttps://example.org/source-offer\nCDN legal requirement\n"
let augmented = ThirdPartyNoticesDocument(text: replacingSection(1, with: document.notices[1].text + extraLegal))
precondition(augmented.presentedNotices[0].body == presented[0].body + extraLegal)
let unknownHeader = ThirdPartyNoticesDocument.Notice(id: 0, text: "Title\nSource file: unknown/path\n\nLegal")
precondition(unknownHeader.generatedHeader == nil)
let misplacedHeader = ThirdPartyNoticesDocument.Notice(id: 0, text: "Title\nLegal first\n\nSource file: apps/ios/BrowserKit/Resources/legal\n\nKeep")
precondition(misplacedHeader.generatedHeader == nil)

// Internal license separators must remain inside their component.
let internalSeparators = "Title\nSource file: fixture\n\nLicense\n" + String(repeating: "=", count: 20)
    + "\nMore license\n" + String(repeating: "-", count: 72) + "\nEnd\n"
let fixture = "Introduction\n" + ThirdPartyNoticesDocument.sectionDelimiter + internalSeparators
let parsed = ThirdPartyNoticesDocument(text: fixture)
precondition(parsed.notices.count == 1)
precondition(parsed.notices[0].text == internalSeparators && parsed.fullText == fixture)
precondition(ThirdPartyNoticesDocument(text: "Introduction only\n").notices.isEmpty)
print("Validated \(document.notices.count) notice sections and \(data.count) original bytes")
'''
        with tempfile.TemporaryDirectory() as temp:
            directory = Path(temp)
            source = directory / "main.swift"
            source.write_text(program)
            resource = directory / "ThirdPartyNotices.txt"
            resource.write_bytes(generated)
            swift = swift_driver_path()
            subprocess.run([str(swift), "-module-cache-path", str(directory / "module-cache"),
                            str(source), str(resource), str(len(expected_sources))],
                           check=True, shell=False, timeout=120)

    def test_swift_symlink_keeps_driver_argv0(self):
        with tempfile.TemporaryDirectory() as temp:
            directory = Path(temp)
            target = directory / "swift-frontend"
            target.write_bytes(b"fixture executable; process is mocked")
            target.chmod(0o700)
            driver = directory / "swift"
            driver.symlink_to(target.name)
            with patch.object(shutil, "which", return_value=str(driver)), \
                    patch.object(subprocess, "run") as process:
                self.assertEqual(swift_driver_path(), driver.absolute())
                self.assertEqual(driver.resolve(), target.resolve())
                self.test_ios_component_parser_preserves_every_section_and_byte()
                argv = process.call_args.args[0]
                self.assertEqual(argv[0], str(driver.absolute()))
                self.assertEqual(Path(argv[0]).name, "swift")
                self.assertEqual(argv[1], "-module-cache-path")
                self.assertIs(process.call_args.kwargs["shell"], False)
                self.assertIs(process.call_args.kwargs["check"], True)

    def test_swift_driver_rejects_non_executable_target(self):
        with tempfile.TemporaryDirectory() as temp:
            target = Path(temp) / "swift-frontend"
            target.write_bytes(b"not executable")
            target.chmod(0o600)
            driver = Path(temp) / "swift"
            driver.symlink_to(target.name)
            with patch.object(shutil, "which", return_value=str(driver)):
                with self.assertRaises(ValueError):
                    swift_driver_path()

    def test_new_sdk_pin_cannot_silently_reuse_old_notices(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            relative = "apps/ios/Aegis.xcodeproj/project.xcworkspace/xcshareddata/swiftpm/Package.resolved"
            path = root / relative
            path.parent.mkdir(parents=True)
            pins = json.loads(notices.read(notices.ROOT, relative))
            pins["pins"][0]["state"]["revision"] = "a" * 40
            path.write_text(json.dumps(pins))
            manifest = root / notices.SDK / "manifest.json"
            manifest.parent.mkdir(parents=True)
            manifest.write_bytes(notices.read(notices.ROOT, f"{notices.SDK}/manifest.json"))
            with self.assertRaisesRegex(ValueError, "pins changed"):
                notices.sdk_records(root)

    def test_archive_preserves_all_required_license_resources(self):
        with self.archive() as archive:
            notices.verify_ipa(archive)

    def test_omitted_vendor_license_or_rule_notice_rejects_export(self):
        for name in notices.ipa_members():
            with self.subTest(name=name), self.archive(missing=name) as archive:
                with self.assertRaisesRegex(ValueError, "Missing IPA license resource"):
                    notices.verify_ipa(archive)

    def test_original_unlicense_only_phishing_notice_is_rejected(self):
        name = "Payload/Aegis.app/Frameworks/BrowserKit.framework/phishing-LICENSE.txt"
        with self.archive(replaced={name: b"This is free and unencumbered software released into the public domain."}) as archive:
            with self.assertRaisesRegex(ValueError, "differs from source"):
                notices.verify_ipa(archive)

    def test_duplicate_zip_names_do_not_hide_alternate_notices(self):
        with self.archive(duplicate="Payload/Aegis.app/ThirdPartyNotices.txt") as archive:
            with self.assertRaisesRegex(ValueError, "Ambiguous IPA members"):
                notices.verify_ipa(archive)

    def test_macos_app_copy_carries_the_complete_libtorrent_notice(self):
        with tempfile.TemporaryDirectory() as temp:
            app = Path(temp) / "Aegis.app"
            app.mkdir()
            notices.install_macos(app)
            actual = (app / "Contents/Resources/AegisThirdPartyNotices.txt").read_bytes()
            original = notices.read(notices.ROOT, "apps/browser/overlay/third_party/aegis_libtorrent/LICENSE")
            self.assertIn(original.rstrip(), actual)
            self.assertIn(b"Copyright (c) 2003-2020, Arvid Norberg", actual)
            self.assertIn(b"Boost Software License", actual)
            for name in ["TRY_SIGNAL_LICENSE.txt", "ED25519_LICENSE.txt", "UPSTREAM_LICENSE.txt", "APSL-2.0.txt", "SOURCE_OFFER.txt"]:
                original = notices.read(notices.ROOT, "apps/browser/overlay/third_party/aegis_libtorrent/" + name)
                self.assertIn(original.rstrip(), actual)
            source = notices.read(notices.ROOT, "apps/browser/overlay/third_party/aegis_libtorrent/UPSTREAM_ROUTE_H.txt")
            self.assertEqual(hashlib.sha256(source).hexdigest(), "3a32fc91cdb7ea12d0acc468072ae4e9de163939872ff277391032d8d4fc8929")
            self.assertEqual((app / "Contents/Resources/AegisLibtorrentRouteSource.txt").read_bytes(), source)
            self.assertIn(b"Apple Inc.", actual)
            self.assertIn(b"Berkeley", actual)

    def test_crashlytics_includes_the_libunwind_copyright(self):
        content = notices.render("ios")
        self.assertIn(b"Hewlett-Packard", content)
        original = notices.read(notices.ROOT, f"{notices.SDK}/firebase-crashlytics.txt")
        self.assertIn(original.rstrip(), content)

    def test_macos_notice_writer_does_not_follow_bundle_symlinks(self):
        with tempfile.TemporaryDirectory() as temp:
            directory = Path(temp)
            app = directory / "Aegis.app"
            app.mkdir()
            outside = directory / "preserve"
            outside.mkdir()
            (outside / "marker").write_text("keep")
            (app / "Contents").symlink_to(outside, target_is_directory=True)
            with self.assertRaisesRegex(ValueError, "Symlink"):
                notices.install_macos(app)
            self.assertEqual(sorted(p.name for p in outside.iterdir()), ["marker"])

    def test_bundled_macos_core_requires_matching_sources_and_includes_runtime_notices(self):
        with tempfile.TemporaryDirectory() as temp:
            app = Path(temp) / "Aegis.app"
            resources = app / "Contents/Resources"
            core = resources / "AegisAlphaAccess/xray"
            core.parent.mkdir(parents=True)
            core.write_bytes(b"fixture Xray")
            with self.assertRaisesRegex(ValueError, "no matching license and source record"):
                notices.install_macos(app)
            real_read = notices.read
            lock_path = f"{notices.MAC_CORE}/owned-core-lock.json"
            inventory_path = f"{notices.ACCESS}/go-runtime.json"
            lock = json.loads(real_read(notices.ROOT, lock_path))
            lock["artifact"]["sha256"] = hashlib.sha256(core.read_bytes()).hexdigest()
            fixture_lock = json.dumps(lock).encode()

            def read_fixture(root, path):
                if path == lock_path:
                    return fixture_lock
                if path == inventory_path:
                    inventory = json.loads(real_read(root, path))
                    inventory["macosLockSha256"] = hashlib.sha256(fixture_lock).hexdigest()
                    return json.dumps(inventory).encode()
                return real_read(root, path)

            # Exercise the complete package path with a small fixture executable.
            with patch.object(notices, "read", side_effect=read_fixture):
                notices.install_macos(app)
            bundled = (resources / "AegisThirdPartyNotices.txt").read_bytes()
            self.assertIn(b"Patch, source lock and build instructions:", bundled)
            self.assertIn(b"Copyright (c) 2018 The Go Authors.", bundled)

            product = Path(temp) / "older-product"
            product.mkdir()
            route_path = "apps/browser/overlay/third_party/aegis_libtorrent/UPSTREAM_ROUTE_H.txt"

            def read_older_product(root, path):
                if root == product and path in (notices.MAC_OUTPUT, route_path):
                    return b"older product material\n"
                return read_fixture(root, path)

            with patch.object(notices, "read", side_effect=read_older_product):
                notices.install_macos(app, product, verified_product=True)
            supplemental = bundled[len(real_read(notices.ROOT, notices.MAC_OUTPUT)):]
            self.assertEqual((resources / "AegisThirdPartyNotices.txt").read_bytes(),
                             b"older product material\n" + supplemental)
            self.assertEqual((resources / "AegisLibtorrentRouteSource.txt").read_bytes(), b"older product material\n")

            def read_different_lock(root, path):
                if root == product and path == lock_path:
                    return fixture_lock + b"\n"
                return read_older_product(root, path)

            with patch.object(notices, "read", side_effect=read_different_lock):
                with self.assertRaisesRegex(ValueError, "no matching license and source record"):
                    notices.install_macos(app, product, verified_product=True)


if __name__ == "__main__":
    unittest.main()
